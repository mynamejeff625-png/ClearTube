#!/usr/bin/env bash
# ClearTube server filter — firewall rules.
#   add   → send VPN traffic for YouTube's addresses (TCP 443) to the filter,
#           and block YouTube's HTTP/3 (UDP 443) so it falls back to TCP
#   del   → remove all of it (traffic goes straight out again)
#   check → exit 0 if the rules are in place
# Only touches traffic coming IN from the VPN, only to YouTube addresses.
set -uo pipefail
# shellcheck disable=SC1091
. /opt/cleartube-filter/env   # WG_NIC WG_IP PORT IPSET
IPT="iptables -w"
TAG="-m comment --comment cleartube"

rules() { # $1 = -I (insert) | -D (delete) | -C (check)
  $IPT -t nat "$1" PREROUTING -i "$WG_NIC" -p tcp --dport 443 -m set --match-set "$IPSET" dst $TAG -j REDIRECT --to-ports "$PORT" &&
  $IPT "$1" INPUT -i "$WG_NIC" -p tcp -d "$WG_IP" --dport "$PORT" $TAG -j ACCEPT &&
  $IPT "$1" FORWARD -i "$WG_NIC" -p udp --dport 443 -m set --match-set "$IPSET" dst $TAG -j REJECT
}

case "${1:-}" in
  add)
    # wait (max 15 s) until the filter is listening, so nothing is sent to a closed port
    for _ in $(seq 30); do ss -ltnH "( sport = :$PORT )" | grep -q . && break; sleep 0.5; done
    while rules -D 2>/dev/null; do :; done   # remove leftovers first (no duplicates)
    rules -I
    ;;
  del)
    while rules -D 2>/dev/null; do :; done
    exit 0
    ;;
  check)
    rules -C 2>/dev/null
    ;;
  *) echo "usage: $0 add|del|check"; exit 2 ;;
esac
