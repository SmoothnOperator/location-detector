"""Comprehensive SSRF, redirect, egress, streaming-cap, and magic-byte verification suite.

Covers Section B security items 11-17:
- Item 11: Private/loopback/link-local/metadata/CGNAT/IPv6-mapped IPv4 blocking
- Item 12: Per-hop redirect re-validation, DNS rebinding, and redirect loop cap
- Item 13: Disallowed URL schemes (file/ftp/gopher/data/javascript) & embedded credentials
- Item 14: Recon internal suffix blocklist + RECON_BLOCKED_DOMAINS / RECON_ALLOWED_DOMAINS
- Item 15: Container egress firewall configs under deploy/
- Item 16: Immediate streaming abort at max_bytes (no Content-Length) & upfront Content-Length 413
- Item 17: Content-Type + magic-byte validation for JPEG/PNG/WEBP (reject HTML/SVG/EXE/mismatches)
"""

from __future__ import annotations

import asyncio
import io
import os
import socket
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["DISABLE_BG_WORKER"] = "1"

import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

import recon_utils
import security_middleware as sm
import server


_REPO_ROOT = Path(__file__).resolve().parent.parent
_DEPLOY_DIR = _REPO_ROOT / "deploy"

_ENV_KEYS = (
    "RECON_ALLOWED_DOMAINS",
    "RECON_BLOCKED_DOMAINS",
    "OUTBOUND_PROXY_URL",
)


def _make_image_bytes(fmt: str) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), color=(40, 120, 200)).save(buf, format=fmt)
    return buf.getvalue()


_JPEG_BYTES = _make_image_bytes("JPEG")
_PNG_BYTES = _make_image_bytes("PNG")
_WEBP_BYTES = _make_image_bytes("WEBP")


def _fake_addrinfo(ip_str: str):
    family = socket.AF_INET6 if ":" in ip_str else socket.AF_INET
    if family == socket.AF_INET6:
        return [(family, socket.SOCK_STREAM, 0, "", (ip_str, 80, 0, 0))]
    return [(family, socket.SOCK_STREAM, 0, "", (ip_str, 80))]


class _ReconEnvTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_env = {k: os.environ.get(k) for k in _ENV_KEYS}
        for k in _ENV_KEYS:
            os.environ.pop(k, None)
        server.rate_limiter.reset()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        server.rate_limiter.reset()
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


class TestItem11ForbiddenIpAndMappedIpv6(_ReconEnvTestCase):
    FORBIDDEN_IPS = (
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "127.0.0.1",
        "::1",
        "169.254.1.1",
        "fe80::1",
        "169.254.169.254",
        "169.254.170.2",
        "fd00:ec2::254",
        "100.64.0.1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
        "::ffff:10.0.0.1",
    )

    def test_is_forbidden_ip_blocks_all_ranges_and_mapped_ipv6(self) -> None:
        for ip in self.FORBIDDEN_IPS:
            self.assertTrue(sm.is_forbidden_ip(ip), f"security_middleware should block {ip}")
            self.assertTrue(recon_utils.is_forbidden_ip(ip), f"recon_utils should block {ip}")

        for public_ip in ("93.184.216.34", "8.8.8.8", "1.1.1.1"):
            self.assertFalse(sm.is_forbidden_ip(public_ip), f"Should allow public IP {public_ip}")

    def test_validate_public_url_and_recon_block_all_forbidden_targets(self) -> None:
        for ip in self.FORBIDDEN_IPS:
            host = f"[{ip}]" if ":" in ip else ip
            url = f"http://{host}/secret.jpg"
            with self.assertRaises(ValueError, msg=f"validate_public_url should block {url}"):
                sm.validate_public_url(url)
            with self.assertRaises(ValueError, msg=f"sanitize_recon_target should block {ip}"):
                recon_utils.sanitize_recon_target(ip)

        with self.assertRaises(ValueError):
            sm.validate_public_url("http://metadata.google.internal/computeMetadata/v1/")
        with self.assertRaises(ValueError):
            recon_utils.sanitize_recon_target("metadata.google.internal")

    def test_run_recon_revalidates_dns_before_geo_lookup(self) -> None:
        with patch.object(
            recon_utils,
            "sanitize_recon_target",
            return_value={"host": "rebind.example", "target_type": "domain", "resolved_ip": None},
        ), patch.object(
            recon_utils,
            "lookup_dns_records",
            return_value={"A": ["127.0.0.1"], "AAAA": [], "MX": [], "TXT": [], "NS": []},
        ), patch.object(recon_utils, "lookup_ip_geo") as mock_geo:
            with self.assertRaises(ValueError):
                recon_utils.run_recon("rebind.example")
        mock_geo.assert_not_called()

        with patch.object(
            recon_utils,
            "sanitize_recon_target",
            return_value={"host": "rebind6.example", "target_type": "domain", "resolved_ip": None},
        ), patch.object(
            recon_utils,
            "lookup_dns_records",
            return_value={"A": [], "AAAA": ["::ffff:169.254.169.254"], "MX": [], "TXT": [], "NS": []},
        ), patch.object(recon_utils, "lookup_ip_geo") as mock_geo6:
            with self.assertRaises(ValueError):
                recon_utils.run_recon("rebind6.example")
        mock_geo6.assert_not_called()


