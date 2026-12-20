"""Tests for the fail-safe parts: health tracking, guard decisions, control page.
Run: python3 server/test_server.py"""
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import guard  # noqa: E402
from strip_ads import Health  # noqa: E402

failed = 0


def check(ok, msg):
    global failed
    print(("PASS  " if ok else "FAIL  ") + msg)
    if not ok:
        failed += 1


# ── Health tracker ───────────────────────────────────────────────
print("\nHealth tracker")
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, "health.json")
    h = Health(p)
    t = 1000.0
    h.record(True, stripped=4, now=t)
    h.record(False, "TLS: hostname mismatch", now=t + 1)
    data = json.load(open(p))
    check(data["ok_2min"] == 1 and data["fail_2min"] == 1, "counts successes and failures")
    check(data["last_error"] == "TLS: hostname mismatch", "remembers the last error")
    check(data["stripped_total"] == 4, "counts removed ad lists")
    h.record(False, "x", now=t + 200)
    data = json.load(open(p))
    check(data["fail_2min"] == 1 and data["ok_2min"] == 0, "forgets events older than 2 minutes")
    h.untrusting("10.66.66.3", now=t + 201)
    check(json.load(open(p))["untrusted_clients"] == {"10.66.66.3": t + 201}, "records a device that rejects the certificate")
    h.record(True, now=t + 202, ip="10.66.66.2")
    check(json.load(open(p))["ok_by_ip"] == {"10.66.66.2": t + 202}, "remembers which devices loaded YouTube through the filter")
    h2 = Health("/nonexistent-dir/health.json")
    h2.record(False, "x")
    check(True, "can't-write health file never crashes the filter")

# ── Guard decisions ──────────────────────────────────────────────
print("\nGuard decisions")
N = 10_000.0
ON = {"mode": "on", "at": 0}
bad = lambda t: {"updated": t, "ok_2min": 0, "fail_2min": 5, "fail_times": [t - 4, t - 3, t - 2, t - 1, t - 0.5],
                 "ok_times": [], "last_error": "TLS: hostname mismatch"}
good = lambda t: {"updated": t, "ok_2min": 30, "fail_2min": 0, "ok_times": [t - i for i in range(30)], "fail_times": []}

s = {}
want, mode, _ = guard.decide(N, s, ON, good(N), True)
check(want and mode == "on", "healthy → filter on")

want, mode, _ = guard.decide(N, s, ON, bad(N), True)
check(not want and mode == "bypass-auto", "YouTube failing → auto-bypass (YouTube goes direct)")
check(abs(s["auto_until"] - (N + 600)) < 1, "auto-bypass lasts 10 minutes")

want, mode, _ = guard.decide(N + 60, s, ON, bad(N), True)
check(not want and len(s["trips"]) == 1, "same failures are not counted twice")

want, mode, _ = guard.decide(N + 601, s, ON, bad(N), True)
check(want and mode == "on", "after 10 min it tries the filter again")

guard.decide(N + 700, s, ON, bad(N + 700), True)
guard.decide(N + 1400, s, ON, bad(N + 1400), True)
want, mode, reason = guard.decide(N + 1500, s, ON, {}, True)
check(not want and mode == "bypass-gave-up", "3 failures in an hour → stays off until you press Resume")

want, mode, _ = guard.decide(N + 1600, s, {"mode": "on", "at": N + 1599}, {}, True)
check(want and mode == "on" and not s["gave_up"], "pressing Resume clears it")

want, mode, _ = guard.decide(N + 1700, s, {"mode": "bypass", "at": N + 1699}, good(N + 1700), True)
check(not want and mode == "bypass-manual", "pressing Bypass sends YouTube direct")

want, mode, _ = guard.decide(N, {}, ON, good(N), False)
check(not want and mode == "stopped", "filter stopped → never route traffic to it")

want, mode, _ = guard.decide(N, {}, ON, {"updated": N, "ok_times": [N - i for i in range(40)], "fail_times": [N - 1, N - 2, N - 3]}, True)
check(want, "a few failures among many successes → keep filtering")

want, mode, _ = guard.decide(N + 500, {}, ON, bad(N), True)
check(want, "old failures (no traffic for minutes) don't trip it")

s3 = {}
guard.decide(N, s3, ON, bad(N), True)
s3["auto_until"] = 0                                   # 10 min later…
later = bad(N); later["updated"] = N + 30; later["untrusted_clients"] = {"10.66.66.3": N + 30}
want, mode, _ = guard.decide(N + 31, s3, ON, later, True)
check(want and len(s3["trips"]) == 1, "failures already acted on never trigger a second bypass")

st = {}
hh = {"untrusted_clients": {"10.66.66.3": N - 10, "10.66.66.4": N - 3600}}
check(guard.skipped_devices(N, st, hh) == ["10.66.66.3"], "device without the certificate → sent direct (for 30 min, then re-checked)")
# THE DEC-19 BUG: the real YouTube app on the phone rejects the certificate (it pins Google's own),
# which used to send the WHOLE phone direct for 24 h → ads in the web app too.
hp = {"untrusted_clients": {"10.66.66.2": N - 5}, "ok_by_ip": {"10.66.66.2": N - 3 * 3600}}
check(guard.skipped_devices(N, {}, hp) == [], "phone that HAS the certificate is never skipped because of another app on it")
guard.decide(N + 5, st, {"mode": "on", "at": N + 1}, hh, True)
check(guard.skipped_devices(N + 5, st, hh) == [], "Resume clears it (after you installed the certificate)")

