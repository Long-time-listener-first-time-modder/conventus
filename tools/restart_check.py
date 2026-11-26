"""The mod's in-place restart (sc6probe_restart.txt "seed=N", what the overlay's Rematch uses): 3 restarts with netplay
off, then 2 with GGPO re-armed vs a fresh scripted peer (as a rematch). Exit 0 only if every restart logs
"restart: OnRestart" and the game did not crash. Outputs in _lab/restart-check-*/."""
import os, sys, time, shutil, subprocess, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A
M, ROOT = A.MOD, A.ROOT
out = os.path.join(A.LAB, f"restart-check-{datetime.datetime.now():%m%d-%H%M%S}"); os.makedirs(out)
def w(n, t): open(os.path.join(M, n), "w").write(t)
ulog = lambda: A.read(A.UE4SS_LOG)
CTL = "mode=ggpo side=1 gport=7591 gremote=7581 gdelay=1 gpdelay=1 gtest=1 timeout=8000\n"
procs = []
def helpers(n):
    for p in procs: p.kill()
    procs.clear()
    exe = os.path.join(out, "test_ggpo.exe")
    if not os.path.exists(exe): shutil.copy(os.path.join(ROOT, "hook", "out", "test_ggpo.exe"), exe)
    procs.append(subprocess.Popen(["node", os.path.join(ROOT, "tools", "netrelay.js"), "--a", "7581", "--b", "7582", "--latency", "40",
        "--jitter", "10", "--loss", "0.02", "--seconds", "400", "--raw", "1"], stdout=open(os.path.join(out, f"relay{n}.txt"), "w"), stderr=subprocess.STDOUT))
    procs.append(subprocess.Popen([exe, "peer", "2", "7592", "7582", "400", "1"], stdout=open(os.path.join(out, f"peer{n}.txt"), "w"), stderr=subprocess.STDOUT))
def restart(tag):
    n0 = ulog().count("restart: OnRestart")
    t = time.time(); w("sc6probe_restart.txt", f"seed={4242 + len(res)}\n")
    ok = A.wait_for(lambda: ulog().count("restart: OnRestart") > n0, 10, 0.5, tag)
    lines = [l for l in ulog().splitlines() if "restart:" in l]
    A.log(f"{tag}: {'OK' if ok else 'NO RESTART'} in {time.time()-t:.1f}s; last: {lines[-1] if lines else '-'}")
    return ok
res = []
rc = 1
try:
    shutil.copy(os.path.join(ROOT, "game", "ue4ss", "SC6NetplayProbe", "direct_versus.json"), M)
    w("override.txt", "left=5\nright=12\nseed=4242\n"); w("sc6hook_ctl.txt", CTL); w("sc6probe_direct.txt", "match=s1\n")
    helpers(1)
    if not A.launch(): sys.exit(2)
    w("sc6hook_ctl.txt", CTL); t0 = time.time()
    if not A.wait_for(lambda: "SCENE now VersusBattleScene_C" in ulog(), 180, 2, "battle"): A.shot("rc_fail"); sys.exit(1)
    time.sleep(12)
    w("sc6hook_ctl.txt", "mode=off\n"); time.sleep(2)
    for i in range(3):
        res.append(restart(f"off #{i+1}")); time.sleep(6)
    A.shot("rc_off")
    for i in range(2):
        helpers(10 + i); time.sleep(1)
        w("sc6hook_ctl.txt", CTL.strip() + " gwait=150000\n")
        res.append(restart(f"ggpo #{i+1}")); time.sleep(15)
        s = [l for l in A.read(A.HOOK_LOG).splitlines() if "ggpo: frame=" in l]
        A.log(f"ggpo #{i+1} stats: {s[-1] if s else '(none)'}")
        A.shot(f"rc_ggpo{i+1}")
        w("sc6hook_ctl.txt", "mode=off\n"); time.sleep(2)
    c = A.crash_since(t0); A.log(f"crash: {c}; results {res}")
    rc = 0 if not c and A.game_pid() and all(res) else 1
finally:
    shutil.copy(A.HOOK_LOG, out)
    try: shutil.copy(A.UE4SS_LOG, out)
    except Exception: pass
    w("sc6hook_ctl.txt", "mode=off\n"); A.close()
    for p in procs: p.kill()
    A.log(f"outputs in {out}")
sys.exit(rc)
