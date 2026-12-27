# GeoDetector Container Egress Security Guide

This directory provides defense-in-depth egress isolation for the GeoDetector FastAPI server so that even if an outbound URL check were bypassed, the worker container cannot reach RFC1918 networks, loopback services, cloud metadata endpoints (`169.254.169.254`, `169.254.170.2`, `fd00:ec2::254`), or arbitrary non-HTTP(S) ports.

## Files

| File | Purpose |
| --- | --- |
| `docker-compose.egress.yml` | Two-network Compose stack isolating `app` on an `internal: true` network with only `egress-proxy` connected to the internet |
| `squid-egress.conf` | Hardened Squid forward proxy (`:3128`) blocking private/metadata/CGNAT/IPv6-mapped ranges, unsafe hostnames, and non-80/443 ports |
| `egress-iptables.sh` | Optional host/container `iptables` + `ip6tables` lockdown script (`--dry-run` by default) |
| `EGRESS_SECURITY.md` | This deployment guide |

## Architecture

```text
Host / Ingress Proxy ──► [app :8000] ──(app_internal, internal: true)──► [egress-proxy :3128] ──(egress_net)──► Public Internet (80/443 only)
```

- `app` is attached **only** to `app_internal` (`internal: true`, `172.30.0.0/24`). It has no direct route to the internet or host metadata service.
- `egress-proxy` bridges `app_internal` and `egress_net`, enforces `squid-egress.conf`, and strips `Via`, `X-Forwarded-For`, and `Forwarded` headers.

## Quick Start (Docker Compose)

> **Build note:** Verify `Dockerfile` copies `security_middleware.py` into `/app/` before building a production image from this repository.

```bash
# Optional: restrict /api/recon targets before starting
export RECON_ALLOWED_DOMAINS="example.com,example.org"
export RECON_BLOCKED_DOMAINS="evil.example"

# Start isolated stack
docker compose -f deploy/docker-compose.egress.yml up --build -d

# Check container health
docker compose -f deploy/docker-compose.egress.yml ps
```

### Verify Egress Isolation

```bash
# Direct connection to metadata IP MUST fail (unreachable / blocked)
docker compose -f deploy/docker-compose.egress.yml exec app \
  python -c "import socket; socket.create_connection(('169.254.169.254', 80), 2)"

# Proxied request to metadata IP MUST return 403 Forbidden from Squid
docker compose -f deploy/docker-compose.egress.yml exec app \
  python -c "import httpx; r = httpx.get('http://169.254.169.254/latest/meta-data/', proxy='http://egress-proxy:3128', timeout=5); print(r.status_code)"
```

## Key Environment Variables

### Outbound Proxy Settings

| Variable | Default in Compose | Purpose |
| --- | --- | --- |
| `OUTBOUND_PROXY_URL` | `http://egress-proxy:3128` | Explicit proxy read by `security_middleware.fetch_image_bytes_safe` and `recon_utils` outbound calls |
| `HTTP_PROXY` / `HTTPS_PROXY` | `http://egress-proxy:3128` | Standard proxy env vars for `httpx`, `requests`, and `urllib` (lowercase duplicates also set) |
| `NO_PROXY` | `localhost,127.0.0.1` | Bypass proxy only for local loopback healthchecks inside the container |

### Recon Domain Controls

| Variable | Example | Purpose |
| --- | --- | --- |
| `RECON_ALLOWED_DOMAINS` | `example.com,iana.org` | Optional comma-separated allowlist for `/api/recon`. When non-empty, targets must match an exact listed domain or subdomain suffix |
| `RECON_BLOCKED_DOMAINS` | `bad.example,corp.net` | Optional comma-separated denylist for `/api/recon` (exact domain or subdomain suffix), applied in addition to built-in `.local`, `.internal`, `.localhost`, `.corp`, `.lan`, `.home.arpa`, `.svc`, `.cluster.local`, and metadata host blocks |

### Companion Backend Security Variables

`docker-compose.egress.yml` also passes through `ENV` (defaults to `production`, disabling `/docs`, `/redoc`, and `/openapi.json`), `ALLOWED_ORIGINS`, `ALLOWED_HOSTS`, `AUTH_REQUIRED`, and `TRUST_PROXY_HEADERS`.

## Strict Squid Domain Allowlist (Optional)

By default, `squid-egress.conf` allows `GET`/`HEAD`/`POST` on ports `80`/`443` (and `CONNECT` only on `443`) to any **public** non-blocked IP/hostname so arbitrary public image URL submissions continue to work.

For locked-down deployments that only call GeoDetector's built-in OSINT, map, weather, CCTV, and imagery APIs:

1. Uncomment the `acl allowed_osint_domains dstdomain ...` lines in `deploy/squid-egress.conf`.
2. Replace `http_access allow app_clients Safe_ports` with:
   ```conf
   http_access allow app_clients allowed_osint_domains Safe_ports
   ```
3. Reload or restart `egress-proxy`.

## Optional `iptables` / `ip6tables` Lockdown

If you run GeoDetector without Compose network isolation (or want an extra host/container firewall layer), use `deploy/egress-iptables.sh`:

```bash
# Preview rules safely (default mode, requires no root privileges)
bash deploy/egress-iptables.sh --dry-run

# Direct lockdown mode: block RFC1918, loopback bypass, metadata IPs, and non-80/443/53
sudo bash deploy/egress-iptables.sh --apply

# Proxy-only mode: permit ONLY TCP to Squid proxy IP:3128 (+ DNS 53)
sudo PROXY_IP=172.30.0.10 PROXY_PORT=3128 bash deploy/egress-iptables.sh --apply

# Remove the GEODETECTOR_EGRESS chain cleanly
sudo bash deploy/egress-iptables.sh --flush
```

## Notes

- **Port publishing on `internal: true` networks:** Some Docker daemon/CNI versions restrict publishing ports directly from a container attached only to an `internal: true` network. If `127.0.0.1:8000` is unreachable in your environment, place a minimal ingress reverse proxy (e.g., Caddy or Nginx) on both your ingress network and `app_internal`, forwarding only to `http://app:8000`.
- **Keep application & network controls together:** Squid and `iptables` backstop—not replace—application-level SSRF checks, DNS re-validation across redirects, bounded streaming reads, and magic-byte image validation.
