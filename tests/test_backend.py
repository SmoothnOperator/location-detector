"""Automated verification suite for backend math, security guards, SQLite, and API routes."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

os.environ["DISABLE_BG_WORKER"] = "1"

from fastapi import HTTPException
from fastapi.testclient import TestClient

import backend_data as bd
import geo_utils
import server


class TestGeoUtils(unittest.TestCase):
    def test_haversine_known_distance(self):
        # New Delhi <-> Mumbai ~ 1148 km
        dist = geo_utils.haversine_km(28.6139, 77.2090, 19.0760, 72.8777)
        self.assertGreater(dist, 1130)
        self.assertLess(dist, 1165)

    def test_compute_metrics_india(self):
        m = geo_utils.compute_metrics([0.5, 10.0, 80.0, 250.0, 500.0], region="india")
        self.assertEqual(m["count"], 5)
        self.assertEqual(m["median_km"], 80.0)
        self.assertEqual(m["acc_street_1km_pct"], 20.0)
        self.assertEqual(m["acc_city_25km_pct"], 40.0)


class TestSecurityGuards(unittest.TestCase):
    def test_ssrf_blocks_localhost_and_private_ips(self):
        blocked_urls = [
            "http://127.0.0.1:8000/secret.jpg",
            "http://localhost/admin.png",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/internal.jpg",
            "file:///etc/passwd",
        ]
        for url in blocked_urls:
            with self.assertRaises(HTTPException, msg=f"Should have blocked {url}") as ctx:
                server.validate_public_image_url(url)
            self.assertEqual(ctx.exception.status_code, 400)

    def test_validate_image_file_rejects_corrupt_bytes(self):
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
            tmp.write(b"not a real image")
            path = Path(tmp.name)
        try:
            with self.assertRaises(HTTPException) as ctx:
                server.validate_image_file(path)
            self.assertEqual(ctx.exception.status_code, 400)
        finally:
            path.unlink(missing_ok=True)

    def test_rate_limiter_triggers_429(self):
        ip = "test-rate-limit-ip"
        server._RATE_BUCKETS.pop(ip, None)
        try:
            for _ in range(server.RATE_LIMIT_MAX_REQUESTS):
                server.check_rate_limit(ip)
            with self.assertRaises(HTTPException) as ctx:
                server.check_rate_limit(ip)
            self.assertEqual(ctx.exception.status_code, 429)
        finally:
            server._RATE_BUCKETS.pop(ip, None)


class TestSQLitePersistence(unittest.TestCase):
    def test_record_list_clear_scan(self):
        bd.init_db()
        before = len(bd.list_scans(limit=100))
        sid = bd.record_scan(
            source_name="unit_test.jpg",
            region="world",
            device="cpu",
            place_name="Test City",
            predictions=[
                {
                    "rank": 1,
                    "lat": 28.61,
                    "lon": 77.21,
                    "probability": 0.9,
                    "google_maps_url": "https://www.google.com/maps?q=28.61,77.21",
                }
            ],
            error_km=2.5,
            accuracy_tier="City",
            exif_info={"resolution": "100x100"},
        )
        self.assertIsInstance(sid, int)
        after = bd.list_scans(limit=100)
        self.assertEqual(len(after), before + 1)
        self.assertEqual(after[0]["place_name"], "Test City")
        # Clean up test row only
        from contextlib import closing

        with bd._DB_LOCK:
            with closing(bd._connect()) as conn, conn:
                conn.execute("DELETE FROM scans WHERE id = ?", (sid,))


class TestLiveNewsParser(unittest.TestCase):
    def test_parse_rss_and_geocode(self):
        sample = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>Major storm hits Tokyo coastal districts</title>
            <description>Authorities in Japan issue warnings.</description>
            <link>https://example.com/tokyo-storm</link>
            <pubDate>Thu, 24 Dec 2026 12:00:00 GMT</pubDate>
          </item>
          <item>
            <title>Global market summary</title>
            <description>Analysts review quarterly earnings.</description>
            <link>https://example.com/markets</link>
            <pubDate>Thu, 24 Dec 2026 11:00:00 GMT</pubDate>
          </item>
          <item>
            <title>Winter storms bring flight chaos to US</title>
            <description>Areas of the US and Canada issued warnings.</description>
            <link>https://example.com/us-storm</link>
            <pubDate>Thu, 24 Dec 2026 10:00:00 GMT</pubDate>
          </item>
        </channel></rss>"""
        parsed = bd._parse_rss_items(sample, "TestRSS", limit=10)
        self.assertEqual(len(parsed), 3)
        self.assertTrue(parsed[0]["geocoded"])
        self.assertEqual(parsed[0]["location"], "Tokyo")
        self.assertAlmostEqual(parsed[0]["lat"], 35.68, places=1)
        self.assertFalse(parsed[1]["geocoded"])
        self.assertIsNone(parsed[1]["lat"])
        self.assertEqual(parsed[2]["location"], "United States")


