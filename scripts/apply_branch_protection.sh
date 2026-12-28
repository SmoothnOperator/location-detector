#!/usr/bin/env bash
set -euo pipefail

# Apply GitHub branch protection rules for GeoDetector's main branch.
# Defaults to --dry-run (prints exact gh api command and JSON payload without mutating GitHub).
#
# Usage:
#   ./scripts/apply_branch_protection.sh [--dry-run | --apply] [--require-signatures] [--repo OWNER/REPO] [--branch BRANCH]
#
# Note on required status check names:
#   GitHub matches each context against the exact check-run name reported by CI.
#   Verify exact names on your repository with:
#     gh api repos/OWNER/REPO/commits/main/check-runs --jq '.check_runs[].name'
#   For example, .github/workflows/secret-scan.yml has workflow name "Secret Scan"
#   and job name "Gitleaks Secret Scan".

MODE="dry-run"
REQUIRE_SIGNATURES=0
REPO=""
BRANCH="main"

usage() {
  cat <<'EOF'
Usage: ./scripts/apply_branch_protection.sh [OPTIONS]

Options:
  --dry-run              Print the exact gh api payload without changing GitHub (default)
  --apply                Execute the gh api calls to update branch protection on GitHub
  --require-signatures   Also require signed commits (GPG or SSH) on the protected branch
  --repo OWNER/REPO      Target GitHub repository (auto-detected from origin remote if omitted)
  --branch BRANCH        Target branch name (default: main)
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      MODE="dry-run"
      shift
      ;;
    --apply)
      MODE="apply"
      shift
      ;;
    --require-signatures)
      REQUIRE_SIGNATURES=1
      shift
      ;;
    --repo)
      if [[ $# -lt 2 || -z "${2:-}" ]]; then
        echo "Error: --repo requires OWNER/REPO" >&2
        exit 1
      fi
      REPO="$2"
      shift 2
      ;;
    --branch)
      if [[ $# -lt 2 || -z "${2:-}" ]]; then
        echo "Error: --branch requires a branch name" >&2
        exit 1
      fi
      BRANCH="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -z "$REPO" ]]; then
  if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    ORIGIN_URL="$(git remote get-url origin 2>/dev/null || true)"
    if [[ "$ORIGIN_URL" =~ github\.com[:/]([^/]+/[^/.]+)(\.git)?$ ]]; then
      REPO="${BASH_REMATCH[1]}"
    fi
  fi
fi

if [[ -z "$REPO" ]]; then
  echo "Error: could not auto-detect GitHub repository. Pass --repo OWNER/REPO." >&2
  exit 1
fi

PAYLOAD="$(cat <<'EOF'
{
  "required_status_checks": {
    "strict": true,
    "contexts": [
      "Secret Scan",
      "python-sast-and-audit",
      "npm-audit",
      "trivy-container-scan"
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "dismiss_stale_reviews": true,
    "require_code_owner_reviews": false,
    "require_last_push_approval": false,
    "required_approving_review_count": 1
  },
  "restrictions": null,
  "required_linear_history": false,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "block_creations": false,
  "required_conversation_resolution": true,
  "lock_branch": false,
  "allow_fork_syncing": true
}
EOF
)"

ENDPOINT="repos/${REPO}/branches/${BRANCH}/protection"
SIGNATURES_ENDPOINT="repos/${REPO}/branches/${BRANCH}/protection/required_signatures"

if [[ "$MODE" == "dry-run" ]]; then
  echo "[dry-run] No GitHub settings will be modified. Pass --apply to execute."
  echo
  echo "Command:"
  echo "  gh api -X PUT ${ENDPOINT} -H 'Accept: application/vnd.github+json' --input -"
  echo
  echo "Payload:"
  echo "$PAYLOAD"
  if [[ "$REQUIRE_SIGNATURES" -eq 1 ]]; then
    echo
    echo "Optional signed-commits command (--require-signatures):"
    echo "  gh api -X POST ${SIGNATURES_ENDPOINT} -H 'Accept: application/vnd.github+json'"
  else
    echo
    echo "Tip: Pass --require-signatures to also enable:"
    echo "  gh api -X POST ${SIGNATURES_ENDPOINT} -H 'Accept: application/vnd.github+json'"
  fi
  exit 0
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "Error: GitHub CLI (gh) is required for --apply." >&2
  exit 1
fi

echo "[apply] Updating branch protection for ${REPO}:${BRANCH}..."
printf '%s\n' "$PAYLOAD" | gh api -X PUT "$ENDPOINT" -H "Accept: application/vnd.github+json" --input -

if [[ "$REQUIRE_SIGNATURES" -eq 1 ]]; then
  echo "[apply] Requiring signed commits on ${REPO}:${BRANCH}..."
  gh api -X POST "$SIGNATURES_ENDPOINT" -H "Accept: application/vnd.github+json"
fi

echo "[apply] Done."
