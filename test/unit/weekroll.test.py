"""The game's week turns over by itself (user 2026-11-29: Monday 06:00, Korean time) - no game, nothing of the user's:
- ws.week_start: Sunday 23:59 / Monday 05:59 the old week, 06:00 / 06:01 the new; the same on a PC set to another
  time zone (subprocesses with TZ set)
- ws.roll_week_if_due: before 06:00 nothing; at it the record's week moves on (counts 0, the bag's scroll count kept);
  the same Monday again (a manual new-week first, too) nothing; weeks missed: once, to the last
- feed.roll_week: saved at once, logged by "주 자동 넘김" (widget.py undo takes it back), a toast; an order that began
  in the old week keeps adding to it (this week's crafts start empty)
- feed.py's loop: off over a Monday -> caught up at the first look
"""
import datetime
import json
import os
import subprocess
import sys
import tempfile
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-week-")
DATA = os.path.join(TMP, "data")
os.environ["MOBINGI_WIDGET_DATA"] = DATA
sys.path.insert(0, os.path.join(W, "src"))
import weekly_scrolls as ws  # noqa: E402
import feed  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


def kst(y, mo, d, h, mi):
    return datetime.datetime(y, mo, d, h, mi, tzinfo=ws.KST).timestamp()


EDGES = [(2026, 11, 29, 23, 59), (2026, 11, 30, 5, 59), (2026, 11, 30, 6, 0), (2026, 11, 30, 6, 1)]
WANT = ["2026-11-23", "2026-11-23", "2026-11-30", "2026-11-30"]
got = [ws.week_start(kst(*e)) for e in EDGES]
check("Sun 23:59 · Mon 05:59 -> the old week (11-23); Mon 06:00 · 06:01 -> the new (11-30)", got == WANT, str(got))
check("...and a week on: Sun 12-06 23:00 -> 11-30, Mon 12-07 06:00 -> 12-07", ws.week_start(kst(2026, 12, 6, 23, 0)) == "2026-11-30" and ws.week_start(kst(2026, 12, 7, 6, 0)) == "2026-12-07")

# another time zone on the PC: the same weeks (the local hour differs, to show TZ took)
probe = ("import sys, time; sys.path.insert(0, %r); import weekly_scrolls as ws; ts = %r; "
         "print(','.join(ws.week_start(t) for t in ts), time.strftime('%%H', time.localtime(ts[2])))") % (os.path.join(W, "src"), [kst(*e) for e in EDGES])
outs = {}
for tz in ("UTC0", "PST8PDT", "JST-9"):
    r = subprocess.run([sys.executable, "-B", "-c", probe], capture_output=True, text=True, env={**os.environ, "TZ": tz})
    outs[tz] = r.stdout.split()
same = all(o and o[0] == ",".join(WANT) for o in outs.values())
check("a PC on UTC / US Pacific / Japan time: the same weeks (Monday 06:00 KST)", same, json.dumps(outs))
check("...the PC's own hour did differ (the time zone took)", len({o[1] for o in outs.values() if len(o) > 1}) > 1, json.dumps(outs))


def record(week="2026-11-26"):
    return {"version": 2, "week": week, "goals": {}, "chars_target": 1, "quests_per_item": None, "current": "k",
            "chars": {"k": {"name": "시험", "fp": {"weight": 1030, "job": "궁수"},
                            "items": {"론 엣지소드S": {"bought": 3, "used": 3, "reported": 1, "bag": 2}}}}}


d = record()
check("before 06:00 Monday: nothing moves", ws.roll_week_if_due(d, kst(2026, 11, 30, 5, 59)) is None and d["week"] == "2026-11-26")
w = ws.roll_week_if_due(d, kst(2026, 11, 30, 6, 0))
it = d["chars"]["k"]["items"]["론 엣지소드S"]
check("06:00 Monday: the week moves on to 11-30, counts 0, the bag's scroll count kept", w == "2026-11-30" and d["week"] == "2026-11-30"
      and it["bought"] == it["used"] == it["reported"] == 0 and it["bag"] == 2, json.dumps(d["chars"]["k"]["items"], ensure_ascii=False))
check("...again the same Monday: nothing", ws.roll_week_if_due(d, kst(2026, 11, 30, 9, 0)) is None)
m = record("2026-11-30")                      # a manual new-week 2026-11-30 before the overlay looked
check("a manual new-week to the same Monday first: not moved again", ws.roll_week_if_due(m, kst(2026, 11, 30, 6, 1)) is None and m["chars"]["k"]["items"]["론 엣지소드S"]["reported"] == 1)
c = record("2026-11-02")
check("weeks missed (11-02 -> 11-30): once, to the last", ws.roll_week_if_due(c, kst(2026, 11, 30, 7, 0)) == "2026-11-30" and ws.roll_week_if_due(c, kst(2026, 11, 30, 7, 0)) is None)

