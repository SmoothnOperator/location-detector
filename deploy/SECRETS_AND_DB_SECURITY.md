# GeoDetector Secrets & Database Security Guide

Operator runbook covering database encryption at rest, automated secret scanning, least-privilege API key rotation, and environment isolation.

## 1. Database Encryption at Rest

GeoDetector stores scan history, cached layer snapshots, and CCTV metadata in SQLite with 100% static parameterized queries. Protect stored data with layered encryption:

| Layer | Mechanism | Configuration |
| --- | --- | --- |
| Full-DB encryption (preferred) | SQLCipher (`sqlcipher3` / `pysqlcipher3`) | Set `DB_ENCRYPTION_KEY` (32+ random chars). Key is SHA-256-derived into a 64-char hex `PRAGMA key`. |
| Application-layer fallback | Fernet (`cryptography.fernet.Fernet`) | Automatically used when SQLCipher is absent and `cryptography` is installed. Encrypts sensitive `scans` JSON columns with prefix `enc:v1:`. |
| Infrastructure volume | Render / cloud encrypted disks | Enable encryption at rest on persistent disks attached to `/app/data/`. |
| Fail-closed enforcement | `DB_ENCRYPTION_REQUIRED=1` | Raises `RuntimeError` on startup if neither SQLCipher nor `cryptography` is installed. |

Generate a strong key:

```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Verify active encryption status without exposing secrets via `GET /api/health` (`db_encryption.mode`: `"sqlcipher"`, `"fernet"`, or `"none"`).

On POSIX hosts, database files are created with best-effort `0600` permissions (owner read/write only). Never commit `*.db`, `*.sqlite`, or `data/` files.

## 2. Automatic Retention & Purge

Configure retention windows per environment:

| Variable | Default | Scope |
| --- | --- | --- |
| `SCANS_RETENTION_DAYS` | `30` | Deletes `scans` rows older than cutoff |
| `SNAPSHOTS_RETENTION_HOURS` | `24` | Deletes cached `layer_snapshots` older than cutoff |
| `CCTV_RETENTION_DAYS` | `14` | Deletes expired non-curated `cctv_cameras` (curated feeds preserved) |

Purging runs automatically inside the background refresh loop and can be triggered manually by an admin via `POST /api/admin/purge` (requires `ADMIN_API_KEYS` or admin HS256 JWT when auth is enabled).

## 3. GitHub Secret Scanning & Push Protection

CI enforces Gitleaks on every push, pull request, and manual dispatch via `.github/workflows/secret-scan.yml` and `.gitleaks.toml` (custom rules for `AISSTREAM_API_KEY`, `VLM_API_KEY`, `MAPILLARY_TOKEN`, `WINDY_API_KEY`, `IPINFO_TOKEN`, `JWT_SECRET`, `DB_ENCRYPTION_KEY`, and `ADMIN_API_KEYS`).

Enable repository-level controls on GitHub:

1. Navigate to **Settings → Code security and analysis**.
2. Enable **Secret scanning**.
3. Enable **Push protection** (blocks commits containing recognized tokens before they reach the remote).
4. Optionally enable **Validity checks** for supported cloud providers.
5. Under **Settings → Rules / Branch protection** for `main`, require the **Gitleaks Secret Scan** check to pass before merging.

### Compromised Key Incident Steps

1. **Revoke and rotate** the exposed credential at the issuing provider immediately (do not rely on `git revert` alone).
2. Update the secret in your deployment manager (Render / GitHub Actions secrets / secret vault).
3. Audit provider usage logs for unauthorized requests during the exposure window.
4. Rewrite git history only after rotation (`git filter-repo`) if required by policy.

## 4. Least-Privilege API Keys & 90-Day Rotation

Store credentials strictly in deployment environment variables or an untracked local `.env` copied from `.env.example`.

| Env Var | Minimum Scope | Restrictions / Guardrails | Rotation Cadence |
| --- | --- | --- | --- |
| `AISSTREAM_API_KEY` | Read-only WebSocket telemetry | Single dedicated app key; no account admin access | Every 90 days |
| `VLM_API_KEY` | Inference-only project key | Hard monthly spend cap + provider rate limit | Every 90 days |
| `MAPILLARY_TOKEN` | Read-only public Graph API | Exclude upload/edit/user-profile scopes | Every 90 days |
| `WINDY_API_KEY` | Read-only Webcams v3 | Restrict to server egress IP where supported | Every 90 days |
| `IPINFO_TOKEN` | Read-only IP lookup | Low-tier quota cap; server-side only (never frontend) | Every 90 days |
| `API_KEYS` | Viewer role (read/predict) | Separate per client/integration; min 16–32 chars | Every 90 days |
| `ADMIN_API_KEYS` | Admin role (refresh/purge/eval/delete) | Distinct from `API_KEYS`; minimal holder list | Every 90 days |
| `JWT_SECRET` | HS256 token signing | Minimum 32 random chars (`secrets.token_urlsafe(48)`) | Every 90 days |
| `DB_ENCRYPTION_KEY` | SQLite / Fernet encryption | Re-encrypt / migrate DB on rotation; keep encrypted backup | Every 90–180 days |

## 5. Environment Isolation (`development` / `staging` / `production`)

Use `config/environments.py` (`get_environment_profile(env)`) as the baseline contract across deployments:

| Setting | `development` | `staging` | `production` |
| --- | --- | --- | --- |
| `DB_PATH` default | `data/geodetector.db` | `data/geodetector.staging.db` | `data/geodetector.prod.db` |
| `AUTH_REQUIRED` | `0` | `1` | `1` |
| OpenAPI `/docs` `/redoc` | Enabled | Enabled | **Disabled** |
| `Strict-Transport-Security` | Off | Enabled | Enabled |
| `DB_ENCRYPTION_REQUIRED` | `0` | `0` | `1` |
| `CORS` dev localhost origins | Allowed | Blocked | `127.0.0.1:8000` + GitHub Pages only |
| Retention (scans / snaps / CCTV) | `30d / 24h / 14d` | `14d / 12h / 7d` | `30d / 24h / 14d` |
| `SCRUB_EXIF_DEFAULT` | `1` | `1` | `1` |

Run a non-leaking pre-flight secrets audit before deploying:

```bash
ENV=production python -c "import json; from config.environments import validate_secrets_posture; print(json.dumps(validate_secrets_posture(), indent=2))"
```

Never reuse production keys, `JWT_SECRET`, or `DB_ENCRYPTION_KEY` across `development` or `staging`.
