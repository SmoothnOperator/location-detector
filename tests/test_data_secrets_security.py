"""Comprehensive Section E security verification suite (items 38-44).

Tests cover:
- Item 38: 100% static parameterized SQL (AST audit of backend_data.py + query_scans SQLi test)
- Item 39: DB encryption status (no key leak), DB_ENCRYPTION_REQUIRED=1 fail-closed, Fernet round-trip
- Item 40: Automatic retention purge (preserving fresh & curated CCTV) + /api/admin/purge RBAC
- Item 41: No tracked .env in git, .gitignore excludes .env, .env.example has zero real key prefixes
- Item 42: .github/workflows/secret-scan.yml & .gitleaks.toml valid with required hardening
- Item 43: validate_secrets_posture() catches weak/short/placeholder keys without echoing values
- Item 44: EnvironmentProfile & resolve_db_path() isolate development/staging/production DBs
"""

from __future__ import annotations

import ast
import json
import os
import sqlite3
import subprocess
import tempfile
import tomllib
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

os.environ["DISABLE_BG_WORKER"] = "1"

import yaml
from fastapi.testclient import TestClient

import backend_data as bd
import server
from config.environments import get_environment_profile, validate_secrets_posture


_REPO_ROOT = Path(__file__).resolve().parent.parent

_ENV_KEYS = (
    "ENV",
    "DB_PATH",
    "DB_ENCRYPTION_KEY",
    "DB_ENCRYPTION_REQUIRED",
    "API_KEYS",
    "ADMIN_API_KEYS",
    "JWT_SECRET",
    "AUTH_REQUIRED",
    "SCANS_RETENTION_DAYS",
    "SNAPSHOTS_RETENTION_HOURS",
    "CCTV_RETENTION_DAYS",
)


class _IsolatedDbEnvTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._saved_env = {k: os.environ.get(k) for k in _ENV_KEYS}
        for k in _ENV_KEYS:
            os.environ.pop(k, None)
        self._orig_db_path = bd.DB_PATH
        server.rate_limiter.reset()
        self.client = TestClient(server.app)

    def tearDown(self) -> None:
        bd.DB_PATH = self._orig_db_path
        server.rate_limiter.reset()
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v