# ── Guard applies it to the firewall ─────────────────────────────
print("\nGuard → firewall")
with tempfile.TemporaryDirectory() as d:
    fw = os.path.join(d, "fw.sh")
    flag = os.path.join(d, "rules")
    open(fw, "w").write('#!/bin/sh\ncase "$1" in add) touch %s;; del) rm -f %s;; check) test -f %s;; esac\n'
                        % (flag, flag, flag))
    os.chmod(fw, 0o755)
    env = dict(os.environ, CT_DATA=d, CT_RUN=os.path.join(d, "run"), CT_FIREWALL=fw, CT_ASSUME_ACTIVE="1")
    run = lambda: subprocess.run([sys.executable, os.path.join(HERE, "guard.py")], env=env,
                                 capture_output=True, text=True)
    json.dump(good(time.time()), open(os.path.join(d, "health.json"), "w"))
    run()
    check(os.path.exists(flag), "healthy → firewall rules added")
    json.dump(bad(time.time()), open(os.path.join(d, "health.json"), "w"))
    out = run().stdout
    check(not os.path.exists(flag), "failing → firewall rules removed")
    check("direct" in out, "it logs why")
    g = json.load(open(os.path.join(d, "guard.json")))
    check(g["mode"] == "bypass-auto" and "hostname mismatch" in g["last_trip_error"], "status file explains it for the phone page")
    json.dump({"mode": "on", "at": time.time()}, open(os.path.join(d, "control.json"), "w"))
    run()
    check(os.path.exists(flag), "Resume → rules back")
    hd = good(time.time()); hd["untrusted_clients"] = {"10.66.66.3": time.time()}
    json.dump(hd, open(os.path.join(d, "health.json"), "w"))
    run()
    g = json.load(open(os.path.join(d, "guard.json")))
    check(g["skipped_devices"] == ["10.66.66.3"] and os.path.exists(flag),
          "untrusting device listed for the phone page, other devices keep filtering")

# ── Control page ─────────────────────────────────────────────────
print("\nPhone control page")
with tempfile.TemporaryDirectory() as d:
    os.makedirs(os.path.join(d, "public"))
    open(os.path.join(d, "public", "cleartube-ca.cer"), "wb").write(b"\x30\x82PUBLICCERT")
    open(os.path.join(d, "mitmproxy-ca.pem"), "w").write("SECRET KEY")
    json.dump({"checked": time.time(), "mode": "on", "reason": "filtering YouTube", "skipped_devices": ["10.66.66.3"]},
              open(os.path.join(d, "guard.json"), "w"))
    json.dump({"updated": time.time(), "ok_by_ip": {"127.0.0.1": time.time() - 30}}, open(os.path.join(d, "health.json"), "w"))
    sock = socket.socket(); sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]; sock.close()
    proc = subprocess.Popen([sys.executable, os.path.join(HERE, "control.py"), "127.0.0.1", str(port)],
                            env=dict(os.environ, CT_DATA=d))
    time.sleep(1)
    HOST = "127.0.0.1:%d" % port

    def req(method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.request(method, path, body=body, headers=headers or {"Host": HOST})
        r = c.getresponse()
        return r.status, r.getheader("Content-Type"), r.read()

    try:
        st, ct, body = req("GET", "/")
        page = body.decode()
        check(st == 200 and "Filtering YouTube" in page, "shows the status")
        check("Something's wrong" in page, "includes the fix guide")
        check("10.66.66.3" in page and "trust" in page, "explains which device lacks the certificate")
        check("This device (127.0.0.1) is filtered" in page, "tells you if THE DEVICE YOU'RE HOLDING is filtered")
        token = page.split('name=t value="')[1].split('"')[0]
        st, ct, body = req("GET", "/cleartube-ca.cer")
        check(st == 200 and ct == "application/x-x509-ca-cert" and b"PUBLICCERT" in body, "serves the PUBLIC certificate")
        for path in ("/mitmproxy-ca.pem", "/../mitmproxy-ca.pem", "/public/../mitmproxy-ca.pem"):
            st, ct, body = req("GET", path)
            check(b"SECRET" not in body, "never serves the secret key (%s)" % path)
        st, _, _ = req("GET", "/", headers={"Host": "evil.example"})
        check(st == 403, "rejects requests that don't use the VPN address (DNS-rebinding guard)")
        form = {"Host": HOST, "Content-Type": "application/x-www-form-urlencoded"}
        st, _, _ = req("POST", "/bypass", "t=wrong", form)
        check(st == 403, "button press without the secret token is rejected")
        st, _, _ = req("POST", "/bypass", "t=" + token, dict(form, Origin="https://evil.example"))
        check(st == 403, "button press from another website is rejected")
        check(not os.path.exists(os.path.join(d, "control.json")), "…and changed nothing")
        st, _, _ = req("POST", "/bypass", "t=" + token, dict(form, Origin="http://" + HOST))
        ctl = json.load(open(os.path.join(d, "control.json")))
        check(st == 303 and ctl["mode"] == "bypass", "real Bypass press works")
        st, _, _ = req("POST", "/resume", "t=" + token, form)
        check(json.load(open(os.path.join(d, "control.json")))["mode"] == "on", "real Resume press works")
    finally:
        proc.terminate()

if failed:
    print("\n%d test(s) failed" % failed)
    sys.exit(1)
print("\nAll fail-safe tests passed")
