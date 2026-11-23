"""Cheap pre-deploy check for UE4SS Lua scripts (no Lua interpreter on this PC).

Flags lines whose double-quoted string literals are unbalanced outside a `--` comment, which catches the failure that
broke main.lua on 2026-11-23 ("unfinished string": a "\\n" escape turned into a real line break inside a literal).
Usage: python tools/luacheck_strings.py <file.lua> ...   (exit 1 on problems)
"""
import sys


def scan(path):
    problems = []
    for no, line in enumerate(open(path, encoding="utf-8"), 1):
        in_str = None
        i = 0
        while i < len(line):
            c = line[i]
            if in_str:
                if c == "\\":
                    i += 2
                    continue
                if c == in_str:
                    in_str = None
            else:
                if line.startswith("--", i):
                    break                      # rest of the line is a comment
                if line.startswith("[[", i) or line.startswith("[=", i):
                    break                      # long strings are not checked
                if c in "\"'":
                    in_str = c
            i += 1
        if in_str:
            problems.append((no, line.rstrip()[:100]))
    return problems


if __name__ == "__main__":
    bad = 0
    for p in sys.argv[1:]:
        for no, text in scan(p):
            print(f"{p}:{no}: unterminated string: {text}")
            bad += 1
    print("luacheck: " + ("OK" if not bad else f"{bad} problem(s)"))
    sys.exit(1 if bad else 0)
