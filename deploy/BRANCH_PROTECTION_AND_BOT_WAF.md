# Branch Protection, Supply-Chain CI & Bot/WAF Setup Guide

Operator setup guide for Cloudflare Turnstile & WAF rate limits (item 49), GitHub `main` branch protection & signed commits (item 50), and automated dependency/security CI gates (items 46–47).

## 1. Cloudflare Turnstile (Bot Protection)

GeoDetector supports optional server-side Turnstile verification on high-cost endpoints (`/api/predict`, `/api/predict/stream`, `/api/recon`, `/api/assistant`).

1. In the **Cloudflare Dashboard → Turnstile**, create a widget for your deployed frontend domain (and `localhost` for staging if needed).
2. Store the **Site Key** in your frontend build environment (e.g. `NEXT_PUBLIC_TURNSTILE_SITE_KEY`) so the client renders the widget and forwards the token via either:
   - Header: `X-Turnstile-Token: <token>`, or
   - Form field: `cf_turnstile_token` (multipart prediction uploads).
3. Store the **Secret Key** strictly server-side as `TURNSTILE_SECRET_KEY`. Never expose it in frontend bundles or `.env` commits.
4. Verification behavior:
   - Unset `TURNSTILE_SECRET_KEY` disables Turnstile (intended for local dev / automated tests).
   - When enabled, missing/invalid tokens return `403` and emit a `bot_check_failed` structured audit event.
   - Network/timeout failures to `siteverify` **fail closed** (`503`) by default. Set `TURNSTILE_FAIL_OPEN=1` only as a temporary incident mitigation.
5. Check active status (without leaking the secret) via `GET /api/health` (`bot_protection.turnstile_enabled`).

> **Alternative (Vercel deployments):** If hosting the frontend on Vercel, **Vercel BotID** can complement or replace Turnstile at the edge for automated-client protection before requests reach the FastAPI backend. Keep backend rate limiting and auth enabled regardless of edge provider.

## 2. Cloudflare WAF Rate-Limit Rules

Configure edge rate-limiting rules in **Cloudflare Dashboard → Security → WAF → Rate limiting rules** ahead of the backend origin:

| Rule Name | URI Path Match | Suggested Limit | Action | Notes |
| --- | --- | --- | --- | --- |
| GeoDetector Predict | `starts_with(http.request.uri.path, "/api/predict")` | 10 req / 1 min per IP | Managed Challenge or Block (5 min) | Protects GPU/CPU GeoCLIP & VLM inference |
| GeoDetector Recon | `http.request.uri.path eq "/api/recon"` | 15 req / 1 min per IP | Block (5 min) | Reduces SSRF/OSINT probing bursts |
| GeoDetector Assistant | `http.request.uri.path eq "/api/assistant"` | 20 req / 1 min per IP | Managed Challenge or Block (5 min) | Caps LLM token burn |

Additional WAF best practices:
- Enable **Bot Fight Mode** (or Super Bot Fight Mode on Pro+) on API routes while ensuring legitimate server-to-server health checks are exempted by path (`/api/health`) or authenticated rule.
- Pair edge WAF limits with GeoDetector's in-process rate limiter (never disable application limits).
- Terminate TLS at Cloudflare with **Full (strict)** SSL/TLS mode.

## 3. GitHub `main` Branch Protection

Direct pushes and large unreviewed merges can silently overwrite or delete application files — as happened in commit `01052d9` (65 files changed, 15,103 insertions / 13,016 deletions, replacing the Next.js/TypeScript frontend and removing `assistant_utils.py`, `recon_utils.py`, `vlm_utils.py`, and `scripts/export_onnx.py`).

Use [`scripts/apply_branch_protection.sh`](../scripts/apply_branch_protection.sh) to enforce branch protection safely. It defaults to **`--dry-run`** and never modifies GitHub unless `--apply` is passed:

```bash
# Preview exact gh api command and JSON payload (safe, read-only)
./scripts/apply_branch_protection.sh

# Apply protection rules to main (requires GitHub CLI auth with admin rights)
./scripts/apply_branch_protection.sh --apply

# Also require signed commits on main
./scripts/apply_branch_protection.sh --apply --require-signatures
```

Enforced policy on `main`:
- **Pull request required** with at least `1` approving review and stale review dismissal (`dismiss_stale_reviews: true`).
- **Required status checks** (`strict: true`, branch must be up to date):
  - `Secret Scan`
  - `python-sast-and-audit`
  - `npm-audit`
  - `trivy-container-scan`
- **No force pushes** (`allow_force_pushes: false`).
- **No branch deletions** (`allow_deletions: false`).
- **Include administrators** (`enforce_admins: true`).
- **Conversation resolution required** before merge (`required_conversation_resolution: true`).

> **Verify exact check-run names:** GitHub matches required status checks against the reported check-run `name` (job `name` in GitHub Actions). For instance, `.github/workflows/secret-scan.yml` defines workflow `name: Secret Scan` and job `name: Gitleaks Secret Scan`. Inspect live check names after a run with:
>
> ```bash
> gh api repos/OWNER/REPO/commits/main/check-runs --jq '.check_runs[].name'
> ```

## 4. Signed Commits (GPG & SSH)

Enable commit signing locally and register your public key under **GitHub → Settings → SSH and GPG keys**, then pass `--require-signatures` to `scripts/apply_branch_protection.sh`.

### Option A: SSH Commit Signing (recommended, simplest)

```bash
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global commit.gpgsign true
```

Add `~/.ssh/id_ed25519.pub` on GitHub as a **Signing Key** (separate from your Authentication Key entry).

### Option B: GPG Commit Signing

```bash
# Generate a new key if you do not already have one
gpg --full-generate-key

# List secret key IDs (copy the long ID after rsa4096/ or ed25519/)
gpg --list-secret-keys --keyid-format=long

# Configure Git to sign all commits
git config --global user.signingkey <KEY_ID>
git config --global commit.gpgsign true

# Export public key to paste into GitHub -> New GPG key
gpg --armor --export <KEY_ID>
```

Verify signatures locally:

```bash
git log --show-signature -n 5
```

## 5. Dependabot & Security CI Gates

Automated supply-chain checks run continuously alongside branch protection:

| File | Schedule / Trigger | Purpose |
| --- | --- | --- |
| `.github/dependabot.yml` | Weekly (Monday 06:00 UTC) | Opens grouped PRs for `pip` (`/`), `npm` (`/frontend`), and `github-actions` (`/`) |
| `.github/workflows/secret-scan.yml` | Push, PR, manual dispatch | Full-history Gitleaks secret scanning using `.gitleaks.toml` |
| `.github/workflows/security-ci.yml` | Push (`main`), PR, manual dispatch | Runs 3 failing gates: `python-sast-and-audit` (Bandit `-ll -ii` + `pip-audit`), `npm-audit` (`npm audit --audit-level=high`), and `trivy-container-scan` (`CRITICAL,HIGH`, `ignore-unfixed: true`) |
