"""Frame interpolation in the real game: arm sc6hook_interp.txt, wait, collect the numbers, judge them.

  python tools/interp_run.py status                 what is armed, the offsets, the last numbers in the log
  python tools/interp_run.py probe [--launch]       measure the running fight (Practice or offline Versus); keeps the offsets it finds
  python tools/interp_run.py accept --set "dyn=92 xf=91"     keep values checked by hand (also tick= rate= draw= cam= bones= bidx= c2w=)
  python tools/interp_run.py gate --hz 120          extra pictures without blending (is the frame rate even, is the fight at 60?)
  python tools/interp_run.py blend --hz 120 [--style ahead] [--lead] [--no-cam] [--no-bones] [--no-c2w]
  python tools/interp_run.py proof [--launch] [--hz 120]     the fight is the same with and without blending: the rollback lab replays the
                                                    same 300 frames three times, blending only in the replay
  python tools/interp_run.py proof --lead           the input wait: a changed button must show one fight frame sooner than without
  python tools/interp_run.py off                    the game as without the feature
Options: --launch  use the running fight, or start the game and an offline Versus match (tools/autorun.py; both slots on
                   virtual pads until "python tools/autorun.py padoff" or a game restart). Not from inside a menu
         --press   tap buttons on virtual pad 0 meanwhile, so the input wait can be measured (on with --launch). Takes the
                   real pad of slot 0 away: never with a player at the pad
         --secs N  how long to watch (gate, blend; default 15). --keep leaves it on afterwards. --mod DIR another mod folder
         --sync --phase MS   fixed-refresh screens: tie each picture to the screen's refresh. --parts also unskinned weapons
         --set "..." for this run only, wins over the kept values
Everything goes to _lab/interp-<time>/. For offline fights; in Conventus matches the DLL only adds pictures (no lead, no probe).
"""
import argparse
import datetime
import os
import re
import shutil
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.path.join(os.path.dirname(HERE), "_lab")
OFFSETS = os.path.join(LAB, "interp_offsets.txt")
KEYS = ("tick", "rate", "draw", "cam", "bones", "bidx", "c2w", "dyn", "xf")


def pairs(text):
    return {k: v for k, v in re.findall(r"\b(\w+)=(?:\+?0x)?(\w+)", text) if k in KEYS}


def line(d):
    return " ".join(f"{k}={d[k]}" for k in KEYS if k in d)


def keep(d):
    os.makedirs(LAB, exist_ok=True)
    with open(OFFSETS, "w") as f:
        f.write(line(d) + "\n")
    print("kept in", OFFSETS + ":", line(d))


