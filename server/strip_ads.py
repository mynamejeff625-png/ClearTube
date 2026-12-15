"""
ClearTube server filter — mitmproxy addon.

YouTube tells the player WHEN to show ads inside its responses
(the "player response"). This removes that ad schedule before the
page reaches the phone, so the player never plays an ad.

  YouTube ──player response + ad schedule──► [this filter] ──player response──► iPhone

Only YouTube page/API responses are touched (the installer makes sure
nothing else is ever opened). Video streams are never touched.
"""

import json
import logging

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


class StripYouTubeAds:
    def __init__(self):
        self.total = 0

    # Connect to YouTube BY NAME, not to whatever address the phone picked.
    # (v1 bug: the phone sometimes picks a Google address that doesn't serve
    #  YouTube's certificate → "502 Bad Gateway: hostname mismatch".)
    def tls_clienthello(self, data):
        sni = data.client_hello.sni
        if not is_youtube(sni):
            return
        server = data.context.server
        port = server.address[1] if server.address else 443
        server.address = (sni, port)
        server.sni = sni

    def tls_failed_server(self, data):
        s = data.context.server
        logging.warning("YouTube connection failed: %s (site %s via %s)" % (s.error, s.sni, s.address))

    def response(self, flow):
        host = flow.request.pretty_host
        if not is_youtube(host):
            return
        ctype = flow.response.headers.get("content-type", "")
        if not ctype.startswith(_TEXT_TYPES):
            return
        try:
            text = flow.response.get_text(strict=False)
        except Exception:
            return
        if not text or not any(k in text for k in AD_KEYS):
            return
        new_text, n = strip(text)
        if n:
            flow.response.set_text(new_text)
            self.total += n
            # warning level so it shows in the log even with quiet logging
            logging.warning("stripped %d ad entr%s from %s%s (total %d)" % (
                n, "y" if n == 1 else "ies", host, flow.request.path.split("?")[0], self.total))


addons = [StripYouTubeAds()]
