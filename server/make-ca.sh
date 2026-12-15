#!/usr/bin/env bash
# ClearTube server filter — create the certificate the phone trusts.
#   make-ca.sh            create one if none exists
#   make-ca.sh --rotate   replace it (old one is archived; every phone must install the new one)
# The SECRET part never leaves $DATA and is readable only by the 'ctfilter' user.
set -euo pipefail
DATA=/var/lib/cleartube-filter
SVC_USER=ctfilter

if [ -f "$DATA/mitmproxy-ca.pem" ] && [ "${1:-}" != "--rotate" ]; then
  echo "keeping existing certificate"
else
  if [ -f "$DATA/mitmproxy-ca.pem" ]; then
    ARCH="$DATA/old-$(date +%Y%m%d-%H%M%S)"; install -d -m 700 -o "$SVC_USER" -g "$SVC_USER" "$ARCH"
    mv "$DATA"/mitmproxy-ca*.pem "$ARCH"/ 2>/dev/null || true
    rm -f "$DATA"/mitmproxy-ca.p12 "$DATA"/mitmproxy-ca-cert.cer "$DATA"/mitmproxy-ca-cert.p12 "$DATA"/mitmproxy-dhparam.pem
    echo "old certificate archived in $ARCH"
  fi
  umask 077
  TMP=$(mktemp -d)
  openssl req -x509 -new -newkey rsa:2048 -nodes -days 825 \
    -keyout "$TMP/ca.key" -out "$TMP/ca.crt" \
    -subj "/CN=ClearTube YouTube Filter $(date +%Y-%m-%d)/O=ClearTube" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;DNS:youtube.com" \
    -addext "subjectKeyIdentifier=hash" 2>/dev/null
  cat "$TMP/ca.key" "$TMP/ca.crt" > "$DATA/mitmproxy-ca.pem"
  cp "$TMP/ca.crt" "$DATA/mitmproxy-ca-cert.pem"
  shred -u "$TMP/ca.key" 2>/dev/null || rm -f "$TMP/ca.key"
  rm -rf "$TMP"
  echo "new certificate created"
fi
chown "$SVC_USER:$SVC_USER" "$DATA/mitmproxy-ca.pem" "$DATA/mitmproxy-ca-cert.pem"
chmod 600 "$DATA/mitmproxy-ca.pem"
chmod 644 "$DATA/mitmproxy-ca-cert.pem"
install -d -m 755 -o "$SVC_USER" -g "$SVC_USER" "$DATA/public"
openssl x509 -in "$DATA/mitmproxy-ca-cert.pem" -outform der -out "$DATA/public/cleartube-ca.cer"
chmod 644 "$DATA/public/cleartube-ca.cer"
