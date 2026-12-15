#!/usr/bin/env bash
# ClearTube server filter — firewall rules.
#   add   → send VPN traffic for YouTube's addresses (TCP 443) to the filter,
#           and block YouTube's HTTP/3 (UDP 443) so it falls back to TCP
#   del   → remove all of it (traffic goes straight out again)
#   check → exit 0 if the rules are in place
# Only touches traffic coming IN from the VPN, only to YouTube addresses,
# and never from a device listed in 'ytskip' (it doesn't trust the certificate).
set -uo pipefail
# shellcheck disable=SC1091
. /opt/cleartube-filter/env   # WG_NIC WG_IP PORT IPSET
IPT="iptables -w"
TAG="-m comment --comment cleartube"
SKIP=ytskip   # devices that don't trust the certificate (filled by the guard)
ipset -exist create "$SKIP" hash:ip family inet timeout 86400 2>/dev/null

rules() { # $1 = -I (insert) | -D (delete) | -C (check)
  $IPT -t nat "$1" PREROUTING -i "$WG_NIC" -p tcp --dport 443 -m set --match-set "$IPSET" dst -m set ! --match-set "$SKIP" src $TAG -j REDIRECT --to-ports "$PORT" &&
  $IPT "$1" INPUT -i "$WG_NIC" -p tcp -d "$WG_IP" --dport "$PORT" $TAG -j ACCEPT &&
  $IPT "$1" FORWARD -i "$WG_NIC" -p udp --dport 443 -m set --match-set "$IPSET" dst $TAG -j REJECT
}

# Remove EVERY rule labelled "cleartube", whatever version wrote it.
# (Older versions wrote slightly different rules; matching by label means
#  an update can never leave a stale rule that keeps routing to the filter.)
purge() {
  local table line
  for table in nat filter; do
    $IPT -t "$table" -S 2>/dev/null | grep -E -- '--comment "?cleartube"?( |$)' | while read -r line; do
      read -ra args <<< "${line/#-A /-D }"
      $IPT -t "$table" "${args[@]}" 2>/dev/null
    done
  done
}

case "${1:-}" in
  add)
    # wait (max 15 s) until the filter is listening, so nothing is sent to a closed port
    for _ in $(seq 30); do ss -ltnH "( sport = :$PORT )" | grep -q . && break; sleep 0.5; done
    purge   # remove leftovers first, including rules from older versions (no duplicates)
    rules -I
    ;;
  del)
    purge
    exit 0
    ;;
  check)
    rules -C 2>/dev/null
    ;;
  *) echo "usage: $0 add|del|check"; exit 2 ;;
esac
