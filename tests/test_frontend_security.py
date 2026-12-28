"""Frontend & HTTP security header verification suite for the Vite + FastAPI app."""

from __future__ import annotations

import os
import re
import unittest
from pathlib import Path

os.environ["DISABLE_BG_WORKER"] = "1"

from fastapi.testclient import TestClient

import security_middleware as sm
import server


_REPO_ROOT = Path(__file__).resolve().parent.parent
_FRONTEND_DIR = _REPO_ROOT / "frontend"
_SRC_DIR = _FRONTEND_DIR / "src"
_DEPLOY_HEADERS = _REPO_ROOT / "deploy" / "frontend-security-headers.conf"

_DOM_XSS_RE = re.compile(r"\b(?:dangerouslySetInnerHTML|innerHTML|outerHTML|document\.write)\b")


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


class TestContentSecurityPolicyAndHeaders(unittest.TestCase):
    def test_http_csp_header_present_with_required_directives(self) -> None:
        client = TestClient(server.app)
        res = client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        csp = res.headers.get("content-security-policy", "")
        for token in (
            "frame-ancestors 'self'",
            "arcgisonline.com",
            "rainviewer.com",
            "raw.githubusercontent.com",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "worker-src 'self' blob:",
        ):
            self.assertIn(token, csp, f"HTTP CSP missing {token!r}")

    def test_vite_index_html_has_no_referrer_meta(self) -> None:
        html = _read(_FRONTEND_DIR / "index.html")
        self.assertIn('name="referrer"', html)
        self.assertIn("no-referrer", html)

    def test_nginx_reference_headers_file_exists_and_matches(self) -> None:
        conf = _read(_DEPLOY_HEADERS)
        self.assertIn("Content-Security-Policy", conf)
        self.assertIn("X-Content-Type-Options", conf)
        self.assertIn("X-Frame-Options", conf)
        self.assertIn("Referrer-Policy", conf)
        self.assertIn("Permissions-Policy", conf)


class TestZeroDomXssSinks(unittest.TestCase):
    def test_no_dangerous_dom_sinks_in_frontend_src(self) -> None:
        offenders = []
        for path in sorted(_SRC_DIR.rglob("*")):
            if path.suffix not in (".js", ".jsx", ".ts", ".tsx"):
                continue
            text = _read(path)
            match = _DOM_XSS_RE.search(text)
            if match:
                offenders.append(f"{path.relative_to(_REPO_ROOT)}: {match.group(0)}")
        self.assertEqual(offenders, [], f"Found disallowed DOM XSS sinks: {offenders}")

    def test_map_view_uses_dom_creation_not_innerhtml(self) -> None:
        globe = _read(_SRC_DIR / "components" / "MapView.jsx")
        self.assertNotIn("innerHTML", globe)
        self.assertIn("document.createElement", globe)
        self.assertIn("textContent", globe)


class TestHttpSecurityHeadersAndHsts(unittest.TestCase):
    def test_api_vs_html_headers_and_hsts_env_toggle(self) -> None:
        prev_env = os.environ.get("ENV")
        try:
            os.environ["ENV"] = "development"
            client = TestClient(server.app)

            api_res = client.get("/api/health")
            self.assertEqual(api_res.status_code, 200)
            self.assertEqual(api_res.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(api_res.headers.get("x-frame-options"), "DENY")
            self.assertEqual(api_res.headers.get("referrer-policy"), "no-referrer")
            self.assertEqual(api_res.headers.get("permissions-policy"), sm.PERMISSIONS_POLICY)
            self.assertIsNone(api_res.headers.get("strict-transport-security"))

            html_res = client.get("/")
            self.assertEqual(html_res.headers.get("x-frame-options"), "SAMEORIGIN")
            self.assertEqual(html_res.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(html_res.headers.get("referrer-policy"), "no-referrer")
            self.assertEqual(html_res.headers.get("permissions-policy"), sm.PERMISSIONS_POLICY)
            self.assertIsNone(html_res.headers.get("strict-transport-security"))

            os.environ["ENV"] = "production"
            prod_api = client.get("/api/health")
            self.assertEqual(prod_api.headers.get("strict-transport-security"), sm.HSTS_HEADER)
            self.assertEqual(prod_api.headers.get("x-frame-options"), "DENY")

            prod_html = client.get("/")
            self.assertEqual(prod_html.headers.get("strict-transport-security"), sm.HSTS_HEADER)
            self.assertEqual(prod_html.headers.get("x-frame-options"), "SAMEORIGIN")
        finally:
            if prev_env is None:
                os.environ.pop("ENV", None)
            else:
                os.environ["ENV"] = prev_env


if __name__ == "__main__":
    unittest.main(verbosity=2)
