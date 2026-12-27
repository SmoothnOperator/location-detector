"""Comprehensive Section F security verification suite (items 45-50).

Tests cover:
- Item 45: Multi-stage non-root Dockerfiles (no chmod 777, no build-essential in runtime, all modules copied, HEALTHCHECK) & hardened Compose spec
- Item 46: Exact == version pins in requirements-server.txt, package-lock.json, pages.yml npm ci, Dependabot YAML
- Item 47: .github/workflows/security-ci.yml (bandit, pip-audit, npm audit, trivy-action, permissions, triggers)
- Item 48: Structured JSON audit logger (redaction, truncation, rotating file) + HTTP 401/403/413/429 emission
- Item 49: Cloudflare Turnstile bot protection verifier (disabled/missing/invalid/valid/503 fail-closed/fail-open)
- Item 50: Branch protection script (LF, --dry-run default, no force push/delete) & WAF/signing docs
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["DISABLE_BG_WORKER"] = "1"

import httpx
import yaml
from fastapi import HTTPException
from fastapi.testclient import TestClient

import audit_logger as al
import server


_REPO_ROOT = Path(__file__).resolve().parent.parent

_ENV_KEYS = (
    "AUDIT_LOG_FILE",
    "TURNSTILE_SECRET_KEY",
    "TURNSTILE_FAIL_OPEN",
    "API_KEYS",
    "ADMIN_API_KEYS",
    "OUTBOUND_PROXY_URL",
)


class _IsolatedAuditEnvTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_env = {k: os.environ.get(k) for k in _ENV_KEYS}
        for k in _ENV_KEYS:
            os.environ.pop(k, None)
        server.rate_limiter.reset()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        server.rate_limiter.reset()
        # Reset file handler cleanly if a test set AUDIT_LOG_FILE
        os.environ.pop("AUDIT_LOG_FILE", None)
        if hasattr(al, "_sync_audit_file_handler"):
            al._sync_audit_file_handler()
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


class TestItem45DockerAndComposeHardening(unittest.TestCase):
    REQUIRED_MODULES = (
        "security_middleware.py",
        "image_security.py",
        "audit_logger.py",
        "server.py",
        "backend_data.py",
        "recon_utils.py",
        "assistant_utils.py",
        "vlm_utils.py",
        "ocr_utils.py",
        "predictor.py",
        "layers.py",
        "geo_utils.py",
    )

    def _assert_dockerfile_hardened(self, filename: str) -> None:
        text = (_REPO_ROOT / filename).read_text(encoding="utf-8")
        self.assertNotIn("chmod -R 777", text, f"{filename} must not use chmod -R 777")
        self.assertNotIn("chmod 777", text, f"{filename} must not use chmod 777")

        stages = re.split(r"(?m)^FROM\s+", text)
        self.assertGreaterEqual(len(stages) - 1, 2, f"{filename} must be multi-stage")
        runtime_stage = stages[-1]
        self.assertNotIn("build-essential", runtime_stage, f"{filename} runtime stage must not install build-essential")
        self.assertRegex(runtime_stage, r"(?m)^USER\s+(appuser|1000)\b")
        self.assertRegex(runtime_stage, r"(?m)^HEALTHCHECK\b")

        for mod in self.REQUIRED_MODULES:
            self.assertIn(mod, runtime_stage, f"{filename} must copy {mod}")
            self.assertTrue((_REPO_ROOT / mod).is_file(), f"{mod} must exist on disk")
        self.assertIn("config/", runtime_stage)
        self.assertTrue((_REPO_ROOT / "config").is_dir())

    def test_dockerfiles_multi_stage_non_root_and_complete(self) -> None:
        self._assert_dockerfile_hardened("Dockerfile")
        self._assert_dockerfile_hardened("Dockerfile.hf")

    def test_hardened_compose_spec(self) -> None:
        raw = (_REPO_ROOT / "deploy" / "docker-compose.hardened.yml").read_text(encoding="utf-8")
        data = yaml.safe_load(raw)
        services = data["services"]
        self.assertTrue(services)
        svc = next(iter(services.values()))
        self.assertTrue(svc.get("read_only"))
        self.assertIn("ALL", svc.get("cap_drop", []))
        self.assertIn("no-new-privileges:true", svc.get("security_opt", []))
        self.assertTrue(svc.get("tmpfs"))
        self.assertEqual(str(svc.get("user")), "1000:1000")
        self.assertEqual(svc.get("environment", {}).get("ENV"), "production")


class TestItem46DependencyPinningAndDependabot(unittest.TestCase):
    def test_requirements_server_pinned_exact_versions(self) -> None:
        lines = (_REPO_ROOT / "requirements-server.txt").read_text(encoding="utf-8").splitlines()
        pkg_lines = [
            ln.strip()
            for ln in lines
            if ln.strip() and not ln.strip().startswith("#") and not ln.strip().startswith("-")
        ]
        self.assertGreaterEqual(len(pkg_lines), 10)
        for ln in pkg_lines:
            self.assertIn("==", ln, f"Package must be pinned with ==: {ln!r}")

    def test_frontend_lockfile_pages_npm_ci_and_dependabot(self) -> None:
        self.assertTrue((_REPO_ROOT / "frontend" / "package-lock.json").is_file())
        pages = (_REPO_ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8")
        self.assertIn("npm ci", pages)

        dep = yaml.safe_load((_REPO_ROOT / ".github" / "dependabot.yml").read_text(encoding="utf-8"))
        ecosystems = {u["package-ecosystem"] for u in dep["updates"]}
        self.assertTrue({"pip", "npm", "github-actions"}.issubset(ecosystems))


class TestItem47SecurityCiWorkflow(unittest.TestCase):
    def test_security_ci_has_sast_audits_trivy_and_least_privilege(self) -> None:
        wf_text = (_REPO_ROOT / ".github" / "workflows" / "security-ci.yml").read_text(encoding="utf-8")
        wf = yaml.safe_load(wf_text)
        triggers = wf.get("on", wf.get(True, {}))
        self.assertIn("pull_request", triggers)
        self.assertEqual(wf.get("permissions", {}).get("contents"), "read")
        for token in ("bandit", "pip-audit", "npm audit", "trivy-action"):
            self.assertIn(token, wf_text, f"security-ci.yml missing {token!r}")


class TestItem48StructuredAuditLogging(_IsolatedAuditEnvTestCase):
    def test_log_security_event_redacts_truncates_and_writes_jsonl_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            log_path = Path(tmp) / "audit.jsonl"
            os.environ["AUDIT_LOG_FILE"] = str(log_path)

            event = al.log_security_event(
                "auth_failure",
                request_id="req-123",
                client_ip="203.0.113.5",
                endpoint="/api/scans",
                method="GET",
                status_code=401,
                outcome="blocked",
                reason="bad key",
                details={
                    "authorization": "Bearer supersecret",
                    "api_key": "k-123",
                    "token": "tok-456",
                    "secret": "shh",
                    "password": "pw",
                    "jwt": "eyJ...",
                    "nested": {"x-api-key": "nested-secret", "note": "A" * 500},
                },
            )
            for field in ("ts", "event", "outcome", "request_id", "client_ip"):
                self.assertIn(field, event)
            self.assertEqual(event["details"]["authorization"], "[REDACTED]")
            self.assertEqual(event["details"]["api_key"], "[REDACTED]")
            self.assertEqual(event["details"]["token"], "[REDACTED]")
            self.assertEqual(event["details"]["secret"], "[REDACTED]")
            self.assertEqual(event["details"]["password"], "[REDACTED]")
            self.assertEqual(event["details"]["jwt"], "[REDACTED]")
            self.assertEqual(event["details"]["nested"]["x-api-key"], "[REDACTED]")
            self.assertLessEqual(len(event["details"]["nested"]["note"]), 303)

            self.assertTrue(log_path.is_file())
            raw_line = log_path.read_text(encoding="utf-8").strip().splitlines()[-1]
            parsed = json.loads(raw_line)
            self.assertEqual(parsed["event"], "auth_failure")
            self.assertNotIn("supersecret", raw_line)
            self.assertNotIn("nested-secret", raw_line)

            # Detach file handler before TemporaryDirectory cleanup on Windows
            os.environ.pop("AUDIT_LOG_FILE", None)
            al._sync_audit_file_handler()

    def test_health_exposes_bot_protection_and_http_errors_emit_audit_events(self) -> None:
        os.environ["TURNSTILE_SECRET_KEY"] = "ts-super-secret-value"
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        bp = health.json().get("bot_protection")
        self.assertIsInstance(bp, dict)
        self.assertTrue(bp["turnstile_enabled"])
        self.assertNotIn("ts-super-secret-value", health.text)

        os.environ.pop("TURNSTILE_SECRET_KEY", None)
        os.environ["API_KEYS"] = "viewer-k"
        os.environ["ADMIN_API_KEYS"] = "admin-k"

        emitted: list[str] = []
        orig_log = al.log_security_event

        def _capture(event_type, *args, **kwargs):
            emitted.append(event_type)
            return orig_log(event_type, *args, **kwargs)

        with patch.object(server, "log_security_event", side_effect=_capture):
            self.assertEqual(self.client.get("/api/scans").status_code, 401)
            self.assertEqual(
                self.client.delete("/api/scans", headers={"X-API-Key": "viewer-k"}).status_code,
                403,
            )
            with patch.object(server, "sanitize_recon_target", return_value={"host": "example.com"}), \
                 patch.object(server, "run_recon", return_value={"target": "example.com"}):
                for _ in range(11):
                    self.client.get("/api/recon?target=example.com", headers={"X-API-Key": "viewer-k"})
        self.assertIn("auth_failure", emitted)
        self.assertIn("access_denied", emitted)
        self.assertIn("rate_limit_hit", emitted)

        # Also check 413 payload_too_large via direct HTTPException on /api/evaluate
        self.assertEqual(
            self.client.post(
                "/api/evaluate",
                headers={"X-API-Key": "admin-k"},
                files={"file": ("big.csv", b"x" * (2 * 1024 * 1024 + 100), "text/csv")},
            ).status_code,
            413,
        )


class TestItem49TurnstileBotProtection(_IsolatedAuditEnvTestCase):
    def test_turnstile_disabled_when_secret_unset(self) -> None:
        self.assertTrue(asyncio.run(al.verify_turnstile_token(None)))

    def test_turnstile_missing_invalid_valid_and_network_errors(self) -> None:
        secret = "turnstile-test-secret"
        os.environ["TURNSTILE_SECRET_KEY"] = secret

        # Missing token -> 403
        with self.assertRaises(HTTPException) as ctx_miss:
            asyncio.run(al.verify_turnstile_token(""))
        self.assertEqual(ctx_miss.exception.status_code, 403)

        # Invalid token -> 403
        bad_transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"success": False}))
        with self.assertRaises(HTTPException) as ctx_bad:
            asyncio.run(al.verify_turnstile_token("bad-tok", transport=bad_transport))
        self.assertEqual(ctx_bad.exception.status_code, 403)

        # Valid token -> True
        ok_transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"success": True}))
        self.assertTrue(
            asyncio.run(al.verify_turnstile_token("good-tok", "203.0.113.1", transport=ok_transport))
        )

        # Unreachable -> 503 fail-closed
        err_transport = httpx.MockTransport(lambda req: (_ for _ in ()).throw(httpx.ConnectError("down")))
        with self.assertRaises(HTTPException) as ctx_err:
            asyncio.run(al.verify_turnstile_token("tok", transport=err_transport))
        self.assertEqual(ctx_err.exception.status_code, 503)

        # Unreachable with TURNSTILE_FAIL_OPEN=1 -> True
        os.environ["TURNSTILE_FAIL_OPEN"] = "1"
        self.assertTrue(asyncio.run(al.verify_turnstile_token("tok", transport=err_transport)))


class TestItem50BranchProtectionAndDocs(unittest.TestCase):
    def test_branch_protection_script_lf_dry_run_and_rules(self) -> None:
        raw = (_REPO_ROOT / "scripts" / "apply_branch_protection.sh").read_bytes()
        self.assertNotIn(b"\r", raw, "apply_branch_protection.sh must use LF line endings")
        text = raw.decode("utf-8")
        for token in (
            "set -euo pipefail",
            "--dry-run",
            '"allow_force_pushes": false',
            '"allow_deletions": false',
        ):
            self.assertIn(token, text, f"apply_branch_protection.sh missing {token!r}")

    def test_branch_protection_and_waf_doc_covers_key_topics(self) -> None:
        doc = (_REPO_ROOT / "deploy" / "BRANCH_PROTECTION_AND_BOT_WAF.md").read_text(encoding="utf-8").lower()
        for token in ("turnstile", "waf", "branch protection", "signed commit"):
            self.assertIn(token, doc, f"BRANCH_PROTECTION_AND_BOT_WAF.md missing {token!r}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
