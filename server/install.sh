#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# ClearTube server filter — installer (safe to run again = update)
#
# Removes YouTube's ad schedule on your WireGuard VPN server, so ads
# are gone in Safari AND in Home Screen web apps (anything on the VPN).
#
#   iPhone ─VPN─► server ─┬─ YouTube page/API ─► filter (strip_ads.py) ─► YouTube
#                         └─ everything else  ─► straight out, never opened
#
#   guard.py  every 30 s: YouTube failing through the filter? → send it direct
#   control   http://10.66.66.1:8098 on the phone: status, Bypass/Resume, fix guide
#
# Run on the server:
#   curl -fsSL https://raw.githubusercontent.com/mynamejeff625-png/ClearTube/main/server/install.sh | sudo bash
# Undo everything:  sudo cleartube-filter uninstall
# ─────────────────────────────────────────────────────────────────
set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/mynamejeff625-png/ClearTube/main/server"
APP=/opt/cleartube-filter
DATA=/var/lib/cleartube-filter
ETC=/etc/cleartube-filter
SVC_USER=ctfilter
PORT=8443
CONTROL_PORT=8098
IPSET=ytfilter
AGH_YAML=/opt/AdGuardHome/AdGuardHome.yaml
YT_DOMAINS="youtube.com,m.youtube.com,www.youtube.com"

say()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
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
for p in $PORT $CONTROL_PORT; do
  if ss -ltnH "( sport = :$p )" | grep -q . && ! systemctl is-active -q cleartube-filter cleartube-control 2>/dev/null; then
    ss -ltnpH "( sport = :$p )" | grep -q -e mitmdump -e control.py || die "Port $p is already used by another program."
  fi
done
ok "ports $PORT and $CONTROL_PORT available"

# ── 1. packages ─────────────────────────────────────────────────
say "Installing packages"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
apt-get update -qq
apt-get install -y -qq ipset python3-venv dnsutils openssl curl unattended-upgrades >/dev/null
ok "packages ready"

# ── 2. user + folders ───────────────────────────────────────────
say "Creating a locked-down service user and folders"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin "$SVC_USER"
install -d -m 755 "$APP" "$ETC"
install -d -m 700 -o "$SVC_USER" -g "$SVC_USER" "$DATA"
[ -f "$DATA/control.json" ] || { echo '{"mode": "on", "at": 0}' > "$DATA/control.json"; chown "$SVC_USER:$SVC_USER" "$DATA/control.json"; }
ok "user '$SVC_USER' (no login), $DATA private to it"

# ── 3. mitmproxy ────────────────────────────────────────────────
say "Installing mitmproxy (this takes a minute)"
[ -x "$APP/venv/bin/mitmdump" ] || python3 -m venv "$APP/venv"
"$APP/venv/bin/pip" install -q --upgrade pip >/dev/null
"$APP/venv/bin/pip" install -q --upgrade "mitmproxy>=12,<13" >/dev/null
ok "$("$APP/venv/bin/mitmdump" --version | head -1)"

# ── 4. ClearTube files ──────────────────────────────────────────
say "Downloading ClearTube filter files"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo /nonexistent)"
fetch() { # fetch <name> <dest> <mode>
  if [ -f "$HERE/$1" ] && [ -f "$HERE/guard.py" ]; then install -m "$3" "$HERE/$1" "$2"
  else curl -fsSL "$REPO_RAW/$1" -o "$2.tmp" && install -m "$3" "$2.tmp" "$2" && rm -f "$2.tmp"; fi
}
fetch strip_ads.py     "$APP/strip_ads.py"             644
fetch firewall.sh      "$APP/firewall.sh"              755
fetch guard.py         "$APP/guard.py"                 755
fetch control.py       "$APP/control.py"               644
fetch make-ca.sh       "$APP/make-ca.sh"               755
fetch cleartube-filter /usr/local/bin/cleartube-filter 755
rm -f "$APP/certserver.py"   # replaced by the control page
cat > "$APP/env" <<EOF
WG_NIC=$WG_NIC
WG_IP=$WG_IP
PORT=$PORT
CONTROL_PORT=$CONTROL_PORT
IPSET=$IPSET
EOF
chmod 644 "$APP/env"
chown -R root:root "$APP"
ok "filter, guard, control page and 'cleartube-filter' command installed (owned by root, read-only to the filter)"