def read(p):
    try:
        with open(p, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def judge(text, tag, hz):
    """Every 5 s block for tag ("gate" / "blend") after the first, the worst of them -> list of (ok, sentence)."""
    per = re.findall(rf"interp: {tag}: per second: engine_ticks=([\d.]+) battle_ticks=([\d.]+) fight_steps=([\d.]+) pictures=([\d.]+)", text)
    gap = re.findall(rf"interp: {tag}: frame start gap ms: mean=([\d.]+) stdev=([\d.]+) p1=([\d.]+) p99=([\d.]+) max=([\d.]+) \(n=\d+\) missed_slots=(\d+)", text)
    if "interp: REFUSED" in text:
        return [(False, "the DLL refused: the engine's functions were not where they should be. Run the probe")]
    if len(per) < 2 or not gap:
        return [(False, "no numbers in sc6hook.log: is a fight running past its intro, and was a map written (UE4SS.log: 'interp: map written')?")]
    odd = re.findall(rf"interp: {tag}: battle ticks that ran other than one step: (\d+)", text)
    rows, gaps = [list(map(float, x)) for x in per[1:]], [list(map(float, x)) for x in gap[1:] or gap]
    e, b, s, p = max(rows, key=lambda r: abs(r[2] - 60) + abs(r[1] - r[2]) + (abs(r[3] - hz) if hz else 0))
    m, sd, p1, p99, mx, missed = max(gaps, key=lambda g: g[3] - g[2])
    seen = [(int(x), int(y)) for x, y in re.findall(rf"interp: {tag}: pictures blended: (\d+) of (\d+)", text)][1:]
    share = min((100 * x / max(y, 1) for x, y in seen), default=0)
    want = 1000 / hz if hz else m
    return [(abs(s - 60) < 0.7, f"fight steps {s:.1f} a second (60 wanted; a round that ended in between spoils it: repeat)"), (abs(b - s) < 0.7, f"battle ticks {b:.1f} a second"),
            (not hz or abs(p - hz) < hz * 0.02, f"pictures {p:.1f} a second ({hz or 'screen rate'} wanted)"),
            (p99 - p1 < want * 0.25, f"frame gap {m:.2f} ms, 98 % within {p1:.2f} to {p99:.2f}, worst {mx:.2f}"),
            (tag != "blend" or share >= 80, f"pictures really blended: {share:.0f} %" if tag == "blend" else "nothing to blend in this mode"),
            (not odd, f"battle ticks with 0 or 2 steps: {odd[-1] if odd else 0} (a round ending can cause one: repeat)"),
            (True, f"refreshes missed since it was switched on: {gaps[-1][5]:.0f}")]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["status", "probe", "accept", "gate", "blend", "proof", "off"])
    ap.add_argument("--hz", type=float, default=0)
    ap.add_argument("--secs", type=float, default=15)
    ap.add_argument("--style", choices=["hold", "ahead"], default="hold")
    ap.add_argument("--set", default="")
    ap.add_argument("--mod")
    ap.add_argument("--phase", type=float, default=0)
    for f in ("lead", "launch", "press", "keep", "no-cam", "no-bones", "no-c2w", "no-uncap", "parts", "sync"):
        ap.add_argument("--" + f, action="store_true")
    a = ap.parse_args()

    ar = None
    if a.mod:
        mod = a.mod
    else:
        sys.path.insert(0, HERE)
        import autorun as ar                              # Windows only: knows the game folder and drives the menus
        mod = ar.MOD
    if not os.path.isdir(mod):
        sys.exit(f"no mod folder at {mod}: pass --mod")
    ctl, log, report = (os.path.join(mod, n) for n in ("sc6hook_interp.txt", "sc6hook.log", "sc6hook_interp_report.txt"))

    def arm(line):
        with open(ctl + ".tmp", "w") as f:
            f.write(line.strip() + "\n")
        os.replace(ctl + ".tmp", ctl)
        print("armed:", line.strip())

    kept, byhand = pairs(read(OFFSETS)), pairs(a.set)
    if a.cmd == "accept":
        if not byhand:
            sys.exit('nothing in --set, e.g. --set "dyn=92 xf=91"')
        keep({**kept, **byhand})
        return 0
    if a.cmd == "off":
        if os.path.exists(ctl):
            arm("mode=off")                               # first the DLL puts the engine's own functions back
            time.sleep(1.5)
            os.remove(ctl)
        print("off")
        return 0
    if a.cmd == "status":
        print("armed:", read(ctl).strip() or "(nothing)")
        print("offsets:", read(OFFSETS).strip() or "(no probe yet)")
        print("\n".join([l for l in read(log).splitlines() if "interp:" in l][-12:]))
        return 0

    out = os.path.join(LAB, f"interp-{datetime.datetime.now():%m%d-%H%M%S}")
    os.makedirs(out, exist_ok=True)
    t0, stop = time.time(), threading.Event()
    if a.launch:
        if not ar:
            sys.exit("--launch needs tools/autorun.py's game folder, not --mod")
        if ar.game_pid() and ar.in_battle():
            print("a fight is already running: using it")
        elif not ar.launch() or not ar.tovs():
            sys.exit("the game did not get into an offline Versus match: see _lab/autorun.log")
        time.sleep(4)

    def tap():
        while not stop.is_set() and ar.in_battle():           # never into a menu
            ar.pad("0 A 60; wait 130; 0 RIGHT 90; wait 110; 0 B 60; wait 170; 0 LEFT 90; wait 90", timeout=10)
    if (a.press or a.launch) and ar and a.cmd != "proof":
        threading.Thread(target=tap, daemon=True).start()

    extra = (" parts=1" if a.parts else "") + (f" sync=1 phase={a.phase:g}" if a.sync else "")
    start = len(read(log))
    rc = 1
    try:
        if a.cmd == "probe":
            if os.path.exists(report):
                os.remove(report)
            slots = line({k: v for k, v in {**kept, **byhand}.items() if k in ("tick", "rate", "draw")})
            arm(f"mode=probe uncap={0 if a.no_uncap else 1} seq={int(t0) % 1000000} {slots}" + extra)
            while time.time() - t0 < 150 and "DONE" not in read(report):
                time.sleep(1)
            text = read(report)
            print(text or "NO REPORT: the mod listed no fight. Look for 'interp:' in UE4SS.log. Is an offline fight running past its intro?")
            m, u = re.search(r"suggest (cam=.*)", text), re.search(r"unchecked (dyn=\d+ xf=\d+)", text)
            if m:
                new = {**kept, **pairs(m.group(1)), **byhand}
                keep(new)
                missing = [k for k in ("cam", "bones") if new.get(k) in (None, "0")]
                print("NOT FOUND: " + ", ".join(missing) if missing else "camera and bones found")
                print(f'after checking the code: python tools\\interp_run.py accept --set "{u.group(1)}"' if u else "no single dyn/xf candidate: choose from the slot list by hand")
                rc = 0 if not missing else 1
        elif a.cmd == "proof":
            if not ar:
                sys.exit("proof needs tools/autorun.py")
            if not ar.in_battle():
                sys.exit("proof needs a running autorun match: use --launch")
            use = {**kept, **byhand}
            blend_ok = use.get("cam", "0") != "0" or (use.get("bones", "0") != "0" and use.get("dyn", "0") != "0")
            if not a.lead and not blend_ok:
                sys.exit("nothing to blend yet: run probe, check dyn and xf, then accept")
            if a.lead:
                first = {}
                for lead in (0, 2):
                    arm(f"mode=gate hz=120 lead={lead} {line(use)}")
                    time.sleep(6)
                    ok, lab = ar.lab("mode=rblab rbdet=300 rbreps=3 rbfix=5 rbperturb=200")
                    first[lead] = [int(x) for x in re.findall(r"first checksum mismatch at j=(\d+)", read(os.path.join(lab, "sc6hook_rb.txt")))]
                print("a button changed at 200 first shows at: as the game is", first[0], "| wait taken out", first[2])
                rc = 0 if len(first[0]) >= 3 and set(first[0]) == {202} and set(first[2]) == {201} and len(first[2]) >= 3 else 1
                print("PASS: one fight frame sooner, every time" if rc == 0 else "FAIL (202 and 201 were expected)")
            else:
                arm(f"mode=blend alt=1 hz={a.hz or 120:g} {line(use)}" + extra)
                time.sleep(6)                             # the mod lists the fighters, the DLL checks and hooks the engine
                ok, lab = ar.lab("mode=rblab rbdet=300 rbreps=3 rbfix=5")
                time.sleep(6)                             # the DLL's last 5 s of numbers
                rb, mine = read(os.path.join(lab, "sc6hook_rb.txt")), read(log)[start:]
                drew = sum(int(x) for x in re.findall(r"blended pictures in the lab's second run: (\d+)", mine))
                n = len(re.findall(r"CHECKSUM MATCH", rb))
                print("\n".join(x for x in rb.splitlines() if "CHECKSUM" in x))
                print("blended pictures during the replays:", drew)
                fault = "a fault while" in mine
                rc = 0 if ok and n >= 3 and drew > 900 and not fault and "CHECKSUM MISMATCH" not in rb else 1
                print("PASS: the same fight with and without blending" if rc == 0 else "FAIL" + (": the DLL reported a fault" if fault else ""))
        else:
            use = {**kept, **byhand}
            if a.cmd == "gate":
                use = {k: v for k, v in use.items() if k in ("tick", "rate", "draw")}
            for k in ("cam", "bones", "c2w"):
                if getattr(a, "no_" + k):
                    use[k] = "0"
            if a.cmd == "blend" and use.get("cam", "0") == "0" and (use.get("bones", "0") == "0" or use.get("dyn", "0") == "0"):
                sys.exit("nothing to blend: run probe first; bones also need a checked dyn (accept)")
            if ar and (a.press or a.launch):
                ar.focus()
            arm(f"mode={a.cmd} hz={a.hz:g} style={a.style} lead={1 if a.lead else 0} {line(use)}" + extra)
            time.sleep(max(a.secs, 20))
            text = read(log)[start:]
            hz = a.hz or float((re.findall(r"interp: screen rate ([\d.]+)", text) or [0])[-1])
            res = judge(text, a.cmd, hz)
            if hz <= 61:
                res.append((False, f"screen rate not found or 60 ({hz:g}): give --hz"))
            for ok, s in res:
                print("PASS" if ok else "FAIL", s)
            for l in re.findall(r"interp: \w+: input used by player 1.*", text)[-1:]:
                print("     " + l)
            if a.cmd == "blend":
                print("     blended:", ", ".join(k for k in ("cam", "bones", "c2w") if use.get(k, "0") != "0"))
            if "a fault while" in text:
                print("FAIL the DLL reported a fault: blending stays off until the game restarts")
            rc = 0 if all(ok for ok, _ in res) and "a fault while" not in text else 1
    finally:
        stop.set()
        for p in (log, report, ctl, os.path.join(mod, "sc6probe_interp_map.txt")):
            if os.path.exists(p):
                shutil.copy(p, out)
        if ar and os.path.exists(ar.UE4SS_LOG):
            shutil.copy(ar.UE4SS_LOG, out)
        crash = ar.crash_since(t0) if ar else None
        if crash:
            print("CRASH:", crash)
            shutil.copytree(crash, os.path.join(out, "crash"), dirs_exist_ok=True)
            rc = 1
        if not a.keep and os.path.exists(ctl):
            arm("mode=off")
        print("outputs in", out)
    return rc


if __name__ == "__main__":
    sys.exit(main())
