import os, sys, time, shutil
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A
M = A.MOD
def w(n, t): open(os.path.join(M, n), "w").write(t)
battles = lambda: A.read(A.UE4SS_LOG).count("SCENE now VersusBattleScene_C")
w("sc6hook_ctl.txt", "mode=off\n"); w("sc6probe_direct.txt", "match=r1\n")
if not A.launch(): sys.exit(2)
t0 = time.time()
if not A.wait_for(lambda: battles() >= 1, 180, 2, "battle 1"): A.shot("rematch_fail1"); A.close(); sys.exit(1)
A.log(f"battle 1 after {time.time()-t0:.0f} s"); time.sleep(25); A.shot("rematch_b1")
shutil.copy(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "game", "ue4ss", "SC6NetplayProbe", "direct_versus.json"), M)
w("override.txt", "left=0\nright=7\nseed=99\n"); w("sc6probe_direct.txt", "match=r2\n"); t1 = time.time()
ok = A.wait_for(lambda: battles() >= 2, 180, 2, "battle 2")
A.log(f"battle 2: {ok} after {time.time()-t1:.0f} s"); time.sleep(25); A.shot("rematch_b2")
c = A.crash_since(t0); A.log(f"crash: {c}")
A.close(); sys.exit(0 if ok and not c else 1)
