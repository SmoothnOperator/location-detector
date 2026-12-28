"""Unit tests for multi-source aviation aggregator, classifier, and API endpoints."""

from __future__ import annotations

import os
import unittest
from unittest.mock import patch

os.environ["DISABLE_BG_WORKER"] = "1"

from fastapi.testclient import TestClient

import flights_utils as fu
import server


class TestFlightClassification(unittest.TestCase):
    def test_classifies_all_six_categories(self) -> None:
        self.assertEqual(
            fu.classify_aircraft(icao24="ae29fe", callsign="CNV6627", aircraft_type="B737"),
            "military",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="400123", callsign="RCH412", aircraft_type="C17"),
            "military",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="400456", callsign="BAW99", is_military_feed=True),
            "military",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a12345", callsign="LIFE1", adsb_category="A7"),
            "helicopters",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a12346", callsign="N456RH", aircraft_type="R44"),
            "helicopters",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a23456", callsign="FDX102", aircraft_type="B77F"),
            "cargo",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a23457", callsign="UPS901"),
            "cargo",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a34567", callsign="EJA402", aircraft_type="G650"),
            "jets",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a34568", callsign="N888PJ", privacy="ladd", altitude_m=11000, velocity_ms=230),
            "jets",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="a45678", callsign="N12345", aircraft_type="C172", altitude_m=1800, velocity_ms=55),
            "private",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="7c6c90", callsign="JST671", aircraft_type="A320", adsb_category="A3", altitude_m=6400, velocity_ms=155),
            "commercial",
        )
        self.assertEqual(
            fu.classify_aircraft(icao24="39de4f", callsign="TVF89KG", altitude_m=3700, velocity_ms=213),
            "commercial",
        )

    def test_validators_reject_bad_inputs(self) -> None:
        self.assertEqual(fu.validate_icao24("AE29FE"), "ae29fe")
        with self.assertRaises(ValueError):
            fu.validate_icao24("not-hex!")
        self.assertEqual(fu.validate_callsign("jst 671"), "JST671")
        with self.assertRaises(ValueError):
            fu.validate_callsign("<script>")
        self.assertEqual(
            fu.parse_flight_categories("commercial,military,jets"),
            {"commercial", "military", "jets"},
        )
        with self.assertRaises(ValueError):
            fu.parse_flight_categories("spaceships")


class TestFlightMergeAndEndpoints(unittest.TestCase):
    def setUp(self) -> None:
        fu._clear_cache()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        fu._clear_cache()

    def test_merge_dedup_priority_and_emergency(self) -> None:
        osk = [
            ["7c6c90", "JST671 ", "Australia", 0, 0, 150.0, -33.0, 6400.0, False, 155.0, 180.0, 0.0, None, 6500.0, "1041", False, 0],
            ["ae29fe", "CNV6627", "United States", 0, 0, 16.9, 36.4, 10980.0, False, 203.0, 285.0, 0.6, None, 11100.0, "6623", False, 0],
            ["a99999", "N999GA", "United States", 0, 0, -90.0, 40.0, 1500.0, False, 52.0, 90.0, 0.0, None, 1500.0, "7700", False, 0],
        ]
        mil = [
            {"hex": "ae29fe", "flight": "CNV6627", "r": "166695", "t": "B737", "dbFlags": 1, "alt_baro": 36025, "gs": 395, "track": 285.7, "squawk": "6623", "lat": 36.48, "lon": 16.95},
        ]
        ladd = [
            {"hex": "a88888", "r": "N888VIP", "t": "G650", "alt_baro": 41000, "gs": 480, "track": 75.0, "lat": 51.0, "lon": -2.0},
        ]
        osk_norm = [fu._normalize_opensky_state(s) for s in osk]
        mil_norm = [fu._normalize_adsb_record(a, source="adsb.lol-mil", is_military_feed=True) for a in mil]
        ladd_norm = [fu._normalize_adsb_record(a, source="adsb.lol-ladd", privacy="ladd") for a in ladd]
        merged = fu._merge_flights(
            [x for x in osk_norm if x],
            [x for x in mil_norm if x],
            [x for x in ladd_norm if x],
            (),
            (),
        )
        self.assertEqual(len(merged), 4)
        by_id = {m["id"]: m for m in merged}
        self.assertEqual(by_id["ae29fe"]["category"], "military")
        self.assertEqual(by_id["ae29fe"]["registration"], "166695")
        self.assertEqual(by_id["ae29fe"]["country"], "United States")
        self.assertEqual(by_id["a88888"]["category"], "jets")
        self.assertEqual(by_id["a88888"]["privacy"], "ladd")
        self.assertTrue(by_id["a99999"]["emergency"])
        self.assertEqual(by_id["a99999"]["category"], "private")
        self.assertEqual(by_id["7c6c90"]["category"], "commercial")

    def test_api_flights_and_aircraft_endpoints(self) -> None:
        sample_result = {
            "count": 2,
            "total_global": 2,
            "counts": {"commercial": 1, "private": 0, "jets": 0, "military": 1, "cargo": 0, "helicopters": 0, "emergency": 0, "total": 2},
            "sources": ["opensky", "adsb.lol-mil"],
            "items": [
                {"id": "7c6c90", "callsign": "JST671", "category": "commercial", "lat": -33.0, "lon": 150.0, "altitude_m": 6400, "velocity_ms": 155.0, "track": 180.0, "emergency": False},
                {"id": "ae29fe", "callsign": "CNV6627", "category": "military", "lat": 36.4, "lon": 16.9, "altitude_m": 10980, "velocity_ms": 203.0, "track": 285.0, "emergency": False},
            ],
        }
        with patch.object(server, "get_all_flights", return_value=sample_result):
            r = self.client.get("/api/flights?categories=commercial,military")
            self.assertEqual(r.status_code, 200)
            body = r.json()
            self.assertEqual(body["count"], 2)
            self.assertEqual(body["counts"]["military"], 1)

        bad_cat = self.client.get("/api/flights?categories=ufo")
        self.assertEqual(bad_cat.status_code, 400)
        bad_hex = self.client.get("/api/aircraft?icao24=INVALID")
        self.assertEqual(bad_hex.status_code, 400)

        sample_intel = {
            "icao24": "7c6c90",
            "callsign": "JST671",
            "aircraft": {"type": "A320 232", "icao_type": "A320", "manufacturer": "Airbus", "registration": "VH-VQA", "owner": "Jetstar Airways", "country": "Australia", "country_iso": "AU", "operator_code": "JST", "photo_url": None},
            "live": None,
            "route": {"callsign_iata": "JQ671", "airline": "Jetstar Airways", "origin": {"icao": "YPDN", "iata": "DRW", "municipality": "Darwin"}, "destination": {"icao": "YSSY", "iata": "SYD", "municipality": "Sydney"}, "distance_km": 3154},
            "links": {"flightaware": "https://www.flightaware.com/live/flight/JST671", "adsbexchange": "https://globe.adsbexchange.com/?icao=7c6c90", "radarbox": "https://www.airnavradar.com/data/flights/JST671"},
            "sources": ["adsbdb"],
        }
        with patch.object(server, "get_aircraft_intel", return_value=sample_intel):
            r2 = self.client.get("/api/aircraft?icao24=7C6C90&callsign=JST671")
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(r2.json()["route"]["origin"]["iata"], "DRW")


if __name__ == "__main__":
    unittest.main(verbosity=2)
