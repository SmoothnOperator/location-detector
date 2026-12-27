"""Unit tests for Windy Webcams API v3 integration (backend_data + server)."""

from __future__ import annotations

import json
import os
import unittest
from unittest.mock import MagicMock, patch

os.environ["DISABLE_BG_WORKER"] = "1"

from fastapi.testclient import TestClient

import backend_data as bd
import server


def _mock_response(payload: dict) -> MagicMock:
    resp = MagicMock()
    resp.read.return_value = json.dumps(payload).encode("utf-8")
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


class TestWindyWebcamsIntegration(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_key = os.environ.get("WINDY_API_KEY")
        self._saved_cc = os.environ.get("WINDY_COUNTRIES")
        self._saved_cap = os.environ.get("WINDY_MAX_CAMERAS")
        for k in ("WINDY_API_KEY", "WINDY_COUNTRIES", "WINDY_MAX_CAMERAS"):
            os.environ.pop(k, None)
        with bd._WINDY_CACHE_LOCK:
            bd._WINDY_CACHE.clear()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        for k, v in (
            ("WINDY_API_KEY", self._saved_key),
            ("WINDY_COUNTRIES", self._saved_cc),
            ("WINDY_MAX_CAMERAS", self._saved_cap),
        ):
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        with bd._WINDY_CACHE_LOCK:
            bd._WINDY_CACHE.clear()

    def test_disabled_when_key_unset(self) -> None:
        self.assertFalse(bd.windy_configured())
        self.assertEqual(bd._fetch_windy_webcams(), [])
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertFalse(health.json()["windy_configured"])
        res = self.client.get("/api/layers/cctv/windy")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["configured"])
        self.assertEqual(body["count"], 0)
        self.assertEqual(body["items"], [])

    def test_country_validation_rejects_bad_codes(self) -> None:
        os.environ["WINDY_API_KEY"] = "test-secret-windy-key"
        with self.assertRaises(ValueError):
            bd._parse_windy_countries("IN,123")
        with self.assertRaises(ValueError):
            bd._parse_windy_countries("INDIA")
        res = self.client.get("/api/layers/cctv/windy?countries=IN,BAD1")
        self.assertEqual(res.status_code, 400)
        self.assertNotIn("test-secret-windy-key", res.text)

    def test_fetch_dedup_header_url_safety_and_cache(self) -> None:
        secret = "test-secret-windy-key-xyz"
        os.environ["WINDY_API_KEY"] = secret
        captured_reqs = []

        sample_payload = {
            "webcams": [
                {
                    "webcamId": 1001,
                    "title": "Lagos Harbour Live",
                    "location": {
                        "latitude": 6.45,
                        "longitude": 3.39,
                        "city": "Lagos",
                        "country_code": "NG",
                    },
                    "images": {"current": {"preview": "https://imgproxy.windy.com/cam/1001.jpg?token=abc"}},
                    "player": {"live": "https://webcams.windy.com/webcams/public/embed/player/1001/live"},
                    "urls": {"detail": "https://www.windy.com/webcams/1001"},
                },
                {
                    # Duplicate webcamId should be deduplicated
                    "webcamId": 1001,
                    "title": "Duplicate",
                    "location": {"latitude": 6.45, "longitude": 3.39, "country_code": "NG"},
                },
                {
                    # Unsafe javascript: URI must be stripped
                    "webcamId": 1002,
                    "title": "Mumbai Marine Drive",
                    "location": {
                        "latitude": 18.94,
                        "longitude": 72.82,
                        "city": "Mumbai",
                        "country_code": "IN",
                    },
                    "images": {"current": {"preview": "javascript:alert(1)"}},
                    "urls": {"detail": "https://www.windy.com/webcams/1002"},
                },
            ]
        }

        def fake_urlopen(req, timeout=10):
            captured_reqs.append(req)
            return _mock_response(sample_payload)

        with patch.object(bd, "_safe_urlopen", side_effect=fake_urlopen):
            res1 = self.client.get("/api/layers/cctv/windy?countries=NG,IN&limit=10")
            res2 = self.client.get("/api/layers/cctv/windy?countries=NG,IN&limit=10")

        self.assertEqual(res1.status_code, 200)
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(len(captured_reqs), 1, "Second request should hit 8-min cache")
        req = captured_reqs[0]
        self.assertEqual(req.get_header("X-windy-api-key"), secret)
        self.assertNotIn(secret, req.full_url)
        self.assertNotIn(secret, res1.text)

        body = res1.json()
        self.assertTrue(body["configured"])
        self.assertEqual(body["count"], 2)
        self.assertEqual(body["cache_ttl_s"], 480)
        by_id = {c["id"]: c for c in body["items"]}
        self.assertEqual(by_id["windy-1001"]["country"], "NG")
        self.assertEqual(by_id["windy-1001"]["media_type"], "jpg")
        self.assertEqual(by_id["windy-1002"]["country"], "IN")
        self.assertIsNone(by_id["windy-1002"]["preview_url"])
        self.assertEqual(by_id["windy-1002"]["url"], "https://www.windy.com/webcams/1002")

        health = self.client.get("/api/health")
        self.assertTrue(health.json()["windy_configured"])
        self.assertNotIn(secret, health.text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