# ── 5. certificate (YouTube-only) ───────────────────────────────
say "Certificate"
"$APP/make-ca.sh" | sed 's/^/  ✓ /'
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
ExecStart=/sbin/ipset -exist create ytskip hash:ip family inet timeout 86400
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now cleartube-ipset.service >/dev/null 2>&1
ok "address list '$IPSET' ready"

# AdGuard changes (made together, rolled back automatically if AdGuard won't start):
#  • ipset_file    → AdGuard tells ClearTube which addresses are YouTube's
#  • aaaa_disabled → no IPv6 answers. The VPN only carries IPv4, so on LTE the
#                    phone would otherwise reach YouTube over IPv6 AROUND the VPN
#                    (no filter, no AdGuard) → ads come back.
NEED_IPSET=0; NEED_AAAA=0
[ "$CUR_IPSET_FILE" != "$ETC/ipset.conf" ] && NEED_IPSET=1
if grep -qE '^\s*aaaa_disabled:' "$AGH_YAML"; then
  grep -qE '^\s*aaaa_disabled:\s*true' "$AGH_YAML" || NEED_AAAA=1
else
  warn "this AdGuard version has no 'aaaa_disabled' setting — turn on 'Disable resolving of IPv6 addresses' in AdGuard → Settings → DNS settings"
fi
if [ $NEED_IPSET = 1 ] || [ $NEED_AAAA = 1 ]; then
  cp -a "$AGH_YAML" "$AGH_YAML.cleartube-backup"
  systemctl stop AdGuardHome
  [ $NEED_IPSET = 1 ] && sed -i -E "s|^(\s*)ipset_file:.*$|\1ipset_file: $ETC/ipset.conf|" "$AGH_YAML"
  [ $NEED_AAAA = 1 ] && sed -i -E "s|^(\s*)aaaa_disabled:.*$|\1aaaa_disabled: true|" "$AGH_YAML"
  if ! systemctl start AdGuardHome || ! sleep 3 || ! systemctl is-active -q AdGuardHome; then
    cp -a "$AGH_YAML.cleartube-backup" "$AGH_YAML"; systemctl start AdGuardHome || true
    die "AdGuard didn't like the change, so it was put back exactly as before."
  fi
  [ $NEED_IPSET = 1 ] && ok "AdGuard now shares YouTube's addresses with ClearTube"
  [ $NEED_AAAA = 1 ] && ok "AdGuard: IPv6 answers off (YouTube can't sneak around the VPN on LTE)"
  ok "backup of AdGuard's old settings: $AGH_YAML.cleartube-backup"
else
  ok "AdGuard already set up (YouTube addresses shared, IPv6 answers off)"
fi

# ── 7. services (sandboxed) ─────────────────────────────────────
say "Installing services (locked down)"
HARDEN="NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
CapabilityBoundingSet=
AmbientCapabilities=
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
SystemCallArchitectures=native
UMask=0077
ReadWritePaths=$DATA"

cat > /etc/systemd/system/cleartube-filter.service <<EOF
[Unit]
Description=ClearTube: YouTube ad filter for the VPN
After=network-online.target wg-quick@$WG_NIC.service cleartube-ipset.service AdGuardHome.service
Requires=wg-quick@$WG_NIC.service cleartube-ipset.service

[Service]
User=$SVC_USER
Group=$SVC_USER
Environment=CT_HEALTH_FILE=$DATA/health.json
ExecStart=$APP/venv/bin/mitmdump --mode transparent --listen-host $WG_IP --listen-port $PORT \\
  --set confdir=$DATA --allow-hosts '(^|[.])youtube[.]com:[0-9]+\$\$' \\
  --set upstream_cert=false --set connection_strategy=lazy \\
  --set termlog_verbosity=warn --set flow_detail=0 -s $APP/strip_ads.py
