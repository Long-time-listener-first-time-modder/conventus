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


def block_balance(path):
    """Count Lua block openers vs closers outside strings/comments: function, if, do (covers for/while), repeat
    against end/until. Returns (openers, closers, line where closers first exceeded openers or None)."""
    import re
    opened = closed = 0
    first_neg = None
    for no, line in enumerate(open(path, encoding="utf-8"), 1):
        code, in_str, i = [], None, 0
        while i < len(line):                      # strip strings and comments
            c = line[i]
            if in_str:
                if c == "\\":
                    i += 2
                    continue
                if c == in_str:
                    in_str = None
                i += 1
                continue
            if line.startswith("--", i):
                break
            if c in "\"'":
                in_str = c
                i += 1
                continue
            code.append(c)
            i += 1
        for w in re.findall(r"[A-Za-z_][A-Za-z0-9_]*", "".join(code)):
            if w in ("function", "if", "do", "repeat"):
                opened += 1
            elif w in ("end", "until"):
                closed += 1
        if closed > opened and first_neg is None:
            first_neg = no
    return opened, closed, first_neg


if __name__ == "__main__":
    bad = 0
    for p in sys.argv[1:]:
        for no, text in scan(p):
            print(f"{p}:{no}: unterminated string: {text}")
            bad += 1
        opened, ends, first_neg = block_balance(p)
        if opened != ends:
            print(f"{p}: block openers (function/if/do/repeat) = {opened}, closers (end/until) = {ends}"
                  + (f"; first excess closer near line {first_neg}" if first_neg else ""))
            bad += 1
    print("luacheck: " + ("OK" if not bad else f"{bad} problem(s)"))
    sys.exit(1 if bad else 0)
