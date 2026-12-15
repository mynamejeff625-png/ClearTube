"""
Tiny one-time web page that hands the PUBLIC ClearTube certificate to
your iPhone over the VPN. Only reachable inside the VPN, and only
while `sudo cleartube-filter cert` is running. (The secret key is
never served — only the public certificate file.)
"""
import http.server
import sys

HOST, PORT = sys.argv[1], int(sys.argv[2])
CERT = "/var/lib/cleartube-filter/public/cleartube-ca.cer"

PAGE = b"""<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>ClearTube certificate</title>
<body style="font:17px -apple-system,sans-serif;background:#111;color:#eee;padding:24px;max-width:480px;margin:auto">
<h2>ClearTube certificate</h2>
<p><a href="/cleartube-ca.cer" style="display:block;background:#eee;color:#111;padding:14px;border-radius:12px;text-align:center;font-weight:600;text-decoration:none">Download certificate</a></p>
<ol><li>Tap <b>Allow</b>, then <b>Close</b>.</li>
<li>Settings &rarr; <b>Profile Downloaded</b> &rarr; Install.</li>
<li>Settings &rarr; General &rarr; About &rarr; <b>Certificate Trust Settings</b> &rarr; turn on <b>ClearTube YouTube Filter</b>.</li></ol>
<p style="color:#999">This certificate only works for youtube.com addresses. Remove it any time: Settings &rarr; General &rarr; VPN &amp; Device Management.</p>
"""


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/cleartube-ca.cer":
            with open(CERT, "rb") as f:
                body = f.read()
            ctype = "application/x-x509-ca-cert"
        else:
            body, ctype = PAGE, "text/html; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        print("  📱 phone downloaded:", self.path, flush=True)

    def log_message(self, *args):
        pass


http.server.HTTPServer((HOST, PORT), Handler).serve_forever()
