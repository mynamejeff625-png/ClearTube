#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# ClearTube server filter — installer
#
# Removes YouTube's ad schedule on your WireGuard VPN server, so ads
# are gone in Safari AND in Home Screen web apps (anything on the VPN).
#
#   iPhone ─VPN─► server ─┬─ YouTube page/API ─► mitmproxy + strip_ads.py ─► YouTube
#                         └─ everything else  ─► straight out, never opened
#
# Run on the server:
#   curl -fsSL https://raw.githubusercontent.com/mynamejeff625-png/ClearTube/main/server/install.sh | sudo bash
#
# Safe to run again (it updates instead of duplicating).
# Undo everything:  sudo cleartube-filter uninstall
# ─────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/mynamejeff625-png/ClearTube/main/server"
APP=/opt/cleartube-filter
DATA=/var/lib/cleartube-filter
ETC=/etc/cleartube-filter
SVC_USER=ctfilter
PORT=8443
IPSET=ytfilter
AGH_YAML=/opt/AdGuardHome/AdGuardHome.yaml
YT_DOMAINS="youtube.com,m.youtube.com,www.youtube.com"

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# ── 0. checks ────────────────────────────────────────────────────
say "Checking your server"
[ "$(id -u)" = 0 ] || die "Run with sudo:  curl -fsSL $REPO_RAW/install.sh | sudo bash"
grep -q 'Ubuntu' /etc/os-release || die "This installer is for Ubuntu."
[ -f /etc/wireguard/params ] || die "WireGuard settings (/etc/wireguard/params) not found. Is the VPN installed?"
# shellcheck disable=SC1091
. /etc/wireguard/params
WG_NIC="${SERVER_WG_NIC:-wg0}"
WG_IP="${SERVER_WG_IPV4:-10.66.66.1}"
ip -4 addr show "$WG_NIC" 2>/dev/null | grep -q "$WG_IP" || die "VPN interface $WG_NIC ($WG_IP) is not up. Start it: sudo systemctl start wg-quick@$WG_NIC"
ok "VPN: $WG_NIC at $WG_IP"
[ -f "$AGH_YAML" ] || die "AdGuard Home settings not found at $AGH_YAML."
grep -qE '^\s*ipset_file:' "$AGH_YAML" || die "This AdGuard Home version has no 'ipset_file' setting. Update AdGuard Home first."
CUR_IPSET_FILE=$(grep -E '^\s*ipset_file:' "$AGH_YAML" | head -1 | sed -E 's/^\s*ipset_file:\s*//; s/"//g')
if [ -n "$CUR_IPSET_FILE" ] && [ "$CUR_IPSET_FILE" != "$ETC/ipset.conf" ]; then
  die "AdGuard already uses an ipset file ($CUR_IPSET_FILE). Not touching it."
fi
ok "AdGuard Home found"
if ss -ltnH "( sport = :$PORT )" | grep -q . && ! systemctl is-active -q cleartube-filter; then
  die "Port $PORT is already used by another program."
fi
ok "Port $PORT free"

# ── 1. packages ─────────────────────────────────────────────────
say "Installing packages (ipset, python venv, dnsutils)"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
apt-get update -qq
apt-get install -y -qq ipset python3-venv dnsutils openssl curl >/dev/null
ok "packages ready"

# ── 2. user + folders ───────────────────────────────────────────
say "Creating a locked-down service user and folders"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$SVC_USER"
install -d -m 755 "$APP" "$ETC"
install -d -m 700 -o "$SVC_USER" -g "$SVC_USER" "$DATA"
install -d -m 755 "$DATA/public"
ok "user '$SVC_USER', $APP, $DATA (private)"

# ── 3. mitmproxy ────────────────────────────────────────────────
say "Installing mitmproxy (this takes a minute)"
[ -x "$APP/venv/bin/mitmdump" ] || python3 -m venv "$APP/venv"
"$APP/venv/bin/pip" install -q --upgrade pip >/dev/null
"$APP/venv/bin/pip" install -q "mitmproxy>=12,<13" >/dev/null
ok "$("$APP/venv/bin/mitmdump" --version | head -1)"

# ── 4. ClearTube files ──────────────────────────────────────────
say "Downloading ClearTube filter files"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo /nonexistent)"
fetch() { # fetch <name> <dest> <mode>
  if [ -f "$HERE/$1" ]; then install -m "$3" "$HERE/$1" "$2"
  else curl -fsSL "$REPO_RAW/$1" -o "$2.tmp" && install -m "$3" "$2.tmp" "$2" && rm -f "$2.tmp"; fi
}
fetch strip_ads.py     "$APP/strip_ads.py"            644
fetch firewall.sh      "$APP/firewall.sh"             755
fetch certserver.py    "$APP/certserver.py"           644
fetch cleartube-filter /usr/local/bin/cleartube-filter 755
cat > "$APP/env" <<EOF
WG_NIC=$WG_NIC
WG_IP=$WG_IP
PORT=$PORT
IPSET=$IPSET
EOF
ok "filter, firewall helper and 'cleartube-filter' command installed"

