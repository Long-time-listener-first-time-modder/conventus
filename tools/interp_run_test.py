"""python tools/interp_run_test.py - the judge in interp_run.py on made-up logs; starts no game."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import interp_run as ir


def block(steps=60.0, p99=8.6, blended=600, pictures=120.0, tag="blend"):
    return (f"interp: {tag}: per second: engine_ticks=60.0 battle_ticks={steps} fight_steps={steps} pictures={pictures} in_between=60.0\n"
            f"interp: {tag}: frame start gap ms: mean=8.333 stdev=0.200 p1=8.200 p99={p99} max=9.000 (n=600) missed_slots=0 fight_held_back=0\n"
            f"interp: {tag}: pictures blended: {blended} of 600\n")


def passed(text, tag="blend"):
    return all(ok for ok, _ in ir.judge(text, tag, 120))


CASES = [
    ("good run", passed(block() * 3), True),
    ("the first block may be uneven", passed(block(50.0, 25.0) + block() * 2), True),
    ("nothing was blended", passed(block(blended=0) * 3), False),
    ("a bad block in the middle", passed(block() + block(45.0, 25.0) + block() * 2), False),
    ("a bad block at the end", passed(block() * 2 + block(45.0, 25.0)), False),
    ("gate blends nothing and may pass", passed(block(blended=0, tag="gate") * 3, "gate"), True),
    ("only 60 pictures", passed(block(pictures=60.0) * 3), False),
    ("refused", passed(block() * 3 + "interp: REFUSED"), False),
    ("empty log", passed(""), False),
]
bad = [name for name, got, want in CASES if got != want]
print("interp_run: FAILED " + ", ".join(bad) if bad else f"interp_run: all {len(CASES)} checks passed")
sys.exit(1 if bad else 0)
