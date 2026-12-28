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
import datasets_store as ds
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

    def test_exact_timezone_and_dms_and_unlocode(self):
        tz_in = geo_utils.get_timezone_info(28.6139, 77.2090)
        self.assertEqual(tz_in["timezone"], "Asia/Kolkata")
        self.assertEqual(tz_in["utc_offset"], "UTC+05:30")
        self.assertTrue(tz_in["exact"])

        tz_jp = geo_utils.get_timezone_info(35.6762, 139.6503)
        self.assertEqual(tz_jp["timezone"], "Asia/Tokyo")
        self.assertEqual(tz_jp["utc_offset"], "UTC+09:00")

        dms = geo_utils.format_dms(28.6139, 77.2090)
        self.assertIn("N", dms)
        self.assertIn("E", dms)

        coords = geo_utils.parse_unlocode_coords("1858N 07250E")
        self.assertIsNotNone(coords)
        self.assertAlmostEqual(coords[0], 18.96667, places=4)
        self.assertAlmostEqual(coords[1], 72.83333, places=4)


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
        self.assertEqual(body["version"], "2.1.0")
        self.assertIn("uptime_s", body)
        self.assertIn("total_inferences", body)
        self.assertIn("ocr_available", body)
        self.assertIn("ocr_languages", body)
        self.assertIn("datasets_sync_running", body)
        self.assertIn("ais_configured", body)
        self.assertIn("reliefweb_configured", body)
        self.assertIn("cloudflare_radar_configured", body)
        self.assertIn("opensky_configured", body)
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

    def test_datasets_catalog_and_new_layer_contracts(self):
        from unittest.mock import patch

        cat = self.client.get("/api/datasets/catalog")
        self.assertEqual(cat.status_code, 200)
        ids = {d["id"] for d in cat.json()["datasets"]}
        self.assertTrue({"osv5m", "mp16-pro", "geonames", "india-codes", "wri-power-plants"}.issubset(ids))

        fake_point = [{"id": "t1", "name": "Test Item", "lat": 28.6, "lon": 77.2}]
        for layer_name in (
            "mil_flights",
            "metar",
            "landing_points",
            "space_weather",
            "air_quality",
            "ixps",
            "outages",
            "disasters",
            "power_plants",
            "cities",
        ):
            with patch.dict(
                "server.__dict__",
                {
                    "get_mil_flights": lambda: fake_point,
                    "get_metar_reports": lambda **kwargs: fake_point,
                    "get_cable_landing_points": lambda: fake_point,
                    "get_space_weather": lambda: fake_point,
                    "get_air_quality_grid": lambda: fake_point,
                    "get_ixps": lambda: fake_point,
                    "get_internet_outages": lambda: fake_point,
                    "get_disasters": lambda: fake_point,
                    "get_power_plants": lambda: fake_point,
                    "get_cities": lambda: fake_point,
                },
            ):
                lr = self.client.get(f"/api/layers/{layer_name}")
            self.assertEqual(lr.status_code, 200, f"Failed layer {layer_name}")
            self.assertEqual(lr.json()["layer"], layer_name)
            self.assertEqual(lr.json()["count"], 1)

        fake_flights = [
            {"id": "1", "callsign": "DEL1", "lat": 28.6, "lon": 77.2, "altitude_m": 5000, "category": "commercial"},
            {"id": "2", "callsign": "NYC1", "lat": 40.7, "lon": -74.0, "altitude_m": 9000, "category": "commercial"},
        ]
        fake_payload = {
            "items": fake_flights[:1],
            "count": 1,
            "total_global": 2,
            "counts": {"commercial": 2, "private": 0, "jets": 0, "military": 0, "cargo": 0, "helicopters": 0, "emergency": 0},
            "sources": ["mock"],
        }
        with patch.object(server, "get_all_flights", return_value=fake_payload) as mock_fl:
            res = self.client.get("/api/layers/flights?bbox=27,76,30,79")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["count"], 1)
        self.assertEqual(body["total_global"], 2)
        self.assertEqual(body["items"][0]["callsign"], "DEL1")
        self.assertNotIn("cap", body)
        mock_fl.assert_called_once_with(bbox=(27.0, 76.0, 30.0, 79.0))

        # Generic layer bbox filtering keeps cap=250
        res2 = self.client.get("/api/layers/hubs?bbox=27,76,30,79")
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.json()["cap"], 250)
        self.assertTrue(all(27 <= it["lat"] <= 30 and 76 <= it["lon"] <= 79 for it in res2.json()["items"]))

        # Invalid bbox rejected
        bad = self.client.get("/api/layers/hubs?bbox=35,76,20,79")
        self.assertEqual(bad.status_code, 400)


