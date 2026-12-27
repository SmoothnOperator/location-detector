#!/usr/bin/env bash
# Optional host/container-level egress firewall lockdown for GeoDetector.
# Blocks RFC1918, loopback bypass, link-local, cloud metadata endpoints
# (169.254.169.254, 169.254.170.2, fd00:ec2::254), IPv6-mapped private ranges,
# and non-80/443/53 outbound traffic using a dedicated iptables/ip6tables chain.
#
# Usage:
#   ./deploy/egress-iptables.sh [--dry-run]   # default: prints commands only
#   sudo ./deploy/egress-iptables.sh --apply  # installs/replaces rules
#   sudo ./deploy/egress-iptables.sh --flush  # removes the chain & hook
#
# Optional environment variables:
#   EGRESS_CHAIN   Custom chain name (default: GEODETECTOR_EGRESS)
#   PROXY_IP       If set (IPv4), allow ONLY TCP to PROXY_IP:PROXY_PORT (+ DNS)
#                  and reject all direct outbound HTTP/HTTPS/other traffic.
#   PROXY_PORT     Proxy port when PROXY_IP is set (default: 3128)

set -euo pipefail

MODE="dry-run"
CHAIN="${EGRESS_CHAIN:-GEODETECTOR_EGRESS}"
PROXY_IP="${PROXY_IP:-}"
PROXY_PORT="${PROXY_PORT:-3128}"
LOG_PREFIX="[GEODETECTOR_EGRESS_DROP] "

usage() {
  cat <<EOF
Usage: $0 [--dry-run | --apply | --flush | --help]

  --dry-run   Print iptables/ip6tables commands without executing (default).
  --apply     Create/replace the ${CHAIN} chain and hook it into OUTPUT.
  --flush     Unhook and delete the ${CHAIN} chain from IPv4 and IPv6 tables.
  --help      Show this help message.

Environment variables:
  EGRESS_CHAIN  Chain name (default: GEODETECTOR_EGRESS)
  PROXY_IP      Optional IPv4 egress proxy IP (enforces proxy-only mode)
  PROXY_PORT    Optional egress proxy TCP port (default: 3128)
EOF
}

if [[ $# -gt 1 ]]; then
  echo "Error: expected at most one flag." >&2
  usage >&2
  exit 2
fi

if [[ $# -eq 1 ]]; then
  case "$1" in
    --dry-run) MODE="dry-run" ;;
    --apply)   MODE="apply" ;;
    --flush)   MODE="flush" ;;
    --help|-h) usage; exit 0 ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      usage >&2
      exit 2
      ;;
  esac
fi

if [[ "${MODE}" != "dry-run" && "${EUID}" -ne 0 ]]; then
  echo "Error: --${MODE} requires root privileges (CAP_NET_ADMIN)." >&2
  exit 1
fi

