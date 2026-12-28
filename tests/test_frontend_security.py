"""Comprehensive Section D frontend & HTTP security header verification suite (items 28-37).

Tests cover:
- Item 28: Content-Security-Policy header & meta tag directives
- Item 29: Zero dangerouslySetInnerHTML / innerHTML / outerHTML / document.write in frontend/src
- Item 30: DOMPurify installed & sanitizeText used across MapLibreGlobe, CctvWallModal, liveFeeds
- Item 31: safeHttpUrl guards http/https only & blocks javascript:/data:/file:
- Item 32: Security response headers (nosniff, X-Frame-Options DENY on /api/* & SAMEORIGIN on HTML, Referrer-Policy, Permissions-Policy)
- Item 33: External link/script audit on public/home/index.html (SRI on byte-stable CDN font, dynamic font noted)
- Item 34: Strict-Transport-Security emitted only when ENV=production
- Item 35: Safe localStorage helpers & validateApiBaseUrl (no secrets stored)
- Item 36: parseSafeGlobeParams allowlist/clamping wired into OsirisWorkspace
- Item 37: iframe sandbox + referrerPolicy & strict postMessage event.origin check
"""

from __future__ import annotations

import json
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


class TestItem28ContentSecurityPolicy(unittest.TestCase):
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

    def test_meta_csp_defined_in_security_ts_and_mounted_in_layout(self) -> None:
        sec_ts = _read(_SRC_DIR / "lib" / "security.ts")
        layout = _read(_SRC_DIR / "app" / "layout.tsx")
        self.assertIn("export const META_CONTENT_SECURITY_POLICY", sec_ts)
        self.assertIn("arcgisonline.com", sec_ts)
        self.assertIn("rainviewer.com", sec_ts)
        self.assertIn("raw.githubusercontent.com", sec_ts)
        self.assertIn("object-src 'none'", sec_ts)
        self.assertIn("base-uri 'self'", sec_ts)
        # frame-ancestors is ignored in <meta> CSP; must stay HTTP-only
        meta_block = sec_ts.split("META_CONTENT_SECURITY_POLICY", 1)[1].split(";", 1)[0]
        self.assertNotIn("frame-ancestors", meta_block)

        self.assertIn("META_CONTENT_SECURITY_POLICY", layout)
        self.assertIn('httpEquiv="Content-Security-Policy"', layout)
        self.assertIn('name="referrer"', layout)
        self.assertIn("no-referrer", layout)

    def test_nginx_reference_headers_file_exists_and_matches(self) -> None:
        conf = _read(_DEPLOY_HEADERS)
        for token in (
            "Content-Security-Policy",
            "frame-ancestors 'self'",
            "X-Content-Type-Options",
            "nosniff",
            "X-Frame-Options",
            "SAMEORIGIN",
            "Referrer-Policy",
            "no-referrer",
            "Permissions-Policy",
            "Strict-Transport-Security",
        ):
            self.assertIn(token, conf, f"frontend-security-headers.conf missing {token!r}")


class TestItem29ZeroDomXssSinks(unittest.TestCase):
    def test_no_dangerous_dom_sinks_in_frontend_src(self) -> None:
        offenders: list[str] = []
        for path in _SRC_DIR.rglob("*"):
            if path.suffix.lower() not in {".ts", ".tsx", ".js", ".jsx"}:
                continue
            text = _read(path)
            for match in _DOM_XSS_RE.finditer(text):
                offenders.append(f"{path.relative_to(_REPO_ROOT)}: {match.group(0)}")
        self.assertEqual(offenders, [], f"Found disallowed DOM XSS sinks: {offenders}")

    def test_maplibre_globe_uses_dom_creation_not_innerhtml(self) -> None:
        globe = _read(_SRC_DIR / "components" / "MapLibreGlobe.tsx")
        self.assertNotIn("innerHTML", globe)
        self.assertIn("document.createElement", globe)
        self.assertIn("textContent", globe)


class TestItem30DomPurifyAndSanitizeText(unittest.TestCase):
    def test_dompurify_dependency_installed(self) -> None:
        pkg = json.loads(_read(_FRONTEND_DIR / "package.json"))
        deps = pkg.get("dependencies", {})
        dev_deps = pkg.get("devDependencies", {})
        self.assertIn("dompurify", deps)
        self.assertTrue("@types/dompurify" in deps or "@types/dompurify" in dev_deps)

    def test_sanitize_text_used_across_components_and_feeds(self) -> None:
        sec_ts = _read(_SRC_DIR / "lib" / "security.ts")
        self.assertIn("DOMPurify.sanitize", sec_ts)
        self.assertIn("ALLOWED_TAGS: []", sec_ts)
        self.assertIn("ALLOWED_ATTR: []", sec_ts)

        for rel in (
            "components/MapLibreGlobe.tsx",
            "components/CctvWallModal.tsx",
            "lib/liveFeeds.ts",
        ):
            content = _read(_SRC_DIR / rel)
            self.assertIn("sanitizeText", content, f"{rel} should use sanitizeText")