class TestApiEndpoints(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)

    def test_health_endpoint(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["version"], "2.0.0")
        self.assertIn("uptime_s", body)
        self.assertIn("total_inferences", body)
        self.assertIn("ocr_available", body)
        self.assertIn("ais_configured", body)
        self.assertIsInstance(body["ais_configured"], bool)

    def test_data_summary_and_local_layers(self):
        res = self.client.get("/api/data/summary")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["db_exists"])

        for layer_name in ("hubs", "capitals", "maritime", "cctv"):
            lr = self.client.get(f"/api/layers/{layer_name}")
            self.assertEqual(lr.status_code, 200)
            body = lr.json()
            self.assertGreater(body["count"], 0)
            if layer_name == "maritime":
                self.assertIn("ais_configured", body)

    def test_live_news_endpoint_contract(self):
        from unittest.mock import patch

        fake = [
            {
                "id": "mock-1",
                "title": "Test headline in London",
                "summary": "Summary",
                "link": "https://example.com/1",
                "published": "",
                "source": "BBC World",
                "location": "London",
                "lat": 51.51,
                "lon": -0.13,
                "geocoded": True,
            }
        ]
        with patch.object(server, "get_live_news", return_value=fake):
            res = self.client.get("/api/layers/live_news")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["layer"], "live_news")
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["items"][0]["location"], "London")

    def test_countries_and_country_intel_contract(self):
        from unittest.mock import patch

        fake_country = {
            "iso2": "XX",
            "iso3": "XXX",
            "name": "Testland",
            "official_name": "Republic of Testland",
            "capital": "Testville",
            "lat": 20.0,
            "lon": 77.0,
            "population": 1234567,
            "area_km2": 50000.0,
            "region": "Asia",
            "subregion": "Southern Asia",
            "un_member": True,
            "currencies": ["TST (Test Dollar)"],
            "languages": ["English"],
            "borders": [],
            "flag_emoji": "🏳️",
            "flag_url": "https://flagcdn.com/w80/xx.png",
            "indicators": {
                "gdp_usd": 100000000000.0,
                "gdp_year": "2025",
                "internet_pct": 80.5,
                "internet_year": "2025",
                "pop_density": 24.7,
                "density_year": "2024",
            },
        }
        with patch.object(server, "get_countries", return_value=[fake_country]):
            lr = self.client.get("/api/layers/countries")
        self.assertEqual(lr.status_code, 200)
        self.assertEqual(lr.json()["layer"], "countries")
        self.assertEqual(lr.json()["count"], 1)

        with patch.object(server, "get_country_detail", return_value=fake_country), \
             patch.object(server, "get_weather_at", return_value={"temp_c": 26, "wind_kmh": 12, "precip_mm": 0}), \
             patch.object(server, "get_live_news", return_value=[]), \
             patch.object(server, "get_earthquakes", return_value=[]), \
             patch.object(server, "get_eonet_events", return_value=[]), \
             patch.object(server, "get_flights", return_value=[]):
            dr = self.client.get("/api/country/XX")
        self.assertEqual(dr.status_code, 200)
        body = dr.json()
        self.assertEqual(body["iso2"], "XX")
        self.assertEqual(body["indicators"]["gdp_usd"], 100000000000.0)
        self.assertIn("activity", body)

    def test_predict_rejects_bad_upload(self):
        res = self.client.post(
            "/api/predict",
            files={"file": ("fake.jpg", b"hello world", "image/jpeg")},
        )
        self.assertEqual(res.status_code, 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