# The guard adds the firewall rules (unless you/it decided to bypass).
# If the filter stops for ANY reason, the rules are removed → YouTube goes direct.
ExecStartPost=+/usr/bin/env CT_ASSUME_ACTIVE=1 /usr/bin/python3 $APP/guard.py
ExecStopPost=+$APP/firewall.sh del
Restart=always
RestartSec=3
MemoryMax=350M
$HARDEN

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/cleartube-guard.service <<EOF
[Unit]
Description=ClearTube: guard (moves the filter out of the way if YouTube fails through it)
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 $APP/guard.py
EOF

cat > /etc/systemd/system/cleartube-guard.timer <<EOF
[Unit]
Description=ClearTube: run the guard every 30 seconds
[Timer]
OnBootSec=1min
OnUnitActiveSec=30s
AccuracySec=5s
[Install]
WantedBy=timers.target
EOF

cat > /etc/systemd/system/cleartube-control.path <<EOF
[Unit]
Description=ClearTube: react instantly to Bypass/Resume
[Path]
PathChanged=$DATA/control.json
Unit=cleartube-guard.service
[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/cleartube-control.service <<EOF
[Unit]
Description=ClearTube: phone control page (VPN only)
After=wg-quick@$WG_NIC.service
Requires=wg-quick@$WG_NIC.service

[Service]
User=$SVC_USER
Group=$SVC_USER
Environment=CT_DATA=$DATA
ExecStart=/usr/bin/python3 $APP/control.py $WG_IP $CONTROL_PORT
ExecStartPost=+/bin/sh -c 'iptables -w -C INPUT -i $WG_NIC -p tcp -d $WG_IP --dport $CONTROL_PORT -m comment --comment cleartube-control -j ACCEPT 2>/dev/null || iptables -w -I INPUT -i $WG_NIC -p tcp -d $WG_IP --dport $CONTROL_PORT -m comment --comment cleartube-control -j ACCEPT'
ExecStopPost=+/bin/sh -c 'while iptables -w -D INPUT -i $WG_NIC -p tcp -d $WG_IP --dport $CONTROL_PORT -m comment --comment cleartube-control -j ACCEPT 2>/dev/null; do :; done'
Restart=always
RestartSec=3
MemoryMax=64M
$HARDEN

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable cleartube-filter.service cleartube-guard.timer cleartube-control.path cleartube-control.service >/dev/null 2>&1
systemctl restart cleartube-filter.service cleartube-control.service
systemctl restart cleartube-guard.timer cleartube-control.path
sleep 5
systemctl is-active -q cleartube-filter || { journalctl -u cleartube-filter -n 30 --no-pager; die "The filter didn't start (log above). YouTube still works directly."; }
ok "filter running on $WG_IP:$PORT"
systemctl is-active -q cleartube-control && ok "control page on http://$WG_IP:$CONTROL_PORT" || warn "control page didn't start (sudo cleartube-filter doctor)"
python3 "$APP/guard.py" >/dev/null && ok "guard active (checks every 30 s)"

# ── 8. server security basics ───────────────────────────────────
say "Server security check"
if sshd -T 2>/dev/null | grep -qi '^passwordauthentication no'; then ok "SSH: key-only login (passwords off)"
else warn "SSH allows passwords — run 'sudo cleartube-filter doctor' for the fix"; fi
if [ "$(apt-config dump APT::Periodic::Unattended-Upgrade 2>/dev/null | grep -o '"1"')" = '"1"' ]; then ok "automatic security updates: on"
else
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
  ok "automatic security updates: turned on"
fi

# ── 9. self-check ───────────────────────────────────────────────
say "Self-check"
dig +short @"$WG_IP" m.youtube.com >/dev/null 2>&1 || true
"/usr/local/bin/cleartube-filter" doctor || true

cat <<EOF

────────────────────────────────────────────────────────────
 ✅ Done.  On the iPhone (VPN on), bookmark the control page:

      http://$WG_IP:$CONTROL_PORT

   • status, Bypass / Resume, and the fix guide — no PC needed
   • first time only: Download certificate → Settings → Profile
     Downloaded → Install → General → About → Certificate Trust
     Settings → turn ON ClearTube

 If YouTube fails through the filter, the guard sends it direct
 within ~30 s on its own (ads come back, nothing breaks).

 Commands:  sudo cleartube-filter doctor | on | off | bypass | resume
                                  logs | update | new-cert | uninstall
────────────────────────────────────────────────────────────
EOF