run_cmd() {
  if [[ "${MODE}" == "dry-run" ]]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

flush_chain() {
  local tool="$1"
  if [[ "${MODE}" == "dry-run" ]]; then
    run_cmd "${tool}" -D OUTPUT -j "${CHAIN}"
    run_cmd "${tool}" -F "${CHAIN}"
    run_cmd "${tool}" -X "${CHAIN}"
    return
  fi

  if ! command -v "${tool}" >/dev/null 2>&1; then
    echo "Skipping ${tool}: not installed." >&2
    return
  fi

  while "${tool}" -C OUTPUT -j "${CHAIN}" >/dev/null 2>&1; do
    "${tool}" -D OUTPUT -j "${CHAIN}"
  done
  if "${tool}" -L "${CHAIN}" >/dev/null 2>&1; then
    "${tool}" -F "${CHAIN}"
    "${tool}" -X "${CHAIN}"
  fi
}

ensure_chain() {
  local tool="$1"
  if [[ "${MODE}" == "dry-run" ]]; then
    run_cmd "${tool}" -N "${CHAIN}"
    run_cmd "${tool}" -F "${CHAIN}"
    run_cmd "${tool}" -I OUTPUT 1 -j "${CHAIN}"
    return
  fi

  if ! "${tool}" -L "${CHAIN}" >/dev/null 2>&1; then
    "${tool}" -N "${CHAIN}"
  else
    "${tool}" -F "${CHAIN}"
  fi

  if ! "${tool}" -C OUTPUT -j "${CHAIN}" >/dev/null 2>&1; then
    "${tool}" -I OUTPUT 1 -j "${CHAIN}"
  fi
}

apply_ipv4() {
  if [[ "${MODE}" != "dry-run" ]] && ! command -v iptables >/dev/null 2>&1; then
    echo "Error: iptables is required for --apply." >&2
    exit 1
  fi

  ensure_chain iptables

  # Allow established return traffic and legitimate loopback sockets
  run_cmd iptables -A "${CHAIN}" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  run_cmd iptables -A "${CHAIN}" -o lo -j ACCEPT

  # Block loopback bypass attempts targeting 127.0.0.0/8 on non-loopback interfaces
  run_cmd iptables -A "${CHAIN}" ! -o lo -d 127.0.0.0/8 -j LOG --log-prefix "${LOG_PREFIX}" --log-level 4
  run_cmd iptables -A "${CHAIN}" ! -o lo -d 127.0.0.0/8 -j REJECT --reject-with icmp-port-unreachable

  # Explicitly block cloud metadata endpoints (AWS/GCP/Azure IMDS & ECS metadata)
  for meta_ip in 169.254.169.254/32 169.254.170.2/32; do
    run_cmd iptables -A "${CHAIN}" -d "${meta_ip}" -j LOG --log-prefix "${LOG_PREFIX}" --log-level 4
    run_cmd iptables -A "${CHAIN}" -d "${meta_ip}" -j REJECT --reject-with icmp-net-unreachable
  done

  # Optional proxy-only mode: permit ONLY TCP to PROXY_IP:PROXY_PORT before RFC1918 blocks
  if [[ -n "${PROXY_IP}" ]]; then
    run_cmd iptables -A "${CHAIN}" -p tcp -d "${PROXY_IP}" --dport "${PROXY_PORT}" -j ACCEPT
  fi

  # Block RFC1918, link-local, CGNAT, unspecified, multicast, and reserved ranges
  for cidr in \
    169.254.0.0/16 \
    10.0.0.0/8 \
    172.16.0.0/12 \
    192.168.0.0/16 \
    100.64.0.0/10 \
    0.0.0.0/8 \
    224.0.0.0/4 \
    240.0.0.0/4; do
    run_cmd iptables -A "${CHAIN}" -d "${cidr}" -j REJECT --reject-with icmp-net-unreachable
  done

  # Allow DNS egress (UDP/TCP 53)
  run_cmd iptables -A "${CHAIN}" -p udp --dport 53 -j ACCEPT
  run_cmd iptables -A "${CHAIN}" -p tcp --dport 53 -j ACCEPT

  # When PROXY_IP is NOT set, allow direct outbound HTTP/HTTPS (80/443) only
  if [[ -z "${PROXY_IP}" ]]; then
    run_cmd iptables -A "${CHAIN}" -p tcp --dport 80 -j ACCEPT
    run_cmd iptables -A "${CHAIN}" -p tcp --dport 443 -j ACCEPT
  fi

  # Default deny all remaining outbound IPv4 traffic (blocks non-80/443/53 ports)
  run_cmd iptables -A "${CHAIN}" -j LOG --log-prefix "${LOG_PREFIX}" --log-level 4
  run_cmd iptables -A "${CHAIN}" -j REJECT --reject-with icmp-port-unreachable
}

apply_ipv6() {
  if [[ "${MODE}" != "dry-run" ]] && ! command -v ip6tables >/dev/null 2>&1; then
    echo "Warning: ip6tables not found; skipping IPv6 rules." >&2
    return
  fi

  ensure_chain ip6tables

  # Allow established return traffic and legitimate loopback sockets
  run_cmd ip6tables -A "${CHAIN}" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  run_cmd ip6tables -A "${CHAIN}" -o lo -j ACCEPT

  # Block loopback bypass attempts targeting ::1/128 on non-loopback interfaces
  run_cmd ip6tables -A "${CHAIN}" ! -o lo -d ::1/128 -j LOG --log-prefix "${LOG_PREFIX}" --log-level 4
  run_cmd ip6tables -A "${CHAIN}" ! -o lo -d ::1/128 -j REJECT --reject-with icmp6-port-unreachable

  # Explicitly block AWS IPv6 IMDS endpoint
  run_cmd ip6tables -A "${CHAIN}" -d fd00:ec2::254/128 -j LOG --log-prefix "${LOG_PREFIX}" --log-level 4
  run_cmd ip6tables -A "${CHAIN}" -d fd00:ec2::254/128 -j REJECT --reject-with icmp6-adm-prohibited

  # Block link-local, unique-local, multicast, unspecified, and IPv6-mapped private IPv4 ranges
  for cidr in \
    fe80::/10 \
    fc00::/7 \
    ff00::/8 \
    ::/128 \
    ::ffff:0.0.0.0/104 \
    ::ffff:10.0.0.0/104 \
    ::ffff:100.64.0.0/106 \
    ::ffff:127.0.0.0/104 \
    ::ffff:169.254.0.0/112 \
    ::ffff:172.16.0.0/108 \
    ::ffff:192.168.0.0/112; do
    run_cmd ip6tables -A "${CHAIN}" -d "${cidr}" -j REJECT --reject-with icmp6-adm-prohibited
  done

  # When PROXY_IP is NOT set, allow outbound DNS (53) and HTTP/HTTPS (80/443)
  if [[ -z "${PROXY_IP}" ]]; then
    run_cmd ip6tables -A "${CHAIN}" -p udp --dport 53 -j ACCEPT
    run_cmd ip6tables -A "${CHAIN}" -p tcp --dport 53 -j ACCEPT
    run_cmd ip6tables -A "${CHAIN}" -p tcp --dport 80 -j ACCEPT
    run_cmd ip6tables -A "${CHAIN}" -p tcp --dport 443 -j ACCEPT
  fi

  # Default deny all remaining outbound IPv6 traffic
  run_cmd ip6tables -A "${CHAIN}" -j LOG --log-prefix "${LOG_PREFIX}" --log-level 4
  run_cmd ip6tables -A "${CHAIN}" -j REJECT --reject-with icmp6-port-unreachable
}

case "${MODE}" in
  dry-run)
    echo "=== Dry-run mode (no firewall changes will be made) ==="
    apply_ipv4
    apply_ipv6
    echo "=== Re-run with 'sudo $0 --apply' to enforce rules ==="
    ;;
  apply)
    apply_ipv4
    apply_ipv6
    echo "Applied egress lockdown rules in chain '${CHAIN}'."
    ;;
  flush)
    flush_chain iptables
    flush_chain ip6tables
    echo "Removed egress lockdown chain '${CHAIN}'."
    ;;
esac
