"""Comprehensive security verification suite for all 10 backend defenses.

Tests cover:
1. Strict CORS allowlist & wildcard rejection
2. Per-IP & per-endpoint sliding-window rate limiting + stale bucket pruning
3. API key & HS256 JWT authentication (including AUTH_REQUIRED=1 fail-closed)
4. Role-based access control (viewer denied 403 / admin allowed on mutating routes)
5. Global ASGI body size limits (pre-parsing 413 on JSON, multipart, streamed)
6. Strict Pydantic & validator input checks across all endpoints
7. Production docs disabled when ENV=production (/docs, /redoc, /openapi.json -> 404)
8. Concurrency & timeout guards (503 on saturation, 504 on timeout)
9. Error sanitization, X-Request-ID, and hardened security response headers
10. TrustedHostMiddleware rejecting spoofed Host headers (400)
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["DISABLE_BG_WORKER"] = "1"

from fastapi import HTTPException
from fastapi.testclient import TestClient

import security_middleware as sm
import server


_AUTH_ENV_KEYS = (
    "ENV",
    "ALLOWED_ORIGINS",
    "ALLOWED_HOSTS",
    "TRUST_PROXY_HEADERS",
    "API_KEYS",
    "ADMIN_API_KEYS",
    "JWT_SECRET",
    "AUTH_REQUIRED",
)


def _make_jwt(header: dict, payload: dict, secret: str) -> str:
    def _b64(raw: bytes) -> str:
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

    h = _b64(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p = _b64(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64(hmac.new(secret.encode("utf-8"), f"{h}.{p}".encode("ascii"), hashlib.sha256).digest())
    return f"{h}.{p}.{sig}"


class _EnvIsolatedTestCase(unittest.TestCase):
    """Base test case that snapshots/restores security env vars and resets rate limiter."""

    def setUp(self) -> None:
        self._saved_env = {k: os.environ.get(k) for k in _AUTH_ENV_KEYS}
        for key in _AUTH_ENV_KEYS:
            os.environ.pop(key, None)
        server.rate_limiter.reset()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        server.rate_limiter.reset()
        for key, value in self._saved_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value


class TestDefense01CorsAllowlist(_EnvIsolatedTestCase):
    def test_allowed_origins_receive_acao_header(self) -> None:
        for origin in ("https://smoothnoperator.github.io", "http://127.0.0.1:8000"):
            res = self.client.get("/api/health", headers={"Origin": origin})
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.headers.get("access-control-allow-origin"), origin)

            pre = self.client.options(
                "/api/assistant",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "Authorization,Content-Type,X-API-Key",
                },
            )
            self.assertEqual(pre.status_code, 200)
            self.assertEqual(pre.headers.get("access-control-allow-origin"), origin)
            self.assertNotEqual(pre.headers.get("access-control-allow-credentials"), "true")

    def test_arbitrary_origin_blocked_from_acao_header(self) -> None:
        evil = "https://evil.example"
        res = self.client.get("/api/health", headers={"Origin": evil})
        self.assertEqual(res.status_code, 200)
        self.assertIsNone(res.headers.get("access-control-allow-origin"))

        pre = self.client.options(
            "/api/assistant",
            headers={
                "Origin": evil,
                "Access-Control-Request-Method": "POST",
            },
        )
        self.assertIsNone(pre.headers.get("access-control-allow-origin"))

    def test_wildcard_origin_rejected_by_load_security_config(self) -> None:
        os.environ["ALLOWED_ORIGINS"] = "*,https://smoothnoperator.github.io,https://*.evil.example"
        with self.assertLogs("geodetector.security", level="WARNING") as logs:
            cfg = sm.load_security_config()
        self.assertEqual(cfg.allowed_origins, ["https://smoothnoperator.github.io"])
        self.assertFalse(any("*" in o for o in cfg.allowed_origins))
        self.assertTrue(any("wildcard" in msg.lower() for msg in logs.output))

    def test_production_drops_dev_origins(self) -> None:
        os.environ["ENV"] = "production"
        cfg = sm.load_security_config()
        self.assertIn("https://smoothnoperator.github.io", cfg.allowed_origins)
        self.assertIn("http://127.0.0.1:8000", cfg.allowed_origins)
        self.assertNotIn("http://localhost:5173", cfg.allowed_origins)
        self.assertNotIn("http://127.0.0.1:5173", cfg.allowed_origins)


class TestDefense02RateLimiting(_EnvIsolatedTestCase):
    def test_recon_rate_limit_independent_per_ip_and_endpoint(self) -> None:
        os.environ["TRUST_PROXY_HEADERS"] = "1"
        fake_recon = {
            "target": "example.com",
            "target_type": "domain",
            "resolved_ip": "93.184.216.34",
            "dns_records": {"A": ["93.184.216.34"]},
            "whois": {},
            "geo": {},
            "lat": 34.05,
            "lon": -118.24,
            "threat_intel": {},
        }
        with patch.object(server, "sanitize_recon_target", return_value={"host": "example.com"}), \
             patch.object(server, "run_recon", return_value=fake_recon):
            # /api/recon cap is 10 per 60s
            for i in range(10):
                res = self.client.get(
                    "/api/recon?target=example.com",
                    headers={"X-Forwarded-For": "203.0.113.10"},
                )
                self.assertEqual(res.status_code, 200, f"request {i + 1} should pass")

            blocked = self.client.get(
                "/api/recon?target=example.com",
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            self.assertEqual(blocked.status_code, 429)
            self.assertIn("retry-after", blocked.headers)
            self.assertGreaterEqual(int(blocked.headers["retry-after"]), 1)

            # Different IP on same endpoint still allowed
            other_ip = self.client.get(
                "/api/recon?target=example.com",
                headers={"X-Forwarded-For": "203.0.113.20"},
            )
            self.assertEqual(other_ip.status_code, 200)

            # Same blocked IP on different endpoint still allowed
            other_ep = self.client.post(
                "/api/assistant",
                json={"query": "show flights"},
                headers={"X-Forwarded-For": "203.0.113.10"},
            )
            self.assertEqual(other_ep.status_code, 200)

    def test_assistant_and_predict_rate_limits_trigger_429(self) -> None:
        os.environ["TRUST_PROXY_HEADERS"] = "1"
        for _ in range(20):
            res = self.client.post(
                "/api/assistant",
                json={"query": "show earthquakes"},
                headers={"X-Forwarded-For": "198.51.100.5"},
            )
            self.assertEqual(res.status_code, 200)

        blocked_a = self.client.post(
            "/api/assistant",
            json={"query": "show earthquakes"},
            headers={"X-Forwarded-For": "198.51.100.5"},
        )
        self.assertEqual(blocked_a.status_code, 429)
        self.assertIn("retry-after", blocked_a.headers)

        # /api/predict respects server.RATE_LIMIT_MAX_REQUESTS
        prev_max = server.RATE_LIMIT_MAX_REQUESTS
        server.RATE_LIMIT_MAX_REQUESTS = 2
        try:
            for _ in range(2):
                # Bad upload returns 400 after passing rate limiter
                res = self.client.post(
                    "/api/predict",
                    files={"file": ("bad.jpg", b"not-an-image", "image/jpeg")},
                    headers={"X-Forwarded-For": "198.51.100.9"},
                )
                self.assertEqual(res.status_code, 400)
            blocked_p = self.client.post(
                "/api/predict",
                files={"file": ("bad.jpg", b"not-an-image", "image/jpeg")},
                headers={"X-Forwarded-For": "198.51.100.9"},
            )
            self.assertEqual(blocked_p.status_code, 429)
            self.assertIn("retry-after", blocked_p.headers)
        finally:
            server.RATE_LIMIT_MAX_REQUESTS = prev_max

    def test_xff_ignored_when_trust_proxy_headers_disabled(self) -> None:
        # TRUST_PROXY_HEADERS is unset
        with patch.object(server, "sanitize_recon_target", return_value={"host": "example.com"}), \
             patch.object(server, "run_recon", return_value={"target": "example.com"}):
            for _ in range(10):
                res = self.client.get(
                    "/api/recon?target=example.com",
                    headers={"X-Forwarded-For": "198.51.100.1"},
                )
                self.assertEqual(res.status_code, 200)
            # Spoofing a different X-Forwarded-For must NOT bypass the limit
            blocked = self.client.get(
                "/api/recon?target=example.com",
                headers={"X-Forwarded-For": "198.51.100.250"},
            )
            self.assertEqual(blocked.status_code, 429)

    def test_stale_buckets_prune_and_bound_memory(self) -> None:
        now = [100.0]
        limiter = sm.RateLimiter(
            profiles={"default": (2, 10.0)},
            max_buckets=5,
            prune_every=100,
            clock=lambda: now[0],
        )
        for i in range(5):
            limiter.check(f"198.51.100.{i}", "default")
        self.assertEqual(limiter.bucket_count(), 5)

        # Advance past window; next check should prune stale buckets
        now[0] = 115.0
        pruned = limiter.prune_expired()
        self.assertEqual(pruned, 5)
        self.assertEqual(limiter.bucket_count(), 0)

        # Active buckets still respect max_buckets cap
        for i in range(8):
            limiter.check(f"203.0.113.{i}", "default")
        self.assertLessEqual(limiter.bucket_count(), 5)


class TestDefense03AuthAndJwt(_EnvIsolatedTestCase):
    def test_viewer_api_key_and_valid_hs256_jwt(self) -> None:
        os.environ["API_KEYS"] = "viewer-secret-key"
        os.environ["JWT_SECRET"] = "super-secret-hmac-key"

        # No credential -> 401
        r_no_auth = self.client.get("/api/scans")
        self.assertEqual(r_no_auth.status_code, 401)
        self.assertEqual(r_no_auth.headers.get("www-authenticate"), "Bearer")

        # Valid X-API-Key
        r_key = self.client.get("/api/scans", headers={"X-API-Key": "viewer-secret-key"})
        self.assertEqual(r_key.status_code, 200)

        # Valid Authorization: Bearer <api_key>
        r_bearer_key = self.client.get(
            "/api/scans", headers={"Authorization": "Bearer viewer-secret-key"}
        )
        self.assertEqual(r_bearer_key.status_code, 200)

        # Valid HS256 JWT
        import time

        tok = sm.create_hs256_jwt(
            {"sub": "analyst-1", "role": "viewer", "exp": time.time() + 300},
            "super-secret-hmac-key",
        )
        r_jwt = self.client.get("/api/scans", headers={"Authorization": f"Bearer {tok}"})
        self.assertEqual(r_jwt.status_code, 200)

    def test_invalid_expired_wrong_alg_jwt_and_bad_key_return_401(self) -> None:
        import time

        secret = "super-secret-hmac-key"
        os.environ["API_KEYS"] = "viewer-secret-key"
        os.environ["JWT_SECRET"] = secret

        bad_key = self.client.get("/api/scans", headers={"X-API-Key": "wrong-key"})
        self.assertEqual(bad_key.status_code, 401)

        bad_scheme = self.client.get("/api/scans", headers={"Authorization": "Basic abcdef"})
        self.assertEqual(bad_scheme.status_code, 401)

        expired = sm.create_hs256_jwt(
            {"sub": "u1", "role": "viewer", "exp": time.time() - 60},
            secret,
        )
        self.assertEqual(
            self.client.get("/api/scans", headers={"Authorization": f"Bearer {expired}"}).status_code,
            401,
        )

        not_yet_valid = sm.create_hs256_jwt(
            {"sub": "u1", "role": "viewer", "nbf": time.time() + 300, "exp": time.time() + 600},
            secret,
        )
        self.assertEqual(
            self.client.get(
                "/api/scans", headers={"Authorization": f"Bearer {not_yet_valid}"}
            ).status_code,
            401,
        )

        wrong_sig = sm.create_hs256_jwt(
            {"sub": "u1", "role": "viewer", "exp": time.time() + 300},
            "different-secret",
        )
        self.assertEqual(
            self.client.get("/api/scans", headers={"Authorization": f"Bearer {wrong_sig}"}).status_code,
            401,
        )

        alg_none = _make_jwt(
            {"alg": "none", "typ": "JWT"},
            {"sub": "u1", "role": "admin", "exp": time.time() + 300},
            secret,
        )
        self.assertEqual(
            self.client.get("/api/scans", headers={"Authorization": f"Bearer {alg_none}"}).status_code,
            401,
        )

        wrong_alg = _make_jwt(
            {"alg": "HS512", "typ": "JWT"},
            {"sub": "u1", "role": "admin", "exp": time.time() + 300},
            secret,
        )
        self.assertEqual(
            self.client.get("/api/scans", headers={"Authorization": f"Bearer {wrong_alg}"}).status_code,
            401,
        )

        bad_role = sm.create_hs256_jwt(
            {"sub": "u1", "role": "superadmin", "exp": time.time() + 300},
            secret,
        )
        self.assertEqual(
            self.client.get("/api/scans", headers={"Authorization": f"Bearer {bad_role}"}).status_code,
            401,
        )

    def test_auth_required_fails_closed_without_keys(self) -> None:
        os.environ["AUTH_REQUIRED"] = "1"
        res_viewer = self.client.get("/api/scans")
        self.assertEqual(res_viewer.status_code, 503)

        res_admin = self.client.delete("/api/scans")
        self.assertEqual(res_admin.status_code, 503)

        # Even with AUTH_REQUIRED=1 + key set, unauthenticated returns 401
        os.environ["API_KEYS"] = "v-key"
        self.assertEqual(self.client.get("/api/scans").status_code, 401)


class TestDefense04Rbac(_EnvIsolatedTestCase):
    def test_viewer_denied_403_and_admin_allowed_on_mutating_routes(self) -> None:
        import time

        secret = "rbac-jwt-secret"
        os.environ["API_KEYS"] = "viewer-k"
        os.environ["ADMIN_API_KEYS"] = "admin-k"
        os.environ["JWT_SECRET"] = secret

        viewer_jwt = sm.create_hs256_jwt(
            {"sub": "v", "role": "viewer", "exp": time.time() + 300}, secret
        )
        admin_jwt = sm.create_hs256_jwt(
            {"sub": "a", "role": "admin", "exp": time.time() + 300}, secret
        )

        class FakePredictor:
            def predict(self, _path, top_k=1):
                return [(28.6139, 77.2090, 0.9)][:top_k]

        csv_bytes = b"image_path,lat,lon\nnonexistent_test_img.jpg,28.6,77.2\n"

        with patch.object(server, "clear_scans", return_value=3) as mock_clear, \
             patch.object(server, "refresh_all_snapshots", return_value={"hubs": 1}) as mock_refresh, \
             patch.object(server, "get_data_summary", return_value={"db_exists": True}), \
             patch.object(server, "get_predictor", return_value=FakePredictor()):
            # Viewer key & JWT denied 403 on all 3 admin endpoints
            for headers in (
                {"X-API-Key": "viewer-k"},
                {"Authorization": f"Bearer {viewer_jwt}"},
            ):
                self.assertEqual(self.client.delete("/api/scans", headers=headers).status_code, 403)
                self.assertEqual(
                    self.client.post("/api/data/refresh", headers=headers).status_code, 403
                )
                self.assertEqual(
                    self.client.post(
                        "/api/evaluate",
                        headers=headers,
                        files={"file": ("eval.csv", csv_bytes, "text/csv")},
                    ).status_code,
                    403,
                )

            # None of the mocked mutating handlers should have been invoked
            mock_clear.assert_not_called()
            mock_refresh.assert_not_called()

            # Admin key succeeds on all 3
            admin_key_hdr = {"X-API-Key": "admin-k"}
            self.assertEqual(self.client.delete("/api/scans", headers=admin_key_hdr).status_code, 200)
            self.assertEqual(
                self.client.post("/api/data/refresh", headers=admin_key_hdr).status_code, 200
            )
            self.assertEqual(
                self.client.post(
                    "/api/evaluate",
                    headers=admin_key_hdr,
                    files={"file": ("eval.csv", csv_bytes, "text/csv")},
                ).status_code,
                200,
            )

            # Admin JWT also succeeds
            admin_jwt_hdr = {"Authorization": f"Bearer {admin_jwt}"}
            self.assertEqual(self.client.delete("/api/scans", headers=admin_jwt_hdr).status_code, 200)
            self.assertEqual(
                self.client.post("/api/data/refresh", headers=admin_jwt_hdr).status_code, 200
            )
            self.assertEqual(
                self.client.post(
                    "/api/evaluate",
                    headers=admin_jwt_hdr,
                    files={"file": ("eval.csv", csv_bytes, "text/csv")},
                ).status_code,
                200,
            )
            self.assertEqual(mock_clear.call_count, 2)
            self.assertEqual(mock_refresh.call_count, 2)

    def test_admin_only_key_still_blocks_anonymous_admin_calls(self) -> None:
        os.environ["ADMIN_API_KEYS"] = "only-admin"
        self.assertEqual(self.client.delete("/api/scans").status_code, 401)
        self.assertEqual(self.client.post("/api/data/refresh").status_code, 401)
        self.assertEqual(
            self.client.post(
                "/api/evaluate",
                files={"file": ("eval.csv", b"image_path,lat,lon\n", "text/csv")},
            ).status_code,
            401,
        )


class TestDefense05BodySizeLimits(_EnvIsolatedTestCase):
    def test_oversized_json_on_assistant_returns_413(self) -> None:
        oversized = json.dumps({"query": "a" * (70 * 1024)})
        res = self.client.post(
            "/api/assistant",
            content=oversized,
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(res.status_code, 413)
        self.assertIn("max_bytes", res.json())
        self.assertEqual(res.headers.get("x-content-type-options"), "nosniff")
        self.assertIn("x-request-id", res.headers)

    def test_oversized_multipart_on_predict_rejected_before_parsing(self) -> None:
        payload = b"0" * (10 * 1024 * 1024 + 4096)
        with patch.object(server, "_prepare_uploaded_image") as mock_prep:
            res = self.client.post(
                "/api/predict",
                files={"file": ("huge.jpg", payload, "image/jpeg")},
            )
        self.assertEqual(res.status_code, 413)
        mock_prep.assert_not_called()

    def test_streamed_body_without_content_length_returns_413(self) -> None:
        # Exercise BodySizeLimitMiddleware directly with chunked receive (no Content-Length)
        called_downstream = []

        async def _dummy_app(scope, receive, send):
            called_downstream.append(True)
            while True:
                msg = await receive()
                if not msg.get("more_body", False):
                    break
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

        mw = sm.BodySizeLimitMiddleware(_dummy_app, limits={}, default_api_limit=1024)
        sent = []
        chunks = [b"x" * 600, b"y" * 600]
        idx = [0]

        async def _receive():
            i = idx[0]
            idx[0] += 1
            if i < len(chunks):
                return {"type": "http.request", "body": chunks[i], "more_body": i < len(chunks) - 1}
            return {"type": "http.request", "body": b"", "more_body": False}

        async def _send(msg):
            sent.append(msg)

        scope = {"type": "http", "path": "/api/assistant", "headers": []}
        asyncio.run(mw(scope, _receive, _send))
        self.assertEqual(sent[0]["status"], 413)
        body = json.loads(sent[1]["body"].decode("utf-8"))
        self.assertEqual(body["max_bytes"], 1024)

    def test_oversized_evaluate_body_returns_413(self) -> None:
        big_csv = b"image_path,lat,lon\n" + (b"a.jpg,0,0\n" * 250_000)
        res = self.client.post(
            "/api/evaluate",
            files={"file": ("big.csv", big_csv, "text/csv")},
        )
        self.assertEqual(res.status_code, 413)


class TestDefense06StrictSchemaValidation(_EnvIsolatedTestCase):
    def test_invalid_coordinates_rejected(self) -> None:
        for lat, lon in ((91.0, 0.0), (-91.0, 0.0), (0.0, 181.0), (0.0, -181.0)):
            self.assertIn(
                self.client.get(f"/api/point-intel?lat={lat}&lon={lon}").status_code,
                (400, 422),
            )
            self.assertIn(
                self.client.get(f"/api/verify-imagery?lat={lat}&lon={lon}").status_code,
                (400, 422),
            )
            self.assertIn(
                self.client.get(f"/api/sweep?lat={lat}&lon={lon}").status_code,
                (400, 422),
            )

    def test_invalid_top_k_and_region_on_predict(self) -> None:
        for bad_top_k in ("0", "11", "-1"):
            res = self.client.post(
                "/api/predict",
                files={"file": ("a.jpg", b"not-an-image", "image/jpeg")},
                data={"region": "world", "top_k": bad_top_k},
            )
            self.assertIn(res.status_code, (400, 422), f"top_k={bad_top_k}")

        res_reg = self.client.post(
            "/api/predict",
            files={"file": ("a.jpg", b"not-an-image", "image/jpeg")},
            data={"region": "mars", "top_k": "3"},
        )
        self.assertIn(res_reg.status_code, (400, 422))

        res_coord = self.client.post(
            "/api/predict",
            files={"file": ("a.jpg", b"not-an-image", "image/jpeg")},
            data={"region": "world", "top_k": "3", "true_lat": "123.0", "true_lon": "0.0"},
        )
        self.assertIn(res_coord.status_code, (400, 422))

    def test_invalid_assistant_query_and_extra_fields(self) -> None:
        for payload in (
            {"query": ""},
            {"query": "   "},
            {"query": "x" * 501},
            {"query": "hello\x00world"},
            {"query": "hello", "unexpected": True},
        ):
            res = self.client.post("/api/assistant", json=payload)
            self.assertIn(res.status_code, (400, 422), f"payload={str(payload)[:40]}")

    def test_invalid_sweep_radius_format_and_layers(self) -> None:
        for qs in (
            "lat=28.6&lon=77.2&radius_km=0",
            "lat=28.6&lon=77.2&radius_km=3000",
            "lat=28.6&lon=77.2&format=xml",
            "lat=28.6&lon=77.2&layers=hubs;DROP",
        ):
            res = self.client.get(f"/api/sweep?{qs}")
            self.assertIn(res.status_code, (400, 422), f"qs={qs}")

    def test_invalid_verify_imagery_radius_and_scans_limit(self) -> None:
        self.assertIn(
            self.client.get("/api/verify-imagery?lat=28.6&lon=77.2&radius_m=10").status_code,
            (400, 422),
        )
        self.assertIn(
            self.client.get("/api/verify-imagery?lat=28.6&lon=77.2&radius_m=5000").status_code,
            (400, 422),
        )
        self.assertIn(self.client.get("/api/scans?limit=0").status_code, (400, 422))
        self.assertIn(self.client.get("/api/scans?limit=201").status_code, (400, 422))

    def test_invalid_country_layer_and_domain(self) -> None:
        for bad_code in ("US;DROP", "123", "A" * 65, "bad%00code"):
            res = self.client.get(f"/api/country/{bad_code}")
            self.assertIn(res.status_code, (400, 422), f"code={bad_code}")

        for bad_layer in ("evil_layer", "hubs;ls", "__proto__"):
            res = self.client.get(f"/api/layers/{bad_layer}")
            self.assertIn(res.status_code, (400, 422), f"layer={bad_layer}")

        for bad_domain in ("bad host.com", "a" * 254 + ".com", "http://example.com/path", "foo\x00bar"):
            res = self.client.get("/api/recon", params={"target": bad_domain})
            self.assertIn(res.status_code, (400, 422), f"domain={bad_domain[:30]}")


class TestDefense07ProductionDocsDisabled(_EnvIsolatedTestCase):
    def test_production_env_disables_docs_redoc_and_openapi(self) -> None:
        os.environ["ENV"] = "production"
        prod_app = server.create_app()
        prod_client = TestClient(prod_app)
        for path in ("/docs", "/redoc", "/openapi.json"):
            res = prod_client.get(path)
            self.assertEqual(res.status_code, 404, f"{path} must be 404 in production")

    def test_dev_env_exposes_openapi_schema(self) -> None:
        os.environ["ENV"] = "development"
        dev_app = server.create_app()
        dev_client = TestClient(dev_app)
        self.assertEqual(dev_client.get("/openapi.json").status_code, 200)


class TestDefense08ConcurrencyAndTimeout(unittest.TestCase):
    def test_concurrency_guard_raises_503_when_saturated(self) -> None:
        async def _scenario() -> None:
            guard = sm.ConcurrencyGuard(max_concurrent=1, execution_timeout_s=5.0, queue_timeout_s=0.05)
            started = asyncio.Event()
            release = asyncio.Event()

            async def _slow_task() -> str:
                started.set()
                await release.wait()
                return "ok"

            t1 = asyncio.create_task(guard.run_bounded(_slow_task))
            await started.wait()
            try:
                with self.assertRaises(HTTPException) as ctx:
                    await guard.run_bounded(_slow_task)
                self.assertEqual(ctx.exception.status_code, 503)
                self.assertIn("Retry-After", ctx.exception.headers or {})
            finally:
                release.set()
                self.assertEqual(await t1, "ok")
            self.assertEqual(guard.active_count, 0)

        asyncio.run(_scenario())

    def test_concurrency_guard_raises_504_on_timeout(self) -> None:
        async def _scenario() -> None:
            guard = sm.ConcurrencyGuard(max_concurrent=2, execution_timeout_s=0.05, queue_timeout_s=0.5)

            async def _hang() -> None:
                await asyncio.sleep(5.0)

            with self.assertRaises(HTTPException) as ctx:
                await guard.run_bounded(_hang)
            self.assertEqual(ctx.exception.status_code, 504)
            self.assertEqual(guard.active_count, 0)

        asyncio.run(_scenario())


class TestDefense09ErrorSanitizationAndHeaders(_EnvIsolatedTestCase):
    def test_unhandled_exception_returns_generic_500_without_leaks(self) -> None:
        boom_msg = (
            "Traceback (most recent call last): "
            r'File "d:\Projects\Location Detector\secret.py", line 42, in boom '
            r"RuntimeError: failed in C:\Users\NIKHI\env\torch 2.13.0"
        )
        test_client = TestClient(server.app, raise_server_exceptions=False)
        with patch.object(server, "get_data_summary", side_effect=RuntimeError(boom_msg)):
            res = test_client.get("/api/data/summary")

        self.assertEqual(res.status_code, 500)
        body = res.json()
        self.assertEqual(body.get("detail"), "Internal server error")
        self.assertTrue(body.get("request_id"))
        raw_text = res.text.lower()
        for leak in ("traceback", "d:\\", "c:\\", ".py", "torch", "2.13.0", "secret"):
            self.assertNotIn(leak, raw_text)

        self.assertEqual(res.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(res.headers.get("x-frame-options"), "DENY")
        self.assertEqual(res.headers.get("referrer-policy"), "no-referrer")
        self.assertEqual(res.headers.get("x-request-id"), body["request_id"])

    def test_sanitize_error_detail_strips_paths_tracebacks_and_versions(self) -> None:
        samples = [
            "Traceback (most recent call last):\n  File 'app.py', line 1",
            r"OSError: cannot open d:\Projects\Location Detector\data.db",
            r"FileNotFoundError: C:\Windows\System32\missing.dll",
            "Module crash inside /usr/lib/python3.12/site-packages/foo.py",
            "Error in fastapi 0.115.0 handler at 0x7fff1234abcd",
        ]
        for sample in samples:
            out = sm.sanitize_error_detail(sample, fallback="safe fallback")
            self.assertEqual(out, "safe fallback", f"Should sanitize: {sample}")

        self.assertEqual(sm.sanitize_error_detail("region must be 'india' or 'world'"), "region must be 'india' or 'world'")

    def test_security_headers_present_on_normal_responses(self) -> None:
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(res.headers.get("x-frame-options"), "DENY")
        self.assertEqual(res.headers.get("referrer-policy"), "no-referrer")
        self.assertTrue(res.headers.get("x-request-id"))


class TestDefense10TrustedHostMiddleware(_EnvIsolatedTestCase):
    def test_spoofed_host_header_returns_400(self) -> None:
        res = self.client.get("/api/health", headers={"Host": "evil.example"})
        self.assertEqual(res.status_code, 400)
        # SecurityHeadersMiddleware sits outermost so even 400s get hardened headers
        self.assertEqual(res.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(res.headers.get("x-frame-options"), "DENY")
        self.assertEqual(res.headers.get("referrer-policy"), "no-referrer")
        self.assertTrue(res.headers.get("x-request-id"))

    def test_custom_allowed_hosts_enforced_and_wildcard_rejected(self) -> None:
        os.environ["ALLOWED_HOSTS"] = "*,api.geodetector.example"
        with self.assertLogs("geodetector.security", level="WARNING"):
            cfg = sm.load_security_config()
        self.assertEqual(cfg.allowed_hosts, ["api.geodetector.example"])
        custom_app = server.create_app(cfg)
        custom_client = TestClient(custom_app)
        self.assertEqual(custom_client.get("/api/health", headers={"Host": "testserver"}).status_code, 400)
        self.assertEqual(
            custom_client.get("/api/health", headers={"Host": "api.geodetector.example"}).status_code,
            200,
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