# feed.roll_week: saved, logged, a toast; widget.py undo takes it back
emitted = []
feed.emit = emitted.append
r = record()
ws.save(r, "test")
got = feed.roll_week(r, kst(2026, 11, 30, 6, 0))
check("feed.roll_week: the record saved at once (by 주 자동 넘김)", got == "2026-11-30" and ws.load()["week"] == "2026-11-30" and ws.load()["updated_by"] == "주 자동 넘김")
with open(ws.EDITS_PATH, encoding="utf-8") as fh:
    entry = [json.loads(x) for x in fh][-1]
check("...logged: new-week, by 주 자동 넘김, its changes", entry["cmd"] == "new-week" and entry["by"] == "주 자동 넘김" and entry["week"] == "2026-11-30"
      and any(ch[0] == ["week"] and ch[1] == "2026-11-26" for ch in entry["changes"]))
check("...a toast: 새 주 시작 (11-30)", any(e.get("type") == "notify" and "새 주 시작 (11-30)" in e.get("text", "") for e in emitted))
check("...not twice", feed.roll_week(ws.load(), kst(2026, 11, 30, 6, 30)) is None)
env = {**os.environ, "MOBINGI_WIDGET_DATA": DATA, "MOBINGI_WIDGET_USER_DATA": os.path.join(TMP, "ud"), "APPDATA": os.path.join(TMP, "appdata"), "PYTHONIOENCODING": "utf-8"}
p = subprocess.run([sys.executable, "-B", os.path.join(W, "src", "widget.py"), "undo", "--json"], capture_output=True, env=env)
back = ws.load()
check("widget.py undo takes the automatic roll back (week 11-26, reported 1)", p.returncode == 0 and back["week"] == "2026-11-26"
      and back["chars"]["k"]["items"]["론 엣지소드S"]["reported"] == 1, (p.stdout + p.stderr).decode("utf-8", "replace")[:200])

# scrolls carry over, unreported started quests are dropped (user 2026-11-29)
d = record()                                   # 론 엣지소드S: bought 3 · used 3 · reported 1 · bag 2
d["chars"]["k"]["items"]["크레센트 엣지소드"] = {"bought": 3, "used": 1, "reported": 0, "bag": 2}
check("unreported_used: a used scroll and no report -> its quest is at stake", ws.unreported_used(d) == [("k", "크레센트 엣지소드")])
ws.new_week(d, "2026-11-30")
cr = d["chars"]["k"]["items"]["크레센트 엣지소드"]
check("new_week: the bag's scrolls carry over (carried 2), counts 0", cr["carried"] == 2 and cr["bought"] == cr["used"] == cr["reported"] == 0)
check("have_scrolls: bought + carried (2 usable before buying any)", ws.have_scrolls(cr) == 2)
comp = ws.completion(d, ["크레센트 엣지소드"])
check("completion: the carried scrolls count as had (2/3)", comp["chars"]["k"]["bought"] == 2, json.dumps(comp["chars"]["k"]))
m2 = {"version": 2, "week": "w", "goals": {}, "chars": {"a": {"name": "a", "last_seen": None, "fp": {"weight": 1, "job": "x"}, "items": {"x": {"bought": 0, "used": 0, "reported": 0, "carried": 2, "bag": 2}}},
                                                      "b": {"name": "b", "last_seen": None, "fp": {"weight": 1, "job": "x"}, "items": {}}}}
ws.merge(m2, "a", "b")
check("merge: carried goes with the others", m2["chars"]["b"]["items"]["x"]["carried"] == 2)
check("reset_soon: Sun 23:59 no (6 h 01 m), Mon 00:00 / 05:59 yes, 06:00 no", not ws.reset_soon(kst(2026, 11, 29, 23, 59)) and ws.reset_soon(kst(2026, 11, 30, 0, 0))
      and ws.reset_soon(kst(2026, 11, 30, 5, 59)) and not ws.reset_soon(kst(2026, 11, 30, 6, 0)))