# ── 5. certificate (YouTube-only) ───────────────────────────────
say "Creating your YouTube-only certificate"
if [ ! -f "$DATA/mitmproxy-ca.pem" ]; then
  TMP=$(mktemp -d)
  openssl req -x509 -new -newkey rsa:2048 -nodes -days 825 \
    -keyout "$TMP/ca.key" -out "$TMP/ca.crt" \
    -subj "/CN=ClearTube YouTube Filter/O=ClearTube" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;DNS:youtube.com" \
    -addext "subjectKeyIdentifier=hash" 2>/dev/null
  cat "$TMP/ca.key" "$TMP/ca.crt" > "$DATA/mitmproxy-ca.pem"      # secret: key + cert
  cp "$TMP/ca.crt" "$DATA/mitmproxy-ca-cert.pem"
  shred -u "$TMP/ca.key" 2>/dev/null || rm -f "$TMP/ca.key"
  rm -rf "$TMP"
  ok "new certificate created (only valid for youtube.com addresses)"
else
  ok "keeping your existing certificate"
fi
chown "$SVC_USER:$SVC_USER" "$DATA/mitmproxy-ca.pem" "$DATA/mitmproxy-ca-cert.pem"
chmod 600 "$DATA/mitmproxy-ca.pem"
chmod 644 "$DATA/mitmproxy-ca-cert.pem"
openssl x509 -in "$DATA/mitmproxy-ca-cert.pem" -outform der -out "$DATA/public/cleartube-ca.cer"
chmod 644 "$DATA/public/cleartube-ca.cer"
ok "secret key readable ONLY by '$SVC_USER'"

# ── 6. YouTube address list (AdGuard fills it) ──────────────────
say "Teaching AdGuard to collect YouTube's addresses"
echo "$YT_DOMAINS/$IPSET" > "$ETC/ipset.conf"
cat > /etc/systemd/system/cleartube-ipset.service <<EOF
[Unit]
Description=ClearTube: YouTube address list (filled by AdGuard Home)
Before=AdGuardHome.service cleartube-filter.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStartPre=-/sbin/modprobe ip_set_hash_ip
ExecStart=/sbin/ipset -exist create $IPSET hash:ip family inet timeout 21600
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now cleartube-ipset.service >/dev/null 2>&1
ok "address list '$IPSET' ready"

if [ "$CUR_IPSET_FILE" != "$ETC/ipset.conf" ]; then
  cp -a "$AGH_YAML" "$AGH_YAML.cleartube-backup"
  systemctl stop AdGuardHome
  sed -i -E "s|^(\s*)ipset_file:.*$|\1ipset_file: $ETC/ipset.conf|" "$AGH_YAML"
  if ! systemctl start AdGuardHome || ! sleep 3 || ! systemctl is-active -q AdGuardHome; then
    cp -a "$AGH_YAML.cleartube-backup" "$AGH_YAML"; systemctl start AdGuardHome || true
    die "AdGuard didn't like the change, so it was put back exactly as before."
  fi
  ok "AdGuard updated (backup: $AGH_YAML.cleartube-backup)"
else
  systemctl restart AdGuardHome; ok "AdGuard already set up"
fi

# ── 7. the filter service ───────────────────────────────────────
say "Starting the filter"
cat > /etc/systemd/system/cleartube-filter.service <<EOF
[Unit]
Description=ClearTube: YouTube ad filter for the VPN
After=network-online.target wg-quick@$WG_NIC.service cleartube-ipset.service AdGuardHome.service
Requires=wg-quick@$WG_NIC.service cleartube-ipset.service

[Service]
User=$SVC_USER
Group=$SVC_USER
ExecStart=$APP/venv/bin/mitmdump --mode transparent --listen-host $WG_IP --listen-port $PORT \\
  --set confdir=$DATA --allow-hosts '(^|[.])youtube[.]com:[0-9]+\$\$' \\
  --set upstream_cert=false --set connection_strategy=lazy \\
  --set termlog_verbosity=warn --set flow_detail=0 -s $APP/strip_ads.py
# firewall rules exist only while the filter runs → if it ever stops, traffic goes direct
ExecStartPost=+$APP/firewall.sh add
ExecStopPost=+$APP/firewall.sh del
Restart=always
RestartSec=2
MemoryMax=350M
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable cleartube-filter.service >/dev/null 2>&1
systemctl restart cleartube-filter.service
sleep 4
systemctl is-active -q cleartube-filter || { journalctl -u cleartube-filter -n 30 --no-pager; die "The filter didn't start (log above)."; }
ok "filter running on $WG_IP:$PORT"

# ── 8. self-check ───────────────────────────────────────────────
say "Self-check"
dig +short @"$WG_IP" m.youtube.com >/dev/null 2>&1 || true
sleep 1
N=$(ipset list "$IPSET" 2>/dev/null | sed -n '/Members:/,$p' | grep -c '^[0-9]' || true)
if [ "${N:-0}" -gt 0 ]; then ok "AdGuard is adding YouTube addresses ($N so far)"
else printf '  \033[33m!\033[0m no YouTube addresses yet — they appear once your phone looks up YouTube\n'; fi
"$APP/firewall.sh" check && ok "firewall rules in place"

cat <<EOF

────────────────────────────────────────────────────────────
 ✅ Server part done.  Now the PHONE (VPN must be ON):

   1. On this server run:   sudo cleartube-filter cert
   2. On the iPhone open:   http://$WG_IP:8099
      → tap the certificate → Allow → Close
   3. Settings → "Profile Downloaded" → Install → Install
   4. Settings → General → About → Certificate Trust Settings
      → turn ON "ClearTube YouTube Filter" → Continue
   5. Turn the VPN off and on once, then open YouTube.

 Commands:  sudo cleartube-filter status | on | off | logs | uninstall
────────────────────────────────────────────────────────────
EOF