class TestPhase3CctvAndRecon(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)

    def test_recon_ssrf_blocks_private_and_loopback(self):
        blocked = [
            "127.0.0.1",
            "localhost",
            "10.0.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "::1",
            "http://127.0.0.1:8080/admin",
        ]
        for target in blocked:
            res = self.client.get("/api/recon", params={"target": target})
            self.assertEqual(res.status_code, 400, msg=f"Should have blocked {target}")

    def test_recon_endpoint_contract(self):
        from unittest.mock import patch

        fake_result = {
            "target": "example.com",
            "target_type": "domain",
            "resolved_ip": "93.184.216.34",
            "dns_records": {"A": ["93.184.216.34"], "AAAA": [], "MX": [], "TXT": [], "NS": ["ns1.example.com"]},
            "whois": {"registrar": "IANA", "creation_date": "1995-08-14"},
            "geo": {"ip": "93.184.216.34", "lat": 34.05, "lon": -118.24, "country": "United States", "city": "Los Angeles", "asn": "AS15133 Edgecast"},
            "lat": 34.05,
            "lon": -118.24,
            "threat_intel": {"listed": False, "status": "no_results", "url_count": 0, "source": "abuse.ch-urlhaus"},
        }
        with patch.object(server, "sanitize_recon_target", return_value={"host": "example.com", "target_type": "domain", "resolved_ip": "93.184.216.34"}), \
             patch.object(server, "run_recon", return_value=fake_result):
            res = self.client.get("/api/recon?target=example.com")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["resolved_ip"], "93.184.216.34")
        self.assertEqual(body["geo"]["country"], "United States")

    def test_sqlite_cctv_nearest_neighbor(self):
        from contextlib import closing

        cam_id = "unit-test-cam-delhi"
        bd.upsert_cctv_camera(
            {
                "id": cam_id,
                "name": "Connaught Place Test Cam",
                "lat": 28.6315,
                "lon": 77.2167,
                "stream_url": "https://example.com/cp-cam",
                "preview_url": "https://example.com/cp-cam.jpg",
                "source": "unit-test",
            }
        )
        try:
            near = bd.get_nearest_cctv_camera(28.6139, 77.2090, max_km=100.0)
            self.assertIsNotNone(near)
            self.assertEqual(near["id"], cam_id)
            self.assertLess(near["distance_km"], 5.0)

            # Far middle-of-ocean coordinate should return None (outside 100 km)
            far = bd.get_nearest_cctv_camera(-45.0, -140.0, max_km=100.0)
            self.assertIsNone(far)
        finally:
            with bd._DB_LOCK:
                with closing(bd._connect()) as conn, conn:
                    conn.execute("DELETE FROM cctv_cameras WHERE id = ?", (cam_id,))