class TestItem12RedirectRevalidationAndDnsRebinding(unittest.TestCase):
    def test_redirect_to_metadata_ip_blocked(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(302, headers={"Location": "http://169.254.169.254/latest/meta-data/"})

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://public.example/start.jpg", transport=transport
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)

    def test_redirect_to_file_scheme_blocked(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(302, headers={"Location": "file:///etc/passwd"})

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://public.example/start.jpg", transport=transport
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)

    def test_dns_rebinding_on_second_hop_blocked(self) -> None:
        calls = {"count": 0}

        def dns_flip(host, port, type=0):
            calls["count"] += 1
            if calls["count"] == 1:
                return _fake_addrinfo("93.184.216.34")
            return _fake_addrinfo("127.0.0.1")

        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/hop1":
                return httpx.Response(302, headers={"Location": "/hop2"})
            return httpx.Response(200, headers={"Content-Type": "image/jpeg"}, content=_JPEG_BYTES)

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", side_effect=dns_flip):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://rebind.example/hop1", transport=transport
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(calls["count"], 2)

    def test_redirect_loop_exceeding_max_redirects_blocked(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(302, headers={"Location": "https://loop.example/next"})

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://loop.example/start",
                        max_redirects=2,
                        transport=transport,
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn("redirect", ctx.exception.detail.lower())

    def test_valid_relative_redirect_succeeds(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/old.jpg":
                return httpx.Response(301, headers={"Location": "/new.jpg"})
            return httpx.Response(200, headers={"Content-Type": "image/jpeg"}, content=_JPEG_BYTES)

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            data, fmt, final_url = asyncio.run(
                sm.fetch_image_bytes_safe(
                    "https://public.example/old.jpg", transport=transport
                )
            )
        self.assertEqual(data, _JPEG_BYTES)
        self.assertEqual(fmt, "jpeg")
        self.assertEqual(final_url, "https://public.example/new.jpg")


class TestItem13SchemesAndCredentials(unittest.TestCase):
    BAD_URLS = (
        "file:///etc/passwd",
        "ftp://example.com/photo.jpg",
        "gopher://example.com:70/_1",
        "data:image/jpeg;base64,/9j/4AAQ",
        "javascript:alert(1)",
        "http://user:pass@example.com/photo.jpg",
        "https://admin@example.com/photo.jpg",
    )

    def test_disallowed_schemes_and_credentials_rejected_everywhere(self) -> None:
        for bad in self.BAD_URLS:
            with self.assertRaises(ValueError, msg=f"validate_public_url should reject {bad}"):
                sm.validate_public_url(bad)
            with self.assertRaises(HTTPException, msg=f"fetch_image_bytes_safe should reject {bad}") as ctx:
                asyncio.run(sm.fetch_image_bytes_safe(bad))
            self.assertEqual(ctx.exception.status_code, 400)
            with self.assertRaises(ValueError, msg=f"sanitize_recon_target should reject {bad}"):
                recon_utils.sanitize_recon_target(bad)


class TestItem14ReconDomainPolicy(_ReconEnvTestCase):
    def test_internal_suffixes_and_metadata_hosts_blocked(self) -> None:
        blocked = (
            "printer.local",
            "api.internal",
            "app.localhost",
            "intranet.corp",
            "nas.lan",
            "router.home.arpa",
            "redis.default.svc",
            "db.prod.cluster.local",
            "metadata.google.internal",
        )
        for host in blocked:
            with self.assertRaises(ValueError, msg=f"sanitize_recon_target should block {host}"):
                recon_utils.sanitize_recon_target(host)
            res = self.client.get("/api/recon", params={"target": host})
            self.assertEqual(res.status_code, 400, f"/api/recon should return 400 for {host}")

    def test_recon_blocked_and_allowed_domains_env_vars(self) -> None:
        os.environ["RECON_BLOCKED_DOMAINS"] = "evil.example,secret.org"
        with patch.object(recon_utils.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            with self.assertRaises(ValueError):
                recon_utils.sanitize_recon_target("evil.example")
            with self.assertRaises(ValueError):
                recon_utils.sanitize_recon_target("sub.evil.example")
            self.assertEqual(self.client.get("/api/recon?target=sub.evil.example").status_code, 400)

            os.environ["RECON_ALLOWED_DOMAINS"] = "allowed.example"
            with self.assertRaises(ValueError):
                recon_utils.sanitize_recon_target("other.example")
            self.assertEqual(self.client.get("/api/recon?target=other.example").status_code, 400)

            meta = recon_utils.sanitize_recon_target("sub.allowed.example")
            self.assertEqual(meta["host"], "sub.allowed.example")
            self.assertEqual(meta["resolved_ip"], "93.184.216.34")


class TestItem15DeployEgressConfigs(unittest.TestCase):
    def test_deploy_files_exist_and_contain_required_controls(self) -> None:
        compose = (_DEPLOY_DIR / "docker-compose.egress.yml").read_text(encoding="utf-8")
        squid = (_DEPLOY_DIR / "squid-egress.conf").read_text(encoding="utf-8")
        iptables = (_DEPLOY_DIR / "egress-iptables.sh").read_text(encoding="utf-8")
        docs = (_DEPLOY_DIR / "EGRESS_SECURITY.md").read_text(encoding="utf-8")

        # docker-compose.egress.yml
        self.assertIn("internal: true", compose)
        self.assertIn("OUTBOUND_PROXY_URL", compose)
        self.assertIn("egress-proxy:3128", compose)
        self.assertIn("app_internal", compose)

        # squid-egress.conf
        for token in (
            "10.0.0.0/8",
            "172.16.0.0/12",
            "192.168.0.0/16",
            "169.254.169.254",
            "127.0.0.0/8",
            "port 80",
            "port 443",
            "deny all",
        ):
            self.assertIn(token, squid, f"squid-egress.conf missing {token!r}")

        # egress-iptables.sh
        for token in (
            "set -euo pipefail",
            "169.254.169.254",
            "169.254.170.2",
            "fd00:ec2::254",
            "10.0.0.0/8",
            "172.16.0.0/12",
            "192.168.0.0/16",
            "--dport 80",
            "--dport 443",
            "--dry-run",
        ):
            self.assertIn(token, iptables, f"egress-iptables.sh missing {token!r}")

        # EGRESS_SECURITY.md
        self.assertIn("OUTBOUND_PROXY_URL", docs)
        self.assertIn("RECON_ALLOWED_DOMAINS", docs)
        self.assertIn("RECON_BLOCKED_DOMAINS", docs)


class TestItem16StreamingByteCaps(unittest.TestCase):
    def test_streaming_abort_without_content_length_raises_413_immediately(self) -> None:
        chunks_read = {"count": 0}

        class _CountingStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                # First chunk starts with valid JPEG header, total exceeds max_bytes=100
                for _ in range(10):
                    chunks_read["count"] += 1
                    yield b"\xff\xd8\xff" + (b"A" * 57)  # 60 bytes per chunk

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                headers={"Content-Type": "image/jpeg"},  # intentionally omit Content-Length
                stream=_CountingStream(),
            )

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://public.example/huge.jpg",
                        max_bytes=100,
                        transport=transport,
                    )
                )
        self.assertEqual(ctx.exception.status_code, 413)
        # Aborted on chunk 2 (120 > 100) without reading chunks 3..10
        self.assertEqual(chunks_read["count"], 2)

    def test_upfront_content_length_over_cap_raises_413(self) -> None:
        class _NeverReadStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                raise AssertionError("Body must not be read when Content-Length exceeds max_bytes")
                yield b""  # pragma: no cover

        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                headers={"Content-Type": "image/jpeg", "Content-Length": "999999"},
                stream=_NeverReadStream(),
            )

        transport = httpx.MockTransport(handler)
        with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://public.example/huge.jpg",
                        max_bytes=1024,
                        transport=transport,
                    )
                )
        self.assertEqual(ctx.exception.status_code, 413)