r = record()
r["chars"]["k"]["items"]["크레센트 엣지소드"] = {"bought": 3, "used": 1, "reported": 0, "bag": 2}
risk = feed.at_risk(r, "k", kst(2026, 11, 30, 3, 0))
check("at_risk 3 h before: this character's started, unreported quest, 3 hours", risk and risk["mine"] == ["크레센트 엣지소드"] and risk["count"] == 1 and risk["hours"] == 3.0, json.dumps(risk, ensure_ascii=False))
check("...not near the reset: none", feed.at_risk(r, "k", kst(2026, 11, 29, 12, 0)) is None)
ws.save(r, "test")
emitted.clear()
feed.roll_week(r, kst(2026, 11, 30, 6, 0))
with open(ws.EDITS_PATH, encoding="utf-8") as fh:
    entry = [json.loads(x) for x in fh][-1]
check("the roll: the dropped quest logged (lost), the toast says so and that scrolls carry over",
      entry.get("lost") == [["시험", "크레센트 엣지소드"]] and any("지난주 미보고 1건은 사라짐" in e.get("text", "") and "이월" in e.get("text", "") for e in emitted),
      json.dumps([entry.get("lost"), [e.get("text") for e in emitted]], ensure_ascii=False))

# the wings day (and the automatic check's "new day"): from the game's daily reset, 06:00 Korean time when unset
wt = feed.WingsTracker()
wt.data["reset"] = None
check("wings day, unset: 06:00 KST (Mon 05:59 -> Sunday's, 06:00 -> Monday's)", wt.day(kst(2026, 11, 30, 5, 59)) == "2026-11-29" and wt.day(kst(2026, 11, 30, 6, 0)) == "2026-11-30")
check("...and the tooltip is told 06:00 (it said '미정 — 자정으로 셉니다' while counting from 06:00)",
      wt.summary({"chars": {}}, "k", kst(2026, 11, 30, 7, 0))["reset"] == "06:00")
wt.data["reset"] = "00:00"
check("...a time set by the user stays (00:00: Mon 05:59 -> Monday's)", wt.day(kst(2026, 11, 30, 5, 59)) == "2026-11-30"
      and wt.summary({"chars": {}}, "k", kst(2026, 11, 30, 7, 0))["reset"] == "00:00")
wt.data["reset"] = None
probe2 = ("import sys; sys.path.insert(0, %r); import feed; w = feed.WingsTracker(); w.data['reset'] = None; "
          "print(w.day(%r), w.day(%r))") % (os.path.join(W, "src"), kst(2026, 11, 30, 5, 59), kst(2026, 11, 30, 6, 0))
r2 = subprocess.run([sys.executable, "-B", "-c", probe2], capture_output=True, text=True, env={**os.environ, "TZ": "PST8PDT", "MOBINGI_WIDGET_DATA": os.path.join(TMP, "d2")})
check("...on a PC on US Pacific time: the same days", r2.stdout.split() == ["2026-11-29", "2026-11-30"], r2.stdout + r2.stderr[-200:])

# an order that began in the old week adds to it (Order.week): the new week's crafts start empty
ws.crafted_add("2026-11-23", "k", "론 엣지소드S", 6, "위젯 주문")
check("an order begun in the old week: its crafts stay there; the new week starts empty",
      ws.crafted(ws.crafted_load("2026-11-23"), "k", "론 엣지소드S") == 6 and ws.crafted(ws.crafted_load("2026-11-30"), "k", "론 엣지소드S") == 0)

# feed.py's loop: off over a Monday -> caught up at the first look
emitted.clear()
feed.stdin_reader = lambda: None
feed.watch_game_window = lambda *a, **k: None
feed.watch_files = lambda *a, **k: None
feed.refresh_catalog = lambda: False
feed.read_recipes = lambda: {}
feed.read_info = lambda: {"LivingSkills": []}
feed.read_quests = lambda: {}
feed.read_stock = lambda places=None: ({}, {}, {})
feed.read_wings = lambda: None
feed.read_works = lambda: None
feed.recent_runs = lambda *a, **k: ([], 0)
ws.save(record("2026-11-02"), "test")
th = threading.Thread(target=feed.main, daemon=True)
th.start()
end = time.time() + 8
while time.time() < end and not any(e.get("type") == "notify" for e in emitted):
    time.sleep(0.05)
due = ws.week_start()
check("feed loop: started weeks after the record's week -> caught up to this week's Monday (%s), said once" % due,
      ws.load()["week"] == due and sum(1 for e in emitted if e.get("type") == "notify" and "새 주 시작" in e.get("text", "")) == 1)
feed.COMMANDS.put({"cmd": "quit"})
th.join(5)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
