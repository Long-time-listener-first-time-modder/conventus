"""Prints True if the game's window is actually on screen: visible style AND not cloaked by DWM (sc6hook.dll cloaks
the window immediately when the launcher hides it; the visible style follows when the game's thread gets to it)."""
import sys, os, ctypes, ctypes.wintypes as wt
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A
h = A.game_hwnd()
cloaked = wt.DWORD(0)
if h:
    ctypes.windll.dwmapi.DwmGetWindowAttribute(wt.HWND(h), 14, ctypes.byref(cloaked), 4)   # DWMWA_CLOAKED
print(bool(h) and not cloaked.value)
