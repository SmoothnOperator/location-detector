"""Unit tests for ICAO24 country mapping, live flight status engine, and /api/flights filters."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import flights_utils
import icao_country
import server


class TestIcaoCountryMapping(unittest.TestCase):
    def test_lookup_major_global_blocks(self):
        cases = {
            "a1b2c3": ("United States", "US"),
            "801638": ("India", "IN"),
            "400001": ("United Kingdom", "GB"),
            "39de4f": ("France", "FR"),
            "3c4a12": ("Germany", "DE"),
            "150001": ("Russia", "RU"),
            "780123": ("China", "CN"),
            "840001": ("Japan", "JP"),
            "718001": ("South Korea", "KR"),
            "e40001": ("Brazil", "BR"),
            "7c0001": ("Australia", "AU"),
            "896c3c": ("United Arab Emirates", "AE"),
            "008001": ("South Africa", "ZA"),
            "064001": ("Nigeria", "NG"),
            "010001": ("Egypt", "EG"),
            "c07d0b": ("Canada", "CA"),
        }
        for hex_id, expected in cases.items():
            with self.subTest(hex_id=hex_id):
                self.assertEqual(icao_country.lookup_icao_country(hex_id), expected)

    def test_invalid_or_unknown_hex(self):
        self.assertEqual(icao_country.lookup_icao_country(""), ("", ""))
        self.assertEqual(icao_country.lookup_icao_country("~abc12"), ("", ""))
        self.assertEqual(icao_country.lookup_icao_country("zzzzzz"), ("", ""))

    def test_normalize_opensky_country_aliases(self):
        self.assertEqual(icao_country.normalize_country_name("Russian Federation"), ("Russia", "RU"))
        self.assertEqual(icao_country.normalize_country_name("Republic of Korea"), ("South Korea", "KR"))
        self.assertEqual(icao_country.normalize_country_name("Kingdom of the Netherlands"), ("Netherlands", "NL"))
        self.assertEqual(icao_country.normalize_country_name("Viet Nam"), ("Vietnam", "VN"))
        # Blank origin_country falls back to ICAO24 hex
        self.assertEqual(icao_country.normalize_country_name("", "801638"), ("India", "IN"))

    def test_iso2_to_flag(self):
        self.assertEqual(icao_country.iso2_to_flag("IN"), "\U0001f1ee\U0001f1f3")
        self.assertEqual(icao_country.iso2_to_flag("US"), "\U0001f1fa\U0001f1f8")
        self.assertEqual(icao_country.iso2_to_flag(""), "")


class TestLiveFlightStatus(unittest.TestCase):
    def test_compute_flight_status_all_phases(self):
        self.assertEqual(
            flights_utils.compute_flight_status(emergency=True, squawk="7700"),
            ("emergency", "EMERGENCY 7700"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(emergency=True, squawk="7600"),
            ("emergency", "RADIO FAIL 7600"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(emergency=True, squawk="7500"),
            ("emergency", "HIJACK 7500"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(on_ground=True, velocity_ms=0.5),
            ("ground", "ON GROUND"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(on_ground=True, velocity_ms=8.0),
            ("taxi", "TAXIING"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(altitude_m=400, vertical_rate_ms=6.5),
            ("takeoff", "TAKEOFF"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(altitude_m=600, vertical_rate_ms=-3.5),
            ("approach", "APPROACH"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(altitude_m=5000, vertical_rate_ms=5.0),
            ("climbing", "CLIMBING"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(altitude_m=5000, vertical_rate_ms=-5.0),
            ("descending", "DESCENDING"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(altitude_m=1000, velocity_ms=10.0, category="helicopters"),
            ("holding", "HOVERING"),
        )
        self.assertEqual(
            flights_utils.compute_flight_status(altitude_m=10500, vertical_rate_ms=0.0),
            ("cruising", "CRUISING"),
        )


class TestGlobalFlightsCountryAndStatusApi(unittest.TestCase):
    def setUp(self):
        flights_utils._clear_cache()
        self.client = TestClient(server.app)

    def tearDown(self):
        flights_utils._clear_cache()

    def test_merge_includes_adsb_fi_mil_and_country_backfill(self):
        osk = [
            {
                "id": "801638",
                "callsign": "AIC101",
                "country": "India",
                "country_iso": "IN",
                "lat": 28.5,
                "lon": 77.1,
                "altitude_m": 10000,
                "velocity_ms": 230.0,
                "vertical_rate_ms": 0.0,
                "category": "commercial",
                "status": "cruising",
                "status_label": "CRUISING",
                "on_ground": False,
                "emergency": False,
                "source": "opensky",
                "last_seen_ts": 1000.0,
            }
        ]
        fi_mil = [
            {
                "id": "ae1234",
                "callsign": "RCH401",
                "country": "United States",
                "country_iso": "US",
                "lat": 48.0,
                "lon": 9.0,
                "altitude_m": 8500,
                "velocity_ms": 210.0,
                "vertical_rate_ms": 4.0,
                "aircraft_type": "C17",
                "aircraft_desc": "Boeing C-17A Globemaster III",
                "category": "military",
                "status": "climbing",
                "status_label": "CLIMBING",
                "on_ground": False,
                "emergency": False,
                "source": "adsb.fi-mil",
                "last_seen_ts": 1010.0,
            }
        ]
        with (
            patch.object(flights_utils, "_fetch_opensky", return_value=osk),
            patch.object(flights_utils, "_fetch_adsb_lol", return_value=[]),
            patch.object(flights_utils, "_fetch_adsb_fi_mil", return_value=fi_mil),
        ):
            res = self.client.get("/api/flights?country=IN&status=cruising")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["total_global"], 2)
        self.assertEqual(body["countries_active"], 2)
        self.assertEqual(body["status_counts"]["cruising"], 1)
        self.assertEqual(body["status_counts"]["climbing"], 1)
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["items"][0]["callsign"], "AIC101")
        self.assertIn("updated_at", body)
        self.assertIn("adsb.fi-mil", body["sources"])

        bad = self.client.get("/api/flights?status=warpspeed")
        self.assertEqual(bad.status_code, 400)

    def test_opensky_429_triggers_backoff_and_adsb_fi_hub_fallback(self):
        import urllib.error
        import email.message

        hdrs = email.message.Message()
        hdrs["X-Rate-Limit-Retry-After-Seconds"] = "3600"
        err_429 = urllib.error.HTTPError(
            "https://opensky-network.org/api/states/all",
            429,
            "Too Many Requests",
            hdrs,
            None,
        )
        with patch.object(flights_utils, "_safe_get_json", side_effect=err_429):
            res = flights_utils._fetch_opensky(None)
        self.assertEqual(res, [])
        self.assertGreater(flights_utils._OPENSKY_BACKOFF_UNTIL, 0.0)

        hub_commercial = [
            {
                "id": "400999",
                "callsign": "BAW117",
                "country": "United Kingdom",
                "country_iso": "GB",
                "lat": 51.47,
                "lon": -0.45,
                "altitude_m": 9500,
                "velocity_ms": 235.0,
                "vertical_rate_ms": 0.0,
                "aircraft_type": "B77W",
                "category": "commercial",
                "status": "cruising",
                "status_label": "CRUISING",
                "on_ground": False,
                "emergency": False,
                "source": "adsb.fi",
                "last_seen_ts": 2000.0,
            }
        ]
        with (
            patch.object(flights_utils, "_fetch_opensky", return_value=[]),
            patch.object(flights_utils, "_load_opensky_disk_cache", return_value=[]),
            patch.object(flights_utils, "_fetch_adsb_fi_global_hubs", return_value=hub_commercial) as mock_hubs,
            patch.object(flights_utils, "_fetch_adsb_lol", return_value=[]),
            patch.object(flights_utils, "_fetch_adsb_fi_mil", return_value=[]),
        ):
            payload = flights_utils.get_all_flights(force_refresh=True)
        mock_hubs.assert_called_once()
        self.assertEqual(payload["total_global"], 1)
        self.assertEqual(payload["counts"]["commercial"], 1)
        self.assertEqual(payload["items"][0]["callsign"], "BAW117")


if __name__ == "__main__":
    unittest.main()
