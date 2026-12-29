# SPDX-License-Identifier: MIT
"""Two-instance GGPO rollback test: two stand-in "PCs" (test_ggpo.exe dll: a toy battle with the game's input log,
tick and serializer shapes) running sc6hook.dll in mode=ggpo, joined by bridge/src/netrelay.js --raw 1.
Passes if both PCs end with the toy-state digest of the scripted inputs played without a network (test_ggpo truth),
i.e. every rollback + re-simulation produced exactly the state of an undisturbed run, and both DLLs report
verify bad=0 (the input log holds the scripted inputs of both players for every checked frame).

Usage: python hook/run_ggpo_test.py [--latency 50] [--jitter 15] [--loss 0.05] [--delay 1] [--frames 1500] [--adapt 35,80,125]
--adapt: the per-round frame delay (gadapt=). The delay then changes mid-match, so the scripted truth no longer applies:
the two PCs must still end with the same digest and the same checksum on every frame.
"""
import argparse, os, re, shutil, subprocess, sys, tempfile, time

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(here)
ap = argparse.ArgumentParser()
ap.add_argument("--latency", type=float, default=50)
ap.add_argument("--jitter", type=float, default=15)
ap.add_argument("--loss", type=float, default=0.05)
ap.add_argument("--delay", type=int, default=1)
ap.add_argument("--frames", type=int, default=1500)
ap.add_argument("--change", type=int, default=800, help="GGPO frame where round 0 ends")
ap.add_argument("--intro", type=int, default=120)
ap.add_argument("--late", type=int, default=700, help="PC 2 reaches the battle this many ms later")
ap.add_argument("--adapt", default="", help="gadapt thresholds, e.g. 35,80,125")
a = ap.parse_args()

exe = os.path.join(here, "out", "test_ggpo.exe")
truth = subprocess.run([exe, "truth", str(a.frames), str(a.change), str(a.delay), str(a.delay)], capture_output=True, text=True).stdout
want = re.search(r"digest=([0-9a-f]+)", truth).group(1)

work = tempfile.mkdtemp(prefix="sc6ggpo-")
dirs = {}
for side in (1, 2):
    d = os.path.join(work, f"pc{side}")
    os.makedirs(d)
    for f in ("sc6hook.dll", "test_ggpo.exe"):
        shutil.copy(os.path.join(here, "out", f), d)
    dirs[side] = d
relay_port = {1: 7481, 2: 7482}
gport = {1: 7491, 2: 7492}
secs = int(a.frames / 60 + a.intro / 60 + a.late / 1000) + 30
relay = subprocess.Popen(["node", os.path.join(root, "bridge", "src", "netrelay.js"), "--a", str(relay_port[1]), "--b", str(relay_port[2]),
                          "--latency", str(a.latency), "--jitter", str(a.jitter), "--loss", str(a.loss), "--seconds", str(secs),
                          "--raw", "1"], stdout=subprocess.PIPE, text=True)
time.sleep(0.5)
procs = {s: subprocess.Popen([os.path.join(dirs[s], "test_ggpo.exe"), "dll", dirs[s], str(s), str(gport[s]), str(relay_port[s]),
                              str(a.frames), str(a.change), str(a.intro), str(0 if s == 1 else a.late), str(a.delay), str(a.delay)]
                             + ([f"gadapt={a.adapt}"] if a.adapt else []),
                             stdout=subprocess.PIPE, text=True) for s in (1, 2)}
out = {}
for s, p in procs.items():
    try:
        out[s] = p.communicate(timeout=secs)[0]
    except subprocess.TimeoutExpired:
        p.kill(); out[s] = p.communicate()[0] + "\nTIMEOUT"
relay.kill()
ok = True
digests = {}
print(f"truth digest {want}  (latency {a.latency} ms, jitter {a.jitter} ms, loss {a.loss}, delay {a.delay}, frames {a.frames})")
for s in (1, 2):
    m = re.search(r"RESULT .*digest=([0-9a-f]+)", out[s])
    log = open(os.path.join(dirs[s], "sc6hook.log"), encoding="utf-8", errors="replace").read()
    stats = [l for l in log.splitlines() if "ggpo: frame=" in l]
    events = [l for l in log.splitlines() if "ggpo:" in l and "ggpo: frame=" not in l]
    last = stats[-1] if stats else "(no ggpo stats line)"
    vbad = re.search(r"verify ok=(\d+) bad=(\d+)", last)
    got = m.group(1) if m else None
    side_ok = got == want and vbad is not None and vbad.group(2) == "0" and int(vbad.group(1)) > 0
    if a.adapt: digests[s] = got; side_ok = got is not None
    ok = ok and side_ok
    print(f"PC {s}: {'PASS' if side_ok else 'FAIL'} digest {got}")
    print("   " + (out[s].strip().splitlines()[-1] if out[s].strip() else "(no output)"))
    for l in events[:12]:
        print("   " + l[l.find("ggpo:"):])
    print("   " + last[last.find("ggpo:"):])
if a.adapt and digests.get(1) != digests.get(2): print("FAIL: the two PCs ended with different digests"); ok = False
sums = subprocess.run([sys.executable, os.path.join(root, "hook", "ggposums.py"), os.path.join(dirs[1], "sc6hook_sums.txt"),
                       os.path.join(dirs[2], "sc6hook_sums.txt")], capture_output=True, text=True)
print("checksums: " + sums.stdout.strip().replace("\n", "\n   "))
ok = ok and sums.returncode == 0
for s in (1, 2):   # the report tool pairs the two players' files by this line
    head = open(os.path.join(dirs[s], "sc6hook_sums.txt")).readline().strip()
    log = open(os.path.join(dirs[s], "sc6hook.log"), encoding="utf-8", errors="replace").read()
    tagged = head == f"# match=test-Match_1 side={s}" and re.search(r"^\[\d{4}-\d\d-\d\d \d\d:.*session open: .*match test-Match_1$", log, re.M)
    if not tagged: print(f"PC {s}: FAIL match id missing from the logs ({head!r})"); ok = False
print("PASS" if ok else "FAIL", "- logs in", work)
sys.exit(0 if ok else 1)
