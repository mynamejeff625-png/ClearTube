#!/usr/bin/env python3
"""
ClearTube server filter — PHONE CONTROL PAGE  (http://10.66.66.1:8098)

  • shows if the filter is working
  • Bypass / Resume buttons (one tap, no PC needed)
  • the "something's wrong" fix guide
  • the PUBLIC certificate download (never the secret key)

Security: listens ONLY on the VPN address (only your WireGuard devices
can reach it), runs as the locked-down 'ctfilter' user, and every
button press needs a secret token that only this page knows — so a
random website can't press the buttons for you. It can't change
anything except "filter on / bypass".
"""
import html
import json
import os
import secrets
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

HOST, PORT = sys.argv[1], int(sys.argv[2])
DATA = os.environ.get("CT_DATA", "/var/lib/cleartube-filter")
CERT = os.path.join(DATA, "public", "cleartube-ca.cer")
TOKEN = secrets.token_urlsafe(24)          # new every restart
ALLOWED_HOST = "%s:%d" % (HOST, PORT)
ALLOWED_ORIGIN = "http://" + ALLOWED_HOST


def load(name, default):
    try:
        with open(os.path.join(DATA, name)) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def ago(t):
    if not t:
        return "never"
    s = int(time.time() - t)
    return "%ds ago" % s if s < 120 else "%d min ago" % (s // 60) if s < 7200 else "%d h ago" % (s // 3600)


BADGE = {
    "on": ("#1f9d55", "🟢 Filtering YouTube", "Ads are being removed."),
    "bypass-manual": ("#b7791f", "🟡 Bypassed (by you)", "YouTube goes direct. Ads are back. Tap Resume to filter again."),
    "bypass-auto": ("#b7791f", "🟡 Auto-bypassed", "YouTube was failing through the filter, so it was moved out of the way."),
    "bypass-gave-up": ("#c53030", "🟠 Paused after repeated failures", "Tap Resume to try again. If it keeps happening, see the fix guide below."),
    "stopped": ("#c53030", "🔴 Filter stopped", "YouTube goes direct. On the PC: ssh wavegrab, then sudo cleartube-filter on"),
}

GUIDE = """
<h3>Something's wrong? Find your symptom</h3>
<table>
<tr><th>What you see</th><th>Do this</th></tr>
<tr><td>YouTube won't load, <b>502 Bad Gateway</b>, spinning</td><td>Tap <b>Bypass</b> above → reload YouTube. The guard usually does this by itself within 30 s.</td></tr>
<tr><td><b>"Not secure"</b> / certificate warning on YouTube</td><td>Settings → General → About → Certificate Trust Settings → turn ON ClearTube. Missing? Re-download it below, then tap Resume. (Until then the guard sends this device direct within ~30 s.)</td></tr>
<tr><td><b>Ads are back</b></td><td>1. Top badge 🟡/🔴 → tap Resume. 2. "This device" not ✓ → follow what it says. 3. All ✓ but ads → YouTube changed something: on the PC run <code>sudo cleartube-filter update</code> and send Claude the <code>doctor</code> output.</td></tr>
<tr><td><b>This page won't load</b></td><td>Is the VPN on? If yes, the server may be down → turn the VPN <b>off</b> (YouTube works normally, with ads) and check later.</td></tr>
<tr><td><b>Every site</b> is broken, not just YouTube</td><td>Not ClearTube (it only touches YouTube). Turn the VPN off; it's the VPN/AdGuard — see the VPN guide.</td></tr>
<tr><td>Lost phone / think the server was hacked</td><td>On the PC: <code>sudo cleartube-filter new-cert</code>, and remove the old certificate profile on every device.</td></tr>
</table>
<p class=dim>Emergency on the PC: <code>ssh wavegrab</code> → <code>sudo cleartube-filter off</code> (YouTube direct instantly). <code>sudo cleartube-filter doctor</code> finds the problem and prints the fix.</p>
"""

CSS = """body{font:16px -apple-system,system-ui,sans-serif;background:#111;color:#eee;margin:0 auto;max-width:520px;padding:18px}
.badge{border-radius:14px;padding:14px 16px;margin:10px 0}.badge b{font-size:19px}
.row{display:flex;gap:10px;margin:14px 0}.row form{flex:1}
button,.btn{width:100%;font:600 16px -apple-system,sans-serif;padding:14px;border-radius:12px;border:0;background:#eee;color:#111;text-decoration:none;display:block;text-align:center}
button.sec{background:#333;color:#eee}table{border-collapse:collapse;width:100%;font-size:14px}
td,th{border-top:1px solid #333;padding:8px 6px;text-align:left;vertical-align:top}th{color:#999;font-weight:500}
code{background:#222;padding:1px 5px;border-radius:5px;font-size:13px}.dim{color:#999;font-size:14px}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}.stats div{background:#1b1b1b;border-radius:10px;padding:10px}
.stats span{display:block;color:#999;font-size:13px}"""


def skipped_html(g):
    devs = g.get("skipped_devices") or []
    if not devs:
        return ""
    return ('<div class=badge style="background:#2d3748"><b>⚠️ %s</b><br>%s doesn\'t trust the ClearTube certificate, so its '
            'YouTube goes direct (with ads) instead of breaking. Fix: on that device tap <b>Download certificate</b> '
            'below, install + trust it, then tap <b>Resume</b>.</div>'
            % ("This device" if len(devs) == 1 else "%d devices" % len(devs), html.escape(", ".join(devs))))


def this_device_html(ip, g, h):
    ip = ip or "?"
    if ip in (g.get("skipped_devices") or []):
        return ('<div class=badge style="background:#c53030"><b>✗ This device (%s): YouTube goes DIRECT</b><br>'
                'It rejected the certificate, so ads will show here. Install + trust the certificate below, then tap Resume.</div>'
                % html.escape(ip))
    last = (h.get("ok_by_ip") or {}).get(ip)
    if last:
        return ('<div class=badge style="background:#22543d"><b>✓ This device (%s) is filtered</b><br>'
                'Last ad-free YouTube load: %s.</div>' % (html.escape(ip), ago(last)))
    return ('<div class=badge style="background:#2d3748"><b>? This device (%s)</b><br>Hasn\'t loaded YouTube through the filter yet. '
            'Open m.youtube.com, then come back. If it never turns ✓: is the certificate trusted? On LTE, is the VPN on?</div>'
            % html.escape(ip))


def page(client_ip=None):
    g = load("guard.json", {})
    h = load("health.json", {})
    mode = g.get("mode", "stopped") if time.time() - g.get("checked", 0) < 180 else "stopped"
    color, title, text = BADGE.get(mode, BADGE["stopped"])
    reason = html.escape(g.get("reason", ""))
    err = html.escape(h.get("last_error", "") or g.get("last_trip_error", "") or "none")
    filtering = mode == "on"
    btn = ('<form method=post action=/bypass><input type=hidden name=t value="%s"><button class=sec>Bypass</button></form>' % TOKEN
           if filtering else
           '<form method=post action=/resume><input type=hidden name=t value="%s"><button>Resume filtering</button></form>' % TOKEN)
    return """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<meta http-equiv=refresh content=20><title>ClearTube</title><style>%s</style>
<h2 style="margin:4px 0">ClearTube</h2>
<div class=badge style="background:%s"><b>%s</b><br>%s<br><small>%s</small></div>
%s
<div class=row>%s</div>
<div class=stats>
<div><span>Ad lists removed (since start)</span>%d</div>
<div><span>YouTube OK / failed (2 min)</span>%d / %d</div>
<div><span>Last OK</span>%s</div><div><span>Last failure</span>%s</div>
</div>
<p class=dim>Last error: %s</p>
%s
%s
<h3>Certificate</h3>
<a class=btn href=/cleartube-ca.cer>Download certificate (public part only)</a>
<p class=dim>Only needed for a new or reset device. Page refreshes every 20 s.</p>""" % (
        CSS, color, title, text, reason, this_device_html(client_ip, g, h), btn,
        h.get("stripped_total", 0), h.get("ok_2min", 0), h.get("fail_2min", 0),
        ago(h.get("last_ok")), ago(h.get("last_fail")), err, skipped_html(g), GUIDE)


class Handler(BaseHTTPRequestHandler):
    server_version = "ClearTube"
    sys_version = ""

    def _send(self, code, body, ctype="text/html; charset=utf-8", extra=None):
        body = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _host_ok(self):
        # blocks "DNS rebinding" tricks: only the real VPN address is accepted
        return self.headers.get("Host", "") == ALLOWED_HOST

    def do_GET(self):
        if not self._host_ok():
            return self._send(403, "wrong host")
        if self.path == "/cleartube-ca.cer":
            try:
                with open(CERT, "rb") as f:
                    return self._send(200, f.read(), "application/x-x509-ca-cert")
            except OSError:
                return self._send(404, "certificate not found")
        if self.path == "/status.json":
            return self._send(200, json.dumps({"guard": load("guard.json", {}), "health": load("health.json", {})}),
                              "application/json")
        return self._send(200, page(self.client_address[0]))

    def do_POST(self):
        if not self._host_ok():
            return self._send(403, "wrong host")
        origin = self.headers.get("Origin")
        if origin is not None and origin != ALLOWED_ORIGIN:
            return self._send(403, "wrong origin")
        n = min(int(self.headers.get("Content-Length", "0") or 0), 4096)
        form = parse_qs(self.rfile.read(n).decode("utf-8", "replace"))
        if not secrets.compare_digest(form.get("t", [""])[0], TOKEN):
            return self._send(403, "expired page — go back and reload")
        if self.path not in ("/bypass", "/resume"):
            return self._send(404, "not found")
        mode = "bypass" if self.path == "/bypass" else "on"
        tmp = os.path.join(DATA, "control.json.tmp")
        with open(tmp, "w") as f:
            json.dump({"mode": mode, "at": time.time()}, f)
        os.replace(tmp, os.path.join(DATA, "control.json"))   # the guard reacts within a second
        time.sleep(1.5)
        return self._send(303, "", extra={"Location": "/"})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
