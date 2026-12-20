#!/usr/bin/env python3
"""
ClearTube server filter — the GUARD (runs as root every 30 s, and
instantly when you press Bypass/Resume on the phone page).

It decides ONE thing: should YouTube traffic go through the filter
right now? Then it makes the firewall match.

  filter stopped?                         → direct (no rules)
  you pressed Bypass?                     → direct
  YouTube failing through the filter?     → direct for 10 min (auto fail-safe)
  that happened 3× in an hour?            → direct until you press Resume
  otherwise                               → through the filter

"Direct" = YouTube works exactly like without ClearTube (ads come back).
The guard never blocks anything; it only ever removes the filter
from the path. Everything it does is logged (journalctl -t cleartube-guard).
"""
import json
import os
import pwd
import subprocess
import sys
import time

DATA = os.environ.get("CT_DATA", "/var/lib/cleartube-filter")
RUN = os.environ.get("CT_RUN", "/run/cleartube")
FIREWALL = os.environ.get("CT_FIREWALL", "/opt/cleartube-filter/firewall.sh")
SERVICE = "cleartube-filter"
SVC_USER = "ctfilter"
SKIP_SET = "ytskip"      # devices that don't trust the certificate → always direct

TRIP_FAILS = 3          # failures in 2 min (and more failures than successes) → trip
BYPASS_SECS = 600       # auto-bypass length
MAX_TRIPS = 3           # trips within TRIP_WINDOW → give up until Resume
TRIP_WINDOW = 3600
HEALTH_STALE = 120      # health older than this = no recent YouTube traffic


def log(msg):
    print(msg, flush=True)
    try:
        subprocess.run(["logger", "-t", "cleartube-guard", msg], check=False, timeout=5)
    except Exception:
        pass


def load(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save(path, obj, owner=None):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, indent=1)
    if owner:
        try:
            pw = pwd.getpwnam(owner)
            os.chown(tmp, pw.pw_uid, pw.pw_gid)
        except (KeyError, PermissionError):
            pass
    os.replace(tmp, path)


def service_running():
    if os.environ.get("CT_ASSUME_ACTIVE"):
        return True
    try:
        out = subprocess.run(["systemctl", "show", "-p", "ActiveState", "--value", SERVICE],
                             capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:
        return False
    return out in ("active", "activating", "reloading")


def firewall(action):
    return subprocess.run([FIREWALL, action], capture_output=True, timeout=30).returncode == 0


SKIP_SECS = 1800        # a device without the certificate goes direct for 30 min, then is re-checked
TRUST_PROOF_SECS = 7 * 86400


def skipped_devices(now, state, health):
    """Devices that rejected the certificate recently (and not cleared by Resume).

    A device that has loaded YouTube THROUGH the filter in the last 7 days
    obviously has the certificate — if something on it still rejects it,
    that's an app with its own security pinning (e.g. the real YouTube app),
    not a missing certificate. Those are never skipped, so the browser /
    web app on that device keeps getting ad-free YouTube.
    """
    cleared = state.get("skip_cleared_at", 0)
    trusted = health.get("ok_by_ip", {})
    return sorted(ip for ip, t in health.get("untrusted_clients", {}).items()
                  if t > cleared and now - t < SKIP_SECS
                  and (ip not in trusted or now - trusted[ip] > TRUST_PROOF_SECS))


def decide(now, state, control, health, running):
    """Pure decision logic (tested in test_server.py). Returns (want_filter, mode, reason)."""
    # You pressed Resume → forget earlier automatic trips and skipped devices
    if control.get("mode") == "on" and control.get("at", 0) > state.get("resume_seen", 0):
        state.update(trips=[], auto_until=0, gave_up=False, resume_seen=control["at"],
                     skip_cleared_at=control["at"])

    state["trips"] = [t for t in state.get("trips", []) if now - t < TRIP_WINDOW]

    # Only count events from the last 2 min that happened AFTER our last action
    # (so the same failures can never trigger it twice)
    since = max(now - HEALTH_STALE, state.get("health_ack", 0))
    if "fail_times" in health:
        fails = sum(1 for t in health["fail_times"] if t > since)
        oks = sum(1 for t in health.get("ok_times", []) if t > since)
    else:
        fresh = now - health.get("updated", 0) < HEALTH_STALE and health.get("updated", 0) > state.get("health_ack", 0)
        fails = health.get("fail_2min", 0) if fresh else 0
        oks = health.get("ok_2min", 0) if fresh else 0
    if (running and control.get("mode", "on") == "on" and not state.get("gave_up")
            and now >= state.get("auto_until", 0) and fails >= TRIP_FAILS and fails > oks):
        state["trips"].append(now)
        state["health_ack"] = now   # don't re-trip on the same failures
        state["last_trip_error"] = health.get("last_error", "")
        if len(state["trips"]) >= MAX_TRIPS:
            state["gave_up"] = True
            log("YouTube failed through the filter %d times in an hour — filter OFF until you press Resume. "
                "Last error: %s" % (len(state["trips"]), state["last_trip_error"]))
        else:
            state["auto_until"] = now + BYPASS_SECS
            log("YouTube failing through the filter (%d fails / %d ok in 2 min) — sending YouTube direct "
                "for 10 min. Last error: %s" % (fails, oks, state["last_trip_error"]))

    if not running:
        return False, "stopped", "the filter isn't running"
    if control.get("mode") == "bypass":
        return False, "bypass-manual", "you pressed Bypass"
    if state.get("gave_up"):
        return False, "bypass-gave-up", "failed 3 times in an hour — press Resume to try again"
    if now < state.get("auto_until", 0):
        mins = max(1, int((state["auto_until"] - now + 59) // 60))
        return False, "bypass-auto", "YouTube was failing through the filter — retrying in %d min" % mins
    return True, "on", "filtering YouTube"


def main():
    now = time.time()
    os.makedirs(RUN, exist_ok=True)
    state = load(os.path.join(RUN, "state.json"), {})
    control = load(os.path.join(DATA, "control.json"), {"mode": "on", "at": 0})
    health = load(os.path.join(DATA, "health.json"), {})

    want, mode, reason = decide(now, state, control, health, service_running())

    # Per-device fail-safe: devices without the certificate go direct
    skipped = skipped_devices(now, state, health)
    known = set(state.get("skip_logged", []))
    try:
        subprocess.run(["ipset", "flush", SKIP_SET], capture_output=True, timeout=10)   # rebuild from scratch every run
        for ip in skipped:
            subprocess.run(["ipset", "-exist", "add", SKIP_SET, ip, "timeout", str(SKIP_SECS)],
                           capture_output=True, timeout=10)
            if ip not in known:
                log("device %s doesn't trust the ClearTube certificate — sending its YouTube direct "
                    "(install the certificate on it, then press Resume)" % ip)
    except Exception:
        pass
    state["skip_logged"] = skipped

    have = firewall("check")
    if want and not have:
        ok = firewall("add")
        log("filter ON for YouTube" if ok else "could not add firewall rules")
    elif not want and have:
        firewall("del")
        log("YouTube now goes direct (%s)" % reason)

    save(os.path.join(RUN, "state.json"), state)
    save(os.path.join(DATA, "guard.json"), {
        "checked": now, "mode": mode, "reason": reason, "filtering": want and firewall("check"),
        "auto_until": state.get("auto_until", 0), "gave_up": state.get("gave_up", False),
        "trips_last_hour": len(state.get("trips", [])), "last_trip_error": state.get("last_trip_error", ""),
        "skipped_devices": skipped,
    }, owner=SVC_USER)
    return 0


if __name__ == "__main__":
    sys.exit(main())
