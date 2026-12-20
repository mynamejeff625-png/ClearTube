"""
ClearTube server filter — mitmproxy addon.

YouTube tells the player WHEN to show ads inside its responses
(the "player response"). This removes that ad schedule before the
page reaches the phone, so the player never plays an ad.

  YouTube ──player response + ad schedule──► [this filter] ──player response──► iPhone

Only YouTube page/API responses are touched (the installer makes sure
nothing else is ever opened). Video streams are never touched.

SAFETY RULES
  • If anything in here goes wrong, the ORIGINAL response is passed on
    untouched (you may see an ad, but YouTube never breaks because of us).
  • Every YouTube success/failure is written to health.json; the guard
    (guard.py) reads it and switches the filter out of the way if
    YouTube starts failing through it.
"""

import json
import logging
import os
import time

# Keys inside YouTube's player response that schedule ads
AD_KEYS = ("adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams")

# What each removed value is replaced with (same type, but empty)
_EMPTY = {list: "[]", dict: "{}", str: '""'}

_decoder = json.JSONDecoder()


def strip(text):
    """Return (new_text, number_of_ad_entries_removed).

    Works on plain JSON (the /youtubei/v1/player API) AND on HTML pages
    that embed the player response, because it only looks for the
    "key": value pairs and swaps each value for an empty one.
    """
    removed = 0
    for key in AD_KEYS:
        needle = '"%s":' % key
        pos = 0
        while True:
            i = text.find(needle, pos)
            if i < 0:
                break
            j = i + len(needle)
            while j < len(text) and text[j] in " \t\r\n":
                j += 1
            try:
                value, end = _decoder.raw_decode(text, j)
            except ValueError:
                pos = j
                continue
            empty = _EMPTY.get(type(value))
            if empty is None or text[j:end] == empty:
                pos = end
                continue
            text = text[:j] + empty + text[end:]
            removed += 1
            pos = j + len(empty)
    return text, removed


# Only these response types can contain the player response
_TEXT_TYPES = ("application/json", "text/html", "text/javascript", "application/javascript")


def is_youtube(host):
    host = (host or "").lower().rstrip(".")
    return host == "youtube.com" or host.endswith(".youtube.com")


class Health:
    """Rolling 2-minute count of YouTube successes and failures → health.json"""

    WINDOW = 120
    WRITE_EVERY = 5

    def __init__(self, path):
        self.path = path
        self.ok, self.fail = [], []
        self.last_error, self.last_ok, self.last_fail = "", 0.0, 0.0
        self.stripped_total = 0
        self.untrusted = {}     # device IP → when it rejected the certificate
        self.ok_by_ip = {}      # device IP → last time YouTube worked THROUGH the filter (= it trusts the certificate)
        self.last_write = 0.0

    def untrusting(self, ip, now=None):
        """A device on the VPN rejected the ClearTube certificate (not installed / not trusted)."""
        now = now or time.time()
        self.untrusted[ip] = now
        self.write(now, force=True)

    def record(self, ok, error="", stripped=0, now=None, ip=None):
        now = now or time.time()
        if ok:
            self.ok.append(now)
            self.last_ok = now
            if ip:
                first = ip not in self.ok_by_ip
                self.ok_by_ip[ip] = now
                if first:
                    self.write(now, force=True)
        else:
            self.fail.append(now)
            self.last_fail = now
            self.last_error = str(error)[:200]
        self.stripped_total += stripped
        self.write(now, force=not ok)  # failures are written immediately

    def snapshot(self, now):
        cutoff = now - self.WINDOW
        self.ok = [t for t in self.ok if t > cutoff][-2000:]
        self.fail = [t for t in self.fail if t > cutoff][-2000:]
        return {
            "updated": now, "ok_2min": len(self.ok), "fail_2min": len(self.fail),
            "ok_times": self.ok[-200:], "fail_times": self.fail[-50:],
            "last_ok": self.last_ok, "last_fail": self.last_fail, "last_error": self.last_error,
            "stripped_total": self.stripped_total,
            "untrusted_clients": {ip: t for ip, t in self.untrusted.items() if now - t < 86400},
            "ok_by_ip": {ip: t for ip, t in self.ok_by_ip.items() if now - t < 7 * 86400},
        }

    def write(self, now, force=False):
        if not force and now - self.last_write < self.WRITE_EVERY:
            return
        self.last_write = now
        try:
            tmp = self.path + ".tmp"
            with open(tmp, "w") as f:
                json.dump(self.snapshot(now), f)
            os.replace(tmp, self.path)
        except OSError:
            pass  # health is best-effort; never break traffic over it


class StripYouTubeAds:
    def __init__(self, health_path=None):
        self.total = 0
        self.health = Health(health_path or os.environ.get(
            "CT_HEALTH_FILE", "/var/lib/cleartube-filter/health.json"))

    # Connect to YouTube BY NAME, not to whatever address the phone picked.
    # (v1 bug: the phone sometimes picks a Google address that doesn't serve
    #  YouTube's certificate → "502 Bad Gateway: hostname mismatch".)
    def tls_clienthello(self, data):
        try:
            sni = data.client_hello.sni
            if not is_youtube(sni):
                return
            server = data.context.server
            port = server.address[1] if server.address else 443
            server.address = (sni, port)
            server.sni = sni
        except Exception as e:  # fall back to mitmproxy's default behaviour
            logging.warning("tls_clienthello skipped: %s" % e)

    def tls_failed_server(self, data):
        s = data.context.server
        if is_youtube(s.sni):
            self.health.record(False, "TLS: %s" % s.error)
            logging.warning("YouTube connection failed: %s (site %s via %s)" % (s.error, s.sni, s.address))

    # A device that doesn't trust the certificate can't load YouTube through
    # the filter. Report it so the guard sends THAT device direct.
    _DISTRUST = ("unknown ca", "bad certificate", "certificate unknown", "does not trust")

    def tls_failed_client(self, data):
        try:
            client = data.context.client
            err = str(client.error or "").lower()
            if is_youtube(client.sni) and any(k in err for k in self._DISTRUST):
                self.health.untrusting(client.peername[0])
                logging.warning("device %s doesn't trust the ClearTube certificate — guard will send it direct"
                                % client.peername[0])
        except Exception:
            pass

    def error(self, flow):
        if flow.request and is_youtube(flow.request.pretty_host):
            self.health.record(False, "request: %s" % (flow.error.msg if flow.error else "unknown"))

    def response(self, flow):
        try:
            self._response(flow)
        except Exception as e:  # never break YouTube: pass the original on
            logging.warning("filter error, passed response through unchanged: %s" % e)

    def _response(self, flow):
        host = flow.request.pretty_host
        if not is_youtube(host):
            return
        if flow.response.status_code >= 500:
            self.health.record(False, "YouTube answered %d" % flow.response.status_code)
            return
        stripped = 0
        ctype = flow.response.headers.get("content-type", "")
        if ctype.startswith(_TEXT_TYPES):
            text = flow.response.get_text(strict=False)
            if text and any(k in text for k in AD_KEYS):
                new_text, stripped = strip(text)
                if stripped:
                    flow.response.set_text(new_text)
                    self.total += stripped
                    logging.warning("stripped %d ad entr%s from %s%s (total %d)" % (
                        stripped, "y" if stripped == 1 else "ies", host,
                        flow.request.path.split("?")[0], self.total))
        ip = flow.client_conn.peername[0] if flow.client_conn and flow.client_conn.peername else None
        self.health.record(True, stripped=stripped, ip=ip)


addons = [StripYouTubeAds()]