class TestPhase4PerformanceAndOnnx(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)

    def test_health_exposes_cuda_diagnostic_telemetry(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertIn("cuda_diagnostic", body)
        diag = body["cuda_diagnostic"]
        for key in (
            "cuda_available",
            "cuda_version",
            "cuda_visible_devices",
            "onnx_available",
            "onnx_model_exists",
            "recommended_backend",
            "diagnosis",
        ):
            self.assertIn(key, diag)

    def test_new_layer_contracts(self):
        from unittest.mock import patch

        fake_point = [{"id": "t1", "name": "Test Item", "lat": 28.6, "lon": 77.2}]
        for layer_name in (
            "mil_flights",
            "metar",
            "landing_points",
            "space_weather",
            "air_quality",
            "ixps",
            "outages",
            "disasters",
            "power_plants",
            "cities",
        ):
            with patch.dict(
                "server.__dict__",
                {
                    "get_mil_flights": lambda: fake_point,
                    "get_metar_reports": lambda **kwargs: fake_point,
                    "get_cable_landing_points": lambda: fake_point,
                    "get_space_weather": lambda: fake_point,
                    "get_air_quality_grid": lambda: fake_point,
                    "get_ixps": lambda: fake_point,
                    "get_internet_outages": lambda: fake_point,
                    "get_disasters": lambda: fake_point,
                    "get_power_plants": lambda: fake_point,
                    "get_cities": lambda: fake_point,
                },
            ):
                lr = self.client.get(f"/api/layers/{layer_name}")
            self.assertEqual(lr.status_code, 200, f"Failed layer {layer_name}")
            self.assertEqual(lr.json()["layer"], layer_name)
            self.assertEqual(lr.json()["count"], 1)

    def test_2026_apis_radar_gibs_metar_gdelt_and_guards(self):
        from unittest.mock import patch
        import layers as ly

        # 1. RainViewer strict past-only, scheme=2, max_zoom=7
        with patch.object(
            ly,
            "_fetch_json",
            return_value={
                "host": "https://tilecache.rainviewer.com",
                "radar": {
                    "past": [{"time": 1700000000, "path": "/v2/radar/abc"}],
                    "nowcast": [{"time": 1700000600, "path": "/v2/radar/discontinued"}],
                },
            },
        ):
            ly._CACHE.pop("rainviewer_frames", None)
            rv = self.client.get("/api/radar/frames")
        self.assertEqual(rv.status_code, 200)
        rv_body = rv.json()
        self.assertEqual(rv_body["color_scheme"], 2)
        self.assertEqual(rv_body["max_zoom"], 7)
        self.assertEqual(len(rv_body["frames"]), 1)
        self.assertEqual(rv_body["frames"][0]["kind"], "past")

        # 2. NASA GIBS catalog
        gb = self.client.get("/api/gibs/layers")
        self.assertEqual(gb.status_code, 200)
        self.assertGreaterEqual(len(gb.json()["layers"]), 2)
        self.assertIn("MODIS", gb.json()["layers"][0]["id"])

        # 3. METAR proxy + AviationWeather cap protection
        with patch.object(
            ly,
            "_fetch_json",
            return_value=[
                {
                    "icaoId": "VIDP",
                    "name": "Indira Gandhi Intl",
                    "lat": 28.5562,
                    "lon": 77.1,
                    "temp": 24,
                    "dewp": 12,
                    "wdir": 270,
                    "wspd": 8,
                    "visib": "6+",
                    "fltCat": "VFR",
                    "rawOb": "VIDP 261000Z 27008KT 6000 SKC 24/12 Q1016",
                }
            ],
        ):
            ly._CACHE.pop("metar:VIDP", None)
            mt = self.client.get("/api/weather/metar?ids=VIDP")
        self.assertEqual(mt.status_code, 200)
        self.assertEqual(mt.json()["count"], 1)
        self.assertEqual(mt.json()["items"][0]["icao"], "VIDP")
        self.assertEqual(mt.json()["items"][0]["flt_cat"], "VFR")

        # 4. GDELT deduplication helper
        deduped = ly._dedupe_gdelt_items(
            [
                {"name": "Delhi Protest", "lat": 28.61, "lon": 77.21, "count": 4},
                {"name": "Delhi Protest", "lat": 28.62, "lon": 77.22, "count": 12},
            ]
        )
        self.assertEqual(len(deduped), 1)
        self.assertEqual(deduped[0]["count"], 12)

        # 5. Candidate error radius helper & EXIF fields
        self.assertGreaterEqual(server._estimate_error_radius_km(0.85, 1), 12.0)
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tf:
            from PIL import Image
            Image.new("RGB", (32, 24)).save(tf.name, format="JPEG")
            p = Path(tf.name)
        try:
            exif = server._extract_exif_info(p)
            self.assertEqual(exif["resolution"], "32x24")
            self.assertIn("focal_length", exif)
            self.assertIn("has_gps", exif)
        finally:
            p.unlink(missing_ok=True)

    def test_point_intel_contract(self):
        from unittest.mock import patch

        with patch.object(server, "get_weather_at", return_value={"temp_c": 25.0, "elevation_m": 216.0}), \
             patch.object(server, "get_air_quality_at", return_value={"european_aqi": 45, "pm2_5": 18.2}), \
             patch.object(server, "get_nearby_landmarks", return_value=[{"name": "India Gate", "kind": "monument"}]), \
             patch.object(server, "get_street_imagery_near", return_value=[{"id": "p1", "thumb_url": "https://example.com/t.jpg"}]), \
             patch.object(server, "_reverse_geocode", return_value="New Delhi, Delhi, India"):
            res = self.client.get("/api/point-intel?lat=28.6139&lon=77.2090")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertIn("dms", body)
        self.assertIn("solar", body)
        self.assertEqual(body["capital"]["timezone"], "Asia/Kolkata")
        self.assertEqual(body["air_quality"]["european_aqi"], 45)
        self.assertEqual(len(body["street_imagery"]), 1)

    def test_new_osint_and_sync_endpoints(self):
        from unittest.mock import patch

        # 1. Solar endpoint
        sol = self.client.get("/api/osint/solar?lat=28.6139&lon=77.2090&datetime=2026:06:21%2012:00:00")
        self.assertEqual(sol.status_code, 200)
        sbody = sol.json()
        self.assertTrue(sbody["from_exif_timestamp"])
        self.assertGreater(sbody["solar_elevation_deg"], 60.0)
        self.assertEqual(sbody["daylight_phase"], "daylight")

        # 2. GeoIP SSRF block & mocked lookup
        bad_geoip = self.client.get("/api/osint/geoip?target=127.0.0.1")
        self.assertEqual(bad_geoip.status_code, 400)
        with patch.object(
            server,
            "lookup_host_geoip",
            return_value={"host": "example.com", "ip": "93.184.216.34", "country_code": "US", "asn": 15133},
        ):
            ok_geoip = self.client.get("/api/osint/geoip?target=example.com")
        self.assertEqual(ok_geoip.status_code, 200)
        self.assertEqual(ok_geoip.json()["country_code"], "US")

        # 3. Cyclones layer & spatial CCTV filter
        with patch.object(
            server,
            "get_cyclones",
            return_value=[{"id": "nhc-1", "name": "Test Cyclone", "lat": 15.0, "lon": 85.0}],
        ):
            cyc = self.client.get("/api/layers/cyclones")
        self.assertEqual(cyc.status_code, 200)
        self.assertEqual(cyc.json()["layer"], "cyclones")
        self.assertEqual(cyc.json()["count"], 1)

        cctv_near = self.client.get("/api/layers/cctv?lat=28.61&lon=77.21&radius_km=50")
        self.assertEqual(cctv_near.status_code, 200)
        self.assertGreaterEqual(cctv_near.json()["count"], 1)

        # 4. Sync status endpoint
        st = self.client.get("/api/datasets/sync/status")
        self.assertEqual(st.status_code, 200)
        self.assertIn("running", st.json())
        self.assertIn("india_rail_stations", st.json()["geo_stats"]["counts"])


class TestOcrAndRerank(unittest.TestCase):
    def test_ocr_pincode_rto_rail_std_matching_and_rerank(self):
        from contextlib import closing
        import csv
        import io
        import layers as ly

        ds.init_geo_tables()
        with ds._DB_LOCK:
            with closing(ds._connect()) as conn, conn:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO india_pincodes
                    (pincode, office_name, district, state_name, lat, lon)
                    VALUES ('499991', 'Test GPO', 'Pune', 'Maharashtra', 18.5204, 73.8567)
                    """
                )
                conn.execute(
                    """
                    INSERT OR REPLACE INTO india_rto
                    (reg_no, place, state, lat, lon)
                    VALUES ('ZZ99', 'Pune', 'Maharashtra', 18.5204, 73.8567)
                    """
                )
        try:
            matches = ds.match_ocr_to_locations(
                ["Shop 4, 499991", "ZZ-99 AB 1234", "NDLS JN PLATFORM 1", "Tel: 022-22651234"]
            )
            kinds = {m["kind"] for m in matches}
            self.assertIn("india_pincode", kinds)
            self.assertIn("india_rto", kinds)
            self.assertIn("india_railway_station", kinds)
            self.assertIn("india_std_code", kinds)

            raw_preds = [(28.6139, 77.2090, 0.7), (18.53, 73.85, 0.3)]
            reranked, changed = server._apply_ocr_rerank(raw_preds, matches, top_k=2)
            self.assertTrue(changed)
            self.assertAlmostEqual(reranked[0][0], 18.53, places=2)

            # CSV schema validation guard
            bad_reader = csv.DictReader(io.StringIO("wrong_col1,wrong_col2\n1,2\n"))
            with self.assertRaises(ValueError):
                ds._validate_csv_columns(bad_reader, ("ident", "name"), "TestDataset")

            # Bounded layer cache check
            orig_max = ly._MAX_CACHE_ENTRIES
            try:
                ly._MAX_CACHE_ENTRIES = 5
                for i in range(8):
                    ly._set_cached(f"unit_test_bound_{i}", 60, i)
                self.assertLessEqual(len(ly._CACHE), 5)
            finally:
                for i in range(8):
                    ly._CACHE.pop(f"unit_test_bound_{i}", None)
                ly._MAX_CACHE_ENTRIES = orig_max
        finally:
            with ds._DB_LOCK:
                with closing(ds._connect()) as conn, conn:
                    conn.execute("DELETE FROM india_pincodes WHERE pincode = '499991'")
                    conn.execute("DELETE FROM india_rto WHERE reg_no = 'ZZ99'")


class TestVisionApiStandaloneAndSignals(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)

    def test_vlm_default_model_and_environment_signals_sanitization(self):
        import asyncio
        import json
        import tempfile
        from unittest.mock import patch
        import httpx
        from PIL import Image
        import vlm_utils

        self.assertEqual(vlm_utils.DEFAULT_GEMINI_MODEL, "gemini-3.5-flash-lite")

        captured = {}

        def _handler(request: httpx.Request) -> httpx.Response:
            captured["url"] = str(request.url)
            captured["body"] = json.loads(request.content.decode("utf-8"))
            text = json.dumps({
                "selected_rank": 1,
                "refined_lat": 35.6595,
                "refined_lon": 139.7006,
                "country_guess": "<b>Japan</b>",
                "region_guess": "Shibuya, Tokyo",
                "confidence_tier": "High",
                "top_candidates": [
                    {"lat": 35.6595, "lon": 139.7006, "probability": 0.82, "place_label": "Shibuya"},
                    {"lat": 35.6895, "lon": 139.6917, "probability": 0.18, "place_label": "Shinjuku"},
                ],
                "environment_signals": {
                    "architecture": "<script>x()</script>Dense neon towers",
                    "road_and_traffic": "Left-side traffic, white crosswalk grid",
                    "signage_and_language": "Japanese kanji & katakana storefronts",
                },
                "evidence_clues": ["Scramble crosswalk", "Japanese signage"],
                "ocr_match_summary": "Kanji text confirmed Tokyo.",
            })
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": text}]}}]},
            )

        orig_client = httpx.AsyncClient
        transport = httpx.MockTransport(_handler)

        def _mock_client(*args, **kwargs):
            kwargs["transport"] = transport
            return orig_client(*args, **kwargs)

        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tf:
            Image.new("RGB", (32, 32), color=(50, 80, 120)).save(tf, format="JPEG")
            img_path = Path(tf.name)
        try:
            with patch.object(vlm_utils.httpx, "AsyncClient", side_effect=_mock_client):
                res = asyncio.run(
                    vlm_utils.locate_with_vlm(
                        img_path,
                        ["SHIBUYA"],
                        api_key="test-key",
                        provider="gemini",
                        top_k=2,
                    )
                )
        finally:
            img_path.unlink(missing_ok=True)

        self.assertIsNotNone(res)
        self.assertEqual(res["mode"], "vlm_only")
        self.assertEqual(res["country_guess"], "Japan")
        self.assertNotIn("<script>", res["environment_signals"]["architecture"])
        self.assertEqual(len(res["top_candidates"]), 2)
        self.assertIn("gemini-3.5-flash-lite", captured["url"])
        self.assertNotIn("temperature", captured["body"]["generationConfig"])

    def test_predict_and_stream_vlm_only_mode(self):
        import io
        import json
        from contextlib import closing
        from unittest.mock import patch
        from PIL import Image

        buf = io.BytesIO()
        Image.new("RGB", (32, 32), color=(80, 120, 160)).save(buf, format="JPEG")
        img_bytes = buf.getvalue()

        fake_vlm = {
            "selected_rank": 1,
            "refined_lat": 48.8584,
            "refined_lon": 2.2945,
            "country_guess": "France",
            "region_guess": "Paris",
            "confidence_tier": "Very High",
            "top_candidates": [
                {"lat": 48.8584, "lon": 2.2945, "probability": 0.94, "place_label": "Champ de Mars"}
            ],
            "environment_signals": {"architecture": "Haussmannian facades"},
            "evidence_clues": ["Lattice iron tower"],
            "ocr_match_summary": "No OCR needed.",
            "provider": "gemini",
            "model": "gemini-3.5-flash-lite",
            "mode": "vlm_only",
        }

        prev_mode = os.environ.get("GEOLOC_MODE")
        os.environ["GEOLOC_MODE"] = "vlm_only"
        server.rate_limiter.reset()
        server.image_dedupe_cache.reset()
        try:
            with patch.object(server, "is_vlm_available", return_value=True), \
                 patch.object(server, "locate_with_vlm", return_value=fake_vlm), \
                 patch.object(server, "extract_ocr_clues_with_conf", return_value=[]), \
                 patch.object(server, "_reverse_geocode", return_value="Paris, France"), \
                 patch.object(server, "get_nearby_landmarks", return_value=[]):
                res = self.client.post(
                    "/api/predict",
                    files={"file": ("eiffel.jpg", img_bytes, "image/jpeg")},
                    data={"region": "world", "top_k": "3"},
                )
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertEqual(body["device"], "vlm:gemini")
                self.assertEqual(body["place_name"], "Paris, France")
                self.assertEqual(body["reasoning"]["country_guess"], "France")
                self.assertEqual(body["predictions"][0]["lat"], 48.8584)
                sid1 = body.get("scan_id")

                sres = self.client.post(
                    "/api/predict/stream",
                    files={"file": ("eiffel2.jpg", img_bytes, "image/jpeg")},
                    data={"region": "world", "top_k": "3"},
                )
                self.assertEqual(sres.status_code, 200)
                self.assertIn('"step": "geoclip", "status": "skipped"', sres.text)
                self.assertIn("Paris, France", sres.text)
                result_line = sres.text.split("event: result\ndata: ")[1].split("\n\n")[0]
                sid2 = json.loads(result_line).get("scan_id")

                for sid in (sid1, sid2):
                    if sid:
                        with bd._DB_LOCK:
                            with closing(bd._connect()) as conn, conn:
                                conn.execute("DELETE FROM scans WHERE id = ?", (sid,))
        finally:
            if prev_mode is None:
                os.environ.pop("GEOLOC_MODE", None)
            else:
                os.environ["GEOLOC_MODE"] = prev_mode
            server.rate_limiter.reset()
            server.image_dedupe_cache.reset()

    def test_health_exposes_geoloc_capabilities(self):
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("geoclip_available", data)
        self.assertIn("geoloc_mode", data)


if __name__ == "__main__":
    unittest.main(verbosity=2)
