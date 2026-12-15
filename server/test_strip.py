"""Tests for the server ad filter. Run: python3 server/test_strip.py"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
from strip_ads import strip  # noqa: E402

failed = 0


def check(ok, msg):
    global failed
    print(("PASS  " if ok else "FAIL  ") + msg)
    if not ok:
        failed += 1


# 1. API response (what the phone site fetches for every video)
api = {
    "responseContext": {"x": 1},
    "playabilityStatus": {"status": "OK"},
    "streamingData": {"formats": [{"itag": 18, "url": "https://rr1.googlevideo.com/x"}]},
    "adPlacements": [{"adPlacementRenderer": {"config": {"kind": "AD_PLACEMENT_KIND_START"}}},
                     {"adPlacementRenderer": {"config": {"kind": "AD_PLACEMENT_KIND_MILLISECONDS"}}}],
    "playerAds": [{"playerLegacyDesktopWatchAdsRenderer": {"gutParams": {"tag": "x"}}}],
    "adSlots": [{"adSlotRenderer": {"adSlotMetadata": {"slotType": "SLOT_TYPE_PLAYER_BYTES"}}}],
    "adBreakHeartbeatParams": "Q0FB",
    "videoDetails": {"videoId": "abc", "title": "do you hear me? (2000s intelligent dnb)", "lengthSeconds": "3771"},
}
out, n = strip(json.dumps(api))
data = json.loads(out)
check(n == 4, f"removes all 4 ad schedules from the API response (removed {n})")
check(data["adPlacements"] == [] and data["playerAds"] == [] and data["adSlots"] == [], "ad lists are now empty")
check(data["adBreakHeartbeatParams"] == "", "ad heartbeat cleared")
check(data["streamingData"] == api["streamingData"], "video stream links untouched")
check(data["videoDetails"] == api["videoDetails"], "video title/length untouched")

# 2. Same thing with no spaces (how YouTube actually sends it)
out2, n2 = strip(json.dumps(api, separators=(",", ":")))
check(n2 == 4 and json.loads(out2)["adPlacements"] == [], "works on compact JSON")

# 3. HTML page that embeds the player response
html = ('<html><script>var ytInitialPlayerResponse = '
        + json.dumps(api) + ';var meta = 1;</script><p>"adPlacements" mentioned in text</p></html>')
out3, n3 = strip(html)
start = out3.index("= ") + 2
embedded, _ = json.JSONDecoder().raw_decode(out3, start)
check(n3 == 4, f"removes ads from a watch page's embedded player response (removed {n3})")
check(embedded["adPlacements"] == [] and embedded["videoDetails"]["videoId"] == "abc", "page JSON still valid")
check(";var meta = 1;" in out3 and "mentioned in text" in out3, "rest of the page untouched")

# 4. Nested (e.g. /next response carrying a playerResponse inside)
nested = {"playerResponse": api, "contents": {"adSlots": [{"a": 1}]}}
out4, n4 = strip(json.dumps(nested))
d4 = json.loads(out4)
check(n4 == 5 and d4["playerResponse"]["adPlacements"] == [] and d4["contents"]["adSlots"] == [],
      f"handles ads nested deeper in the response (removed {n4})")

# 5. Nothing to do
plain = json.dumps({"videoDetails": {"videoId": "x"}, "adPlacements": []})
out5, n5 = strip(plain)
check(n5 == 0 and out5 == plain, "leaves already-empty / ad-free responses exactly as they were")

# 6. Garbage after the key doesn't crash it
out6, n6 = strip('{"adPlacements": <broken')
check(n6 == 0, "broken data is left alone, no crash")

if failed:
    print(f"\n{failed} test(s) failed")
    sys.exit(1)
print("\nAll server filter tests passed")