class TestItem17ContentTypeAndMagicBytes(_ReconEnvTestCase):
    def test_valid_jpeg_png_webp_pass_validation_and_fetch(self) -> None:
        cases = (
            ("image/jpeg", _JPEG_BYTES, "jpeg"),
            ("image/png", _PNG_BYTES, "png"),
            ("image/webp", _WEBP_BYTES, "webp"),
        )
        for mime, data, expected in cases:
            self.assertEqual(sm.validate_image_bytes(data, mime), expected)

            def handler(request: httpx.Request, _m=mime, _d=data) -> httpx.Response:
                return httpx.Response(200, headers={"Content-Type": _m}, content=_d)

            with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
                got_data, got_fmt, _ = asyncio.run(
                    sm.fetch_image_bytes_safe(
                        "https://public.example/img",
                        transport=httpx.MockTransport(handler),
                    )
                )
            self.assertEqual(got_data, data)
            self.assertEqual(got_fmt, expected)

    def test_disallowed_mime_and_magic_mismatches_rejected_with_400(self) -> None:
        bad_cases = (
            ("text/html", _JPEG_BYTES),
            ("image/svg+xml", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
            ("image/jpeg", b"<html><body>not an image</body></html>"),
            ("image/png", b"MZ\x90\x00\x03\x00\x00\x00"),
            ("image/jpeg", _PNG_BYTES),  # MIME/magic mismatch
        )
        for mime, data in bad_cases:
            with self.assertRaises(ValueError, msg=f"validate_image_bytes should reject {mime}"):
                sm.validate_image_bytes(data, mime)

            def handler(request: httpx.Request, _m=mime, _d=data) -> httpx.Response:
                return httpx.Response(200, headers={"Content-Type": _m}, content=_d)

            with patch.object(sm.socket, "getaddrinfo", return_value=_fake_addrinfo("93.184.216.34")):
                with self.assertRaises(HTTPException) as ctx:
                    asyncio.run(
                        sm.fetch_image_bytes_safe(
                            "https://public.example/bad",
                            transport=httpx.MockTransport(handler),
                        )
                    )
            self.assertEqual(ctx.exception.status_code, 400, f"fetch should return 400 for {mime}")

            # Also verify multipart upload on /api/predict rejects with 400
            res = self.client.post(
                "/api/predict",
                files={"file": ("bad.bin", data, mime)},
            )
            self.assertEqual(res.status_code, 400, f"/api/predict should return 400 for {mime}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
