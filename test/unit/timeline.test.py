"""Who was logged in when (src/timeline.py, user 2026-11-29) on a temp file and a pretend clock, and the 기록 list it names
(feed.recent_runs): a run gets the character of the last line before it; a switch noticed within one character read
after a run makes it "?"; the overlay off (a gap longer than a heartbeat) or not looking (paused, a character still to
be confirmed) is "?"; a heartbeat every 10 minutes while one stays, nothing written in between; lines older than 30
days dropped at start; the names come from the record, keys only in the file."""
import json
import os
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(W, "src"))
import timeline  # noqa: E402

LIST = "--list" in sys.argv
ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    if not cond or LIST:
        print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


tmp = tempfile.mkdtemp(prefix="timeline-test-")
path = os.path.join(tmp, "char_timeline.jsonl")
clock = [1_800_000_000.0]
now = lambda: clock[0]      # noqa: E731
A, B = "1800|검술사", "1900|수도사"
try:
    tl = timeline.Timeline(path, now)
    T0 = clock[0]
    tl.mark(A, T0)
    for s in range(30, 600, 30):
        check_written = tl.mark(A, T0 + s)
    check("the same character every 30 s: nothing more written until a heartbeat", len(tl.entries) == 1 and check_written is False)
    tl.mark(A, T0 + 600)
    check("...a heartbeat at 10 min", len(tl.entries) == 2)
    tl.mark(B, T0 + 900)                 # switch noticed at +900 (it happened somewhere in +870..+900)
    check("a switch: a line", tl.entries[-1] == (T0 + 900, B))
    check("a run at +100: A", tl.at(T0 + 100) == A)
    check("a run 10 s before the switch was noticed: ? (it may have been B already)", tl.at(T0 + 890) is None)
    check("a run 40 s before it: A", tl.at(T0 + 860) == A)
    check("a run right after it: B", tl.at(T0 + 905) == B)
    check("a run before anything was written: ?", tl.at(T0 - 5) is None)
    tl.mark(None, T0 + 1000)             # paused for want of a game
    check("paused: one line 'nobody'", tl.entries[-1] == (T0 + 1000, None) and tl.mark(None, T0 + 1100) is False)
    check("a run while paused: ?", tl.at(T0 + 1200) is None)
    check("...and one just before the pause: ? (it stopped looking right after)", tl.at(T0 + 980) is None)
    tl.mark(B, T0 + 2000)
    check("looking again: B from there", tl.at(T0 + 2010) == B)
    # the overlay gone without a word (a crash): a run long after the last line is nobody's
    check("a run 20 min after the last line (no heartbeat since: the overlay was off): ?", tl.at(T0 + 2000 + 1200) is None)
    check("...within a heartbeat (+1 min slack) still B", tl.at(T0 + 2000 + 630) == B)
    # loading frames: the loop marks only a real reading - an unconfirmed new character is None
    tl.mark(None, T0 + 2100)
    check("a character still to be confirmed (None): ?", tl.at(T0 + 2150) is None)
    # the file: keys only, read back the same
    lines = [json.loads(x) for x in open(path, encoding="utf-8")]
    check("the file: {t, key} lines only (no names)", all(set(x) == {"t", "key"} for x in lines) and lines[0]["key"] == A, str(lines[:2]))
    again = timeline.Timeline(path, now)
    check("read back: the same answers", again.at(T0 + 100) == A and again.at(T0 + 890) is None and again.at(T0 + 905) == B)
    # 30 days
    clock[0] = T0 + 31 * 86400
    old = timeline.Timeline(path, now)
    check("31 days later: the old lines dropped at start (the file too)", old.entries == [] and os.path.getsize(path) == 0)
    clock[0] = T0
    # feed.recent_runs: the names
    import feed  # noqa: E402
    events = [{"t": T0 + 100, "cmd": "execute_crafting", "arg": "론 엣지소드S", "exit": 0, "ms": 4000, "gained": 3},
              {"t": T0 + 890, "cmd": "execute_gathering", "arg": "통나무", "exit": 0, "ms": 9000, "gained": 40},
              {"t": T0 + 905, "cmd": "execute_altering", "arg": "목재", "exit": 0, "ms": 2000},
              {"t": T0 + 950, "cmd": "get_items", "exit": 0}]
    feed.game.read_events = lambda limit=400: events
    tl2 = timeline.Timeline(os.path.join(tmp, "two.jsonl"), now)
    tl2.mark(A, T0)
    tl2.mark(B, T0 + 900)
    record = {"chars": {A: {"name": "데모론"}, B: {"name": "데모수도사"}}}
    runs, _ = feed.recent_runs(tl=tl2, record=record)
    got = [(r["arg"], r["char"], r["who"]) for r in runs]
    check("recent_runs: newest first, each with its character's key and name; '?' as None",
          got == [("목재", B, "데모수도사"), ("통나무", None, None), ("론 엣지소드S", A, "데모론")], str(got))
    runs, _ = feed.recent_runs()
    check("...without a timeline: no names (as before)", all(r["char"] is None and r["who"] is None for r in runs))
except Exception:      # noqa: BLE001
    import traceback
    check("exception", False, traceback.format_exc())
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