class TestItem38ParameterizedSql(_IsolatedDbEnvTestCase):
    def test_ast_audit_zero_interpolated_sql_in_backend_data(self) -> None:
        source = (_REPO_ROOT / "backend_data.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        bad_calls: list[str] = []
        execute_count = 0

        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            if not isinstance(node.func, ast.Attribute):
                continue
            if node.func.attr not in ("execute", "executemany"):
                continue
            execute_count += 1
            if not node.args:
                continue
            sql_arg = node.args[0]
            if isinstance(sql_arg, ast.JoinedStr):
                bad_calls.append(f"line {node.lineno}: f-string SQL")
            elif isinstance(sql_arg, ast.BinOp) and isinstance(sql_arg.op, (ast.Mod, ast.Add)):
                bad_calls.append(f"line {node.lineno}: interpolated/concatenated SQL")
            elif isinstance(sql_arg, ast.Call) and isinstance(sql_arg.func, ast.Attribute) and sql_arg.func.attr == "format":
                bad_calls.append(f"line {node.lineno}: .format() SQL")

        self.assertGreater(execute_count, 20)
        self.assertEqual(bad_calls, [], f"Unsafe SQL interpolation found: {bad_calls}")

    def test_query_scans_all_four_combos_and_sqli_payload(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            os.environ["DB_PATH"] = str(Path(tmp) / "test.db")
            bd.init_db()
            bd.record_scan(
                source_name="a.jpg",
                region="world",
                device="cpu",
                place_name="New Delhi, India",
                predictions=[{"rank": 1, "lat": 28.61, "lon": 77.21, "probability": 0.9}],
                error_km=5.0,
                accuracy_tier="City",
                exif_info=None,
            )
            bd.record_scan(
                source_name="b.jpg",
                region="world",
                device="cpu",
                place_name="Tokyo, Japan",
                predictions=[{"rank": 1, "lat": 35.68, "lon": 139.65, "probability": 0.8}],
                error_km=120.0,
                accuracy_tier="Region",
                exif_info=None,
            )

            self.assertEqual(len(bd.query_scans()), 2)
            self.assertEqual(len(bd.query_scans(country="India")), 1)
            self.assertEqual(len(bd.query_scans(max_error_km=10.0)), 1)
            self.assertEqual(len(bd.query_scans(country="India", max_error_km=10.0)), 1)
            self.assertEqual(len(bd.query_scans(country="Japan", max_error_km=10.0)), 0)
            # Classic SQLi payload must match 0 rows safely
            self.assertEqual(len(bd.query_scans(country="' OR 1=1 --")), 0)


class TestItem39DbEncryption(_IsolatedDbEnvTestCase):
    def test_get_db_encryption_status_never_leaks_key(self) -> None:
        secret = "super-secret-db-enc-key-987654321"
        os.environ["DB_ENCRYPTION_KEY"] = secret
        status = bd.get_db_encryption_status()
        self.assertIn("enabled", status)
        self.assertIn("mode", status)
        self.assertIn("required", status)
        self.assertIn("db_file", status)
        self.assertNotIn(secret, json.dumps(status))

    def test_encryption_required_fails_closed_without_libs(self) -> None:
        os.environ["DB_ENCRYPTION_KEY"] = "a-valid-length-secret-key"
        os.environ["DB_ENCRYPTION_REQUIRED"] = "1"
        with patch.object(bd, "_import_sqlcipher", return_value=None), \
             patch.object(bd, "_import_fernet", return_value=None):
            with self.assertRaises(RuntimeError):
                bd.encrypt_payload('{"secret": true}')

    def test_fernet_encrypt_decrypt_roundtrip_and_legacy_plaintext(self) -> None:
        class _FakeFernet:
            def __init__(self, key: bytes) -> None:
                self.key = key

            def encrypt(self, data: bytes) -> bytes:
                # Deterministic test stub (real module uses cryptography.fernet.Fernet)
                return b"TOKEN:" + data[::-1]

            def decrypt(self, token: bytes) -> bytes:
                if not token.startswith(b"TOKEN:"):
                    raise ValueError("bad token")
                return token[6:][::-1]

        os.environ["DB_ENCRYPTION_KEY"] = "my-encryption-key-2026"
        with patch.object(bd, "_import_fernet", return_value=_FakeFernet):
            ct = bd.encrypt_payload('{"lat": 28.6}')
            self.assertTrue(ct.startswith("enc:v1:"))
            self.assertNotIn("28.6", ct)
            self.assertEqual(bd.decrypt_payload(ct), '{"lat": 28.6}')
            # Legacy plaintext rows still decrypt cleanly as-is
            self.assertEqual(bd.decrypt_payload('{"legacy": true}'), '{"legacy": true}')


class TestItem40RetentionPurgeAndAdminRoute(_IsolatedDbEnvTestCase):
    def test_purge_expired_records_preserves_fresh_and_curated_cctv(self) -> None:
        curated_id = bd.PUBLIC_CCTV_FEEDS[0]["id"]
        old_ts = (datetime.now(timezone.utc) - timedelta(days=60)).isoformat()
        fresh_ts = datetime.now(timezone.utc).isoformat()

        with tempfile.TemporaryDirectory() as tmp:
            db_file = Path(tmp) / "retention.db"
            os.environ["DB_PATH"] = str(db_file)
            bd.init_db()

            with closing(sqlite3.connect(str(db_file))) as conn, conn:
                conn.execute(
                    "INSERT INTO scans (created_at, source_name, region, device, top_lat, top_lon, top_prob, predictions_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (old_ts, "old.jpg", "world", "cpu", 0.0, 0.0, 0.5, "[]"),
                )
                conn.execute(
                    "INSERT INTO scans (created_at, source_name, region, device, top_lat, top_lon, top_prob, predictions_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (fresh_ts, "fresh.jpg", "world", "cpu", 0.0, 0.0, 0.5, "[]"),
                )
                conn.execute(
                    "INSERT INTO layer_snapshots (layer_name, fetched_at, item_count, payload_json) VALUES (?, ?, ?, ?)",
                    ("old_layer", old_ts, 0, "[]"),
                )
                conn.execute(
                    "INSERT INTO layer_snapshots (layer_name, fetched_at, item_count, payload_json) VALUES (?, ?, ?, ?)",
                    ("fresh_layer", fresh_ts, 0, "[]"),
                )
                conn.execute(
                    "INSERT OR REPLACE INTO cctv_cameras (id, name, lat, lon, stream_url, preview_url, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (curated_id, "Curated Cam", 0.0, 0.0, "https://example.com/c", "", "curated", old_ts),
                )
                conn.execute(
                    "INSERT OR REPLACE INTO cctv_cameras (id, name, lat, lon, stream_url, preview_url, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    ("temp-stale-cam", "Stale Cam", 1.0, 1.0, "https://example.com/s", "", "temp", old_ts),
                )
                conn.execute(
                    "INSERT OR REPLACE INTO cctv_cameras (id, name, lat, lon, stream_url, preview_url, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    ("temp-fresh-cam", "Fresh Cam", 2.0, 2.0, "https://example.com/f", "", "temp", fresh_ts),
                )

            counts = bd.purge_expired_records(
                scans_ttl_days=30, snapshots_ttl_hours=24, cctv_ttl_days=14
            )
            self.assertEqual(counts["scans_deleted"], 1)
            self.assertEqual(counts["snapshots_deleted"], 1)
            self.assertEqual(counts["cctv_deleted"], 1)

            with closing(sqlite3.connect(str(db_file))) as conn:
                cam_ids = {r[0] for r in conn.execute("SELECT id FROM cctv_cameras").fetchall()}
                self.assertIn(curated_id, cam_ids)
                self.assertIn("temp-fresh-cam", cam_ids)
                self.assertNotIn("temp-stale-cam", cam_ids)

    def test_admin_purge_route_enforces_rbac(self) -> None:
        os.environ["API_KEYS"] = "viewer-key"
        os.environ["ADMIN_API_KEYS"] = "admin-key"
        with patch.object(
            server,
            "purge_expired_records",
            return_value={"scans_deleted": 2, "snapshots_deleted": 1, "cctv_deleted": 0},
        ):
            r_viewer = self.client.post("/api/admin/purge", headers={"X-API-Key": "viewer-key"})
            self.assertEqual(r_viewer.status_code, 403)
            r_admin = self.client.post("/api/admin/purge", headers={"X-API-Key": "admin-key"})
            self.assertEqual(r_admin.status_code, 200)
            self.assertEqual(r_admin.json()["status"], "ok")
            self.assertEqual(r_admin.json()["purged"]["scans_deleted"], 2)


class TestItem41GitAndEnvExampleHygiene(unittest.TestCase):
    def test_no_env_file_tracked_and_gitignore_excludes_env(self) -> None:
        out = subprocess.check_output(["git", "ls-files"], cwd=str(_REPO_ROOT), text=True)
        tracked = {line.strip() for line in out.splitlines() if line.strip()}
        self.assertNotIn(".env", tracked)
        self.assertFalse(any(p.endswith("/.env") for p in tracked))

        gitignore = (_REPO_ROOT / ".gitignore").read_text(encoding="utf-8")
        self.assertIn(".env", gitignore.splitlines())

        env_example = (_REPO_ROOT / ".env.example").read_text(encoding="utf-8")
        for prefix in ("AIza", "gsk_", "sk-"):
            self.assertNotIn(prefix, env_example)


class TestItem42SecretScanCiAndGitleaks(unittest.TestCase):
    def test_secret_scan_workflow_and_gitleaks_toml_valid(self) -> None:
        wf_path = _REPO_ROOT / ".github" / "workflows" / "secret-scan.yml"
        wf_text = wf_path.read_text(encoding="utf-8")
        wf = yaml.safe_load(wf_text)
        self.assertIn("permissions", wf)
        self.assertEqual(wf["permissions"].get("contents"), "read")
        self.assertIn("gitleaks/gitleaks-action", wf_text)
        self.assertIn("fetch-depth: 0", wf_text)

        gl_path = _REPO_ROOT / ".gitleaks.toml"
        with gl_path.open("rb") as f:
            gl = tomllib.load(f)
        self.assertTrue(gl.get("extend", {}).get("useDefault"))
        rules = gl.get("rules", [])
        self.assertGreaterEqual(len(rules), 5)


class TestItem43SecretsPostureAndDocs(unittest.TestCase):
    def test_validate_secrets_posture_flags_weak_keys_without_leaking(self) -> None:
        bad_secret = "changeme-super-weak-123"
        posture = validate_secrets_posture(
            "production",
            environ={
                "JWT_SECRET": bad_secret,
                "DB_ENCRYPTION_KEY": "short",
                "AUTH_REQUIRED": "0",
            },
        )
        self.assertFalse(posture["ok"])
        warnings_text = " ".join(posture["warnings"])
        self.assertTrue(posture["warnings"])
        self.assertNotIn(bad_secret, warnings_text)
        self.assertNotIn("short", warnings_text.replace("shorter", ""))

        docs = (_REPO_ROOT / "deploy" / "SECRETS_AND_DB_SECURITY.md").read_text(encoding="utf-8")
        self.assertIn("rotation", docs.lower())
        self.assertIn("least-privilege", docs.lower())
        env_example = (_REPO_ROOT / ".env.example").read_text(encoding="utf-8")
        self.assertIn("rotation", env_example.lower())


class TestItem44EnvironmentIsolation(_IsolatedDbEnvTestCase):
    def test_environment_profiles_and_resolve_db_path_isolate_dbs(self) -> None:
        dev = get_environment_profile("development")
        stg = get_environment_profile("staging")
        prd = get_environment_profile("production")

        self.assertEqual(len({dev.db_filename, stg.db_filename, prd.db_filename}), 3)
        self.assertTrue(dev.docs_enabled)
        self.assertFalse(prd.docs_enabled)
        self.assertFalse(dev.hsts_enabled)
        self.assertTrue(prd.hsts_enabled)
        self.assertFalse(dev.auth_required)
        self.assertTrue(prd.auth_required)

        os.environ["ENV"] = "development"
        self.assertEqual(bd.resolve_db_path().name, "geodetector.db")
        os.environ["ENV"] = "staging"
        self.assertEqual(bd.resolve_db_path().name, "geodetector.staging.db")
        os.environ["ENV"] = "production"
        self.assertEqual(bd.resolve_db_path().name, "geodetector.prod.db")


if __name__ == "__main__":
    unittest.main(verbosity=2)