class TestItem31SafeHttpUrl(unittest.TestCase):
    def test_safe_http_url_implemented_and_wired(self) -> None:
        sec_ts = _read(_SRC_DIR / "lib" / "security.ts")
        self.assertIn("export function safeHttpUrl", sec_ts)
        self.assertIn('"http:"', sec_ts)
        self.assertIn('"https:"', sec_ts)
        self.assertIn("parsed.username", sec_ts)

        for rel in (
            "components/OsirisWorkspace.tsx",
            "components/CctvWallModal.tsx",
            "components/MapLibreGlobe.tsx",
            "lib/liveFeeds.ts",
        ):
            content = _read(_SRC_DIR / rel)
            self.assertIn("safeHttpUrl", content, f"{rel} should use safeHttpUrl")

        cctv = _read(_SRC_DIR / "components" / "CctvWallModal.tsx")
        self.assertIn('rel="noopener noreferrer"', cctv)
        ws = _read(_SRC_DIR / "components" / "OsirisWorkspace.tsx")
        self.assertIn('rel="noopener noreferrer"', ws)


class TestItem32And34HttpSecurityHeadersAndHsts(unittest.TestCase):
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


class TestItem33ExternalLinksSriAudit(unittest.TestCase):
    def test_public_home_external_stylesheets_have_crossorigin_and_sri_where_stable(self) -> None:
        html = _read(_FRONTEND_DIR / "public" / "home" / "index.html")
        # Byte-stable cdnfonts stylesheet carries SHA-384 SRI integrity
        self.assertIn("https://fonts.cdnfonts.com/css/nasalization", html)
        self.assertIn('integrity="sha384-', html)
        self.assertIn('crossorigin="anonymous"', html)
        # Dynamic Google Fonts CSS documented as omitting static SRI
        self.assertIn("https://fonts.googleapis.com/css2", html)
        self.assertIn("dynamically tailored per User-Agent", html)


class TestItem35And36StorageApiBaseAndUrlParams(unittest.TestCase):
    def test_safe_storage_and_api_base_validation_wired(self) -> None:
        sec_ts = _read(_SRC_DIR / "lib" / "security.ts")
        self.assertIn("export function isForbiddenSecretKey", sec_ts)
        self.assertIn("export function safeReadStorageJson", sec_ts)
        self.assertIn("export function safeWriteStorageJson", sec_ts)
        self.assertIn("export function validateApiBaseUrl", sec_ts)

        live_feeds = _read(_SRC_DIR / "lib" / "liveFeeds.ts")
        self.assertIn("validateApiBaseUrl", live_feeds)

        ws = _read(_SRC_DIR / "components" / "OsirisWorkspace.tsx")
        self.assertIn("safeReadStorageJson", ws)
        self.assertIn("safeWriteStorageJson", ws)
        self.assertIn("sanitizeHistoryArray", ws)
        self.assertIn("validateApiBaseUrl", ws)

    def test_parse_safe_globe_params_wired_in_workspace(self) -> None:
        sec_ts = _read(_SRC_DIR / "lib" / "security.ts")
        self.assertIn("export function parseSafeGlobeParams", sec_ts)
        self.assertIn("__proto__", sec_ts)
        ws = _read(_SRC_DIR / "components" / "OsirisWorkspace.tsx")
        self.assertIn("parseSafeGlobeParams", ws)


class TestItem37IframeSandboxAndPostMessageOrigin(unittest.TestCase):
    def test_landing_gate_iframe_and_origin_validation(self) -> None:
        gate = _read(_SRC_DIR / "components" / "LandingGate.tsx")
        self.assertIn('sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-downloads"', gate)
        self.assertIn('referrerPolicy="no-referrer"', gate)
        self.assertIn("event.origin !== window.location.origin", gate)

    def test_home_html_iframe_sandbox_and_referrer(self) -> None:
        html = _read(_FRONTEND_DIR / "public" / "home" / "index.html")
        self.assertIn('<meta name="referrer" content="no-referrer" />', html)
        self.assertIn('sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-downloads"', html)
        self.assertIn('referrerpolicy="no-referrer"', html)


if __name__ == "__main__":
    unittest.main(verbosity=2)
