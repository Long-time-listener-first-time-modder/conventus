"""Two direct GGPO matches in one game session, as the bridge drives them: match 1 vs a scripted GGPO peer, then
end (mode=off) -> new override + trigger -> link (mode=ggpo) with a fresh peer -> match 2. Outputs in _lab/rematch-ggpo-*/."""
import os, sys, time, shutil, subprocess, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A
M, ROOT = A.MOD, A.ROOT
out = os.path.join(A.LAB, f"rematch-ggpo-{datetime.datetime.now():%m%d-%H%M%S}"); os.makedirs(out)
def w(n, t): open(os.path.join(M, n), "w").write(t)
battles = lambda: A.read(A.UE4SS_LOG).count("SCENE now VersusBattleScene_C")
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
def stats(tag):
    s = [l for l in A.read(A.HOOK_LOG).splitlines() if "ggpo: frame=" in l]
    A.log(f"{tag}: " + (s[-1] if s else "(no ggpo stats)"))
rc = 1
try:
    shutil.copy(os.path.join(ROOT, "game", "ue4ss", "SC6NetplayProbe", "direct_versus.json"), M)
    w("override.txt", "left=5\nright=12\nseed=4242\n"); w("sc6hook_ctl.txt", CTL); w("sc6probe_direct.txt", "match=g1\n")
    helpers(1)
    if not A.launch(): sys.exit(2)
    w("sc6hook_ctl.txt", CTL); t0 = time.time()
    if not A.wait_for(lambda: battles() >= 1, 180, 2, "battle 1"): A.shot("rg_fail1"); sys.exit(1)
    time.sleep(40); A.shot("rg_b1"); stats("match 1")
    w("sc6hook_ctl.txt", "mode=off\n")                                      # bridge end()
    shutil.copy(os.path.join(ROOT, "game", "ue4ss", "SC6NetplayProbe", "direct_versus.json"), M)
    w("override.txt", "left=0\nright=7\nseed=99\n"); w("sc6probe_direct.txt", "match=g2\n")   # bridge start()
    helpers(2); time.sleep(2); w("sc6hook_ctl.txt", CTL)                    # bridge link
    if not A.wait_for(lambda: battles() >= 2, 180, 2, "battle 2"): A.shot("rg_fail2"); sys.exit(1)
    time.sleep(40); A.shot("rg_b2"); stats("match 2")
    c = A.crash_since(t0); A.log(f"crash: {c}")
    rc = 0 if not c and A.game_pid() else 1
finally:
    shutil.copy(A.HOOK_LOG, out)
    w("sc6hook_ctl.txt", "mode=off\n"); A.close()
    for p in procs: p.kill()
    A.log(f"outputs in {out}")
sys.exit(rc)
