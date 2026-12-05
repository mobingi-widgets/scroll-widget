"""보고 자동 체크 (user 2026-11-29) - EXP and stock replayed on a stand-in, no game, nothing of the user's:
- skill_rise across a level; ready_items (a consumable at its count, gear by this week's crafts or the tracker)
- AutoCheck.look: a consumable that fell by its count with its skill's EXP up -> +1; gear with EXP up and no material
  going -> +1; crafting (materials going) -> nothing; two ready items of one skill -> asked; a rise too small or two
  reports at once -> nothing; never across a gap (3 min, a new day, another character, a stock read from before
  the chain - the connector reopened); the stock is read only when a rise is worth judging
- the record: +1 marked by 자동 체크 and an edit entry; the overlay's 되돌리기 takes it back once; widget.py undo
  reads the same entry
- feed.py's loop (stand-in reads): looks every EXP_EVERY s while something is ready, records and says so; the
  connector closing and reopening starts the baseline again
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-autocheck-")
DATA = os.path.join(TMP, "data")
os.environ["MOBINGI_WIDGET_DATA"] = DATA
sys.path.insert(0, os.path.join(W, "src"))
import autocheck  # noqa: E402
import game  # noqa: E402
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


KEY = "1030|궁수"
# the game's current week: feed.py moves an older record on to it (ws.roll_week_if_due - counts to 0, so nothing is
# ready); a fixed date broke this at the first Monday 06:00 reset after it (2026-11-30)
WEEK = ws.week_start()
SWORD, CRES, PARTS, KIT = "론 엣지소드S", "크레센트 엣지소드", "마법 유탄 부품", "전문 캠프파이어 키트"
SMITH, HANDI = "대장 기술", "핸디크래프트"
RECIPES = {SWORD: {"kind": "craft", "per": 1, "ingredients": [("강철괴", 5), ("가죽", 2)]},
           CRES: {"kind": "craft", "per": 1, "ingredients": [("강철괴", 4)]},
           PARTS: {"kind": "craft", "per": 5, "ingredients": [("마나석", 3)]}}


def record(reported=None):
    items = {i: {"bought": 3, "used": 3, "reported": (reported or {}).get(i, 0), "bag": 0} for i in (SWORD, CRES, PARTS, KIT)}
    return {"version": 2, "week": WEEK, "goals": {}, "chars_target": 1, "quests_per_item": None, "current": KEY,
            "chars": {KEY: {"name": "시험", "fp": {"weight": 1030, "job": "궁수", "combat": 1}, "provisional": False,
                            "candidates": [], "items": items}}}


def sk(smith=(30, 1000, 10000), handi=(30, 1000, 10000)):
    return {SMITH: {"DisplayName": SMITH, "Level": smith[0], "Exp": smith[1], "MaxExp": smith[2]},
            HANDI: {"DisplayName": HANDI, "Level": handi[0], "Exp": handi[1], "MaxExp": handi[2]}}


NOTALLY = {"week": WEEK, "chars": {}}
TALLY1 = {"week": WEEK, "chars": {KEY: {SWORD: 6}}}
TALLY2 = {"week": WEEK, "chars": {KEY: {SWORD: 6, CRES: 6}}}
STOCK = {"강철괴": 100, "가죽": 50, "마나석": 90, PARTS: 40}

# ---------------------------------------------------------------- pieces
r = autocheck.skill_rise
check("skill_rise: same level", r({"Level": 30, "Exp": 100, "MaxExp": 9000}, {"Level": 30, "Exp": 1171, "MaxExp": 9000}) == 1071)
check("skill_rise: across one level", r({"Level": 30, "Exp": 9800, "MaxExp": 10000}, {"Level": 31, "Exp": 1207, "MaxExp": 11000}) == 1407)
check("skill_rise: two levels, or missing fields -> cannot tell", r({"Level": 30, "Exp": 1, "MaxExp": 2}, {"Level": 32, "Exp": 1}) is None and r({}, {"Level": 1}) is None)
rd = autocheck.ready_items(record(), KEY, {}, STOCK, TALLY1, 3)
check("ready: a consumable at its count (40 >= 30), gear by this week's crafts (6)", rd == {PARTS: "consumable", SWORD: "gear"}, json.dumps(rd, ensure_ascii=False))
rd = autocheck.ready_items(record({SWORD: 1}), KEY, {}, {**STOCK, PARTS: 20}, TALLY1, 3)
check("ready: reported already, or below its count -> not ready", rd == {}, json.dumps(rd, ensure_ascii=False))
rd = autocheck.ready_items(record(), KEY, {CRES: {"count": 6, "goal": 6, "ready": True}}, {}, NOTALLY, 3)
check("ready: gear by the tracker's count", rd == {CRES: "gear"})


# ---------------------------------------------------------------- looks
class Reads:
    def __init__(self, stock):
        self.stock, self.n = dict(stock), 0

    def __call__(self):
        self.n += 1
        return dict(self.stock)


def run(steps, rec=None, tally=TALLY1, start=None):
    """steps: (t, skills, stock_now, day, key, stock_at) - the looks; -> events of each look, reads made"""
    ac = autocheck.AutoCheck()
    out, before, reads = [], dict(start or STOCK), 0
    for t, skills, now, day, key, stock_at in steps:
        rs = Reads(now)
        ev, read = ac.look(t, day, key, skills, rec or record(), {}, tally, RECIPES, 3, before, stock_at, rs)
        reads += rs.n
        if read is not None:
            before = read
        out.append(ev)
    return out, reads


D = "2026-11-29"
ev, reads = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(handi=(30, 2071, 10000)), {**STOCK, PARTS: 10}, D, KEY, 105)])
check("consumable: fell 40 -> 10 (its count, 30) and 핸디크래프트 +1,071 -> reported", ev[0] == [] and len(ev[1]) == 1
      and ev[1][0]["type"] == "auto-report" and ev[1][0]["item"] == PARTS and ev[1][0]["kind"] == "consumable", json.dumps(ev, ensure_ascii=False))
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(handi=(30, 2071, 10000)), {**STOCK, PARTS: 35}, D, KEY, 105)])
check("consumable: fell less than its count -> nothing", ev[1] == [])
ev, reads = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(handi=(30, 1500, 10000)), {**STOCK, PARTS: 10}, D, KEY, 105)])
check("a rise too small (+500) -> nothing, and the stock is not read for it", ev[1] == [] and reads == 0)
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(smith=(30, 2407, 10000)), STOCK, D, KEY, 105)])
check("gear: 대장 +1,407, no material going -> reported", len(ev[1]) == 1 and ev[1][0]["item"] == SWORD and ev[1][0]["kind"] == "gear")
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(smith=(30, 2200, 10000)), {**STOCK, "강철괴": 70}, D, KEY, 105)])
check("gear: EXP up while materials went (a craft) -> nothing", ev[1] == [])
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(smith=(30, 2300, 10000)), STOCK, D, KEY, 105)], tally=TALLY2)
check("two ready items of the skill (+1,300 fits both) -> asked which", len(ev[1]) == 1 and ev[1][0]["type"] == "auto-ask"
      and set(ev[1][0]["items"]) == {SWORD, CRES}, json.dumps(ev, ensure_ascii=False))
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(smith=(30, 3814, 10000)), STOCK, D, KEY, 105)])
check("two reports at once (+2,814) -> nothing", ev[1] == [])
ev, _ = run([(100, sk(smith=(30, 9800, 10000)), STOCK, D, KEY, 90), (110, sk(smith=(31, 1207, 11000)), STOCK, D, KEY, 105)])
check("a report across a level-up -> reported", len(ev[1]) == 1 and ev[1][0]["item"] == SWORD)
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (290, sk(smith=(30, 2407, 10000)), STOCK, D, KEY, 280)])
check("more than 3 minutes between looks -> not judged", ev[1] == [])
ev, _ = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(smith=(30, 2407, 10000)), STOCK, "2026-11-30", KEY, 105)])
check("a new day between looks -> not judged", ev[1] == [])
ev, _ = run([(100, sk(), STOCK, D, "999|다른", 90), (110, sk(smith=(30, 2407, 10000)), STOCK, D, KEY, 105)])
check("another character at the look before -> not judged", ev[1] == [])
ac = autocheck.AutoCheck()
ac.look(100, D, KEY, sk(), record(), {}, TALLY1, RECIPES, 3, STOCK, 90, Reads(STOCK))
ac.reset("connector")
e1, _ = ac.look(400, D, KEY, sk(smith=(30, 2407, 10000)), record(), {}, TALLY1, RECIPES, 3, STOCK, 90, Reads(STOCK))
check("after a reset (the connector reopened): the first look only starts a chain (and asks for a stock read)", e1 == [] and ac.started())
e2, _ = ac.look(410, D, KEY, sk(smith=(30, 3814, 10000)), record(), {}, TALLY1, RECIPES, 3, STOCK, 90, Reads(STOCK))
check("...a rise judged against a stock read from before the chain -> not judged", e2 == [])
e3, _ = ac.look(420, D, KEY, sk(smith=(30, 5221, 10000)), record(), {}, TALLY1, RECIPES, 3, STOCK, 405, Reads(STOCK))
check("...with a stock read inside the chain -> judged again", len(e3) == 1 and e3[0]["item"] == SWORD)

# the feed's weight watch (stockfast) reads the stock again as soon as a report lightens the bag: by the look that
# sees the EXP rise, the feed's latest stock is already after the report (2026-11-29: 유탄 부품 missed, the gear
# handed in with it caught). The look judges against the stock it knew at the look before.
def run_fast(steps, tally=TALLY1):
    """steps: (t, skills, feed_stock, feed_stock_at, stock_now) - what the feed's cache holds at each look"""
    ac = autocheck.AutoCheck()
    out = []
    for t, skills, cached, cached_at, now in steps:
        ev, _ = ac.look(t, D, KEY, skills, record(), {}, tally, RECIPES, 3, cached, cached_at, Reads(now))
        out.append(ev)
    return out
AFTER = {**STOCK, PARTS: 10}
ev = run_fast([(100, sk(), STOCK, 90, STOCK), (110, sk(), STOCK, 105, STOCK),
               (120, sk(handi=(30, 2071, 10000)), AFTER, 114, AFTER)])
check("stockfast: the cache already after the report (40 -> 10 read at 114) -> 유탄 부품 still reported (against the look before)",
      len(ev[2]) == 1 and ev[2][0]["item"] == PARTS and ev[2][0]["kind"] == "consumable", json.dumps(ev, ensure_ascii=False))
ev = run_fast([(100, sk(), STOCK, 90, STOCK), (110, sk(), STOCK, 105, STOCK),
               (120, sk(smith=(30, 2407, 10000), handi=(30, 2071, 10000)), AFTER, 114, AFTER)])
check("...유탄 부품 and a piece of gear at once (two skills) -> both reported",
      sorted(e["item"] for e in ev[2]) == sorted([PARTS, SWORD]), json.dumps(ev, ensure_ascii=False))
ev = run_fast([(100, sk(), STOCK, 90, STOCK), (110, sk(), STOCK, 105, STOCK),
               (120, sk(handi=(30, 2071, 10000)), AFTER, 114, AFTER),
               (130, sk(handi=(30, 3142, 10000)), {**AFTER, PARTS: 10}, 114, {**AFTER, PARTS: 10})])
check("...the next rise is judged against the read made then (10 -> 10: no second report)", ev[3] == [], json.dumps(ev, ensure_ascii=False))
ev = run_fast([(100, sk(), STOCK, 90, STOCK), (110, sk(), STOCK, 105, STOCK),
               (120, sk(smith=(30, 2200, 10000)), {**STOCK, "강철괴": 70}, 114, {**STOCK, "강철괴": 70})])
check("...a craft (materials went, read at once) is still not a report", ev[2] == [], json.dumps(ev, ensure_ascii=False))

# two reports on one skill at once (user 2026-11-29: 키트 + 유탄 부품, both 핸디크래프트 - the rise is the sum)
BOTH = {**STOCK, PARTS: 40, KIT: 18}
ev = run([(100, sk(), BOTH, D, KEY, 90), (110, sk(handi=(30, 3000, 10000)), {**BOTH, PARTS: 10, KIT: 9}, D, KEY, 105)], start=BOTH)
check("키트 (9 went) + 유탄 부품 (30 went), 핸디크래프트 +2,000 (both rewards) -> both reported, each its own",
      sorted(e["item"] for e in ev[0][1]) == sorted([PARTS, KIT]) and all(e["type"] == "auto-report" for e in ev[0][1]), json.dumps(ev[0], ensure_ascii=False))
ev = run([(100, sk(), BOTH, D, KEY, 90), (110, sk(handi=(30, 3000, 10000)), {**BOTH, PARTS: 10}, D, KEY, 105)], start=BOTH)
check("...only 유탄 부품 went, the rise worth both (키트 still held, not grown) -> asked (유탄 + 키트 as a set)",
      len(ev[0][1]) == 1 and ev[0][1][0]["type"] == "auto-ask" and sorted(ev[0][1][0]["sets"][0]) == sorted([PARTS, KIT]), json.dumps(ev[0], ensure_ascii=False))
ev = run([(100, sk(), BOTH, D, KEY, 90), (110, sk(handi=(30, 5000, 10000)), {**BOTH, PARTS: 10, KIT: 9}, D, KEY, 105)], start=BOTH)
check("...a rise past both rewards together (+4,000) -> nothing", ev[0][1] == [], json.dumps(ev[0], ensure_ascii=False))
ev = run([(100, sk(), BOTH, D, KEY, 90), (110, sk(handi=(30, 2071, 10000)), {**BOTH, PARTS: 10}, D, KEY, 105)], start=BOTH)
check("...one reward's rise (+1,071) with 유탄 부품 gone -> 유탄 부품 alone (키트 held is not asked about)",
      [e["item"] for e in ev[0][1] if e["type"] == "auto-report"] == [PARTS], json.dumps(ev[0], ensure_ascii=False))
ev = run([(100, sk(), STOCK, D, KEY, 90), (110, sk(smith=(30, 3700, 10000)), STOCK, D, KEY, 105)], tally=TALLY2)
check("two pieces of gear on one skill (대장 +2,700 = both rewards, materials untouched) -> both reported",
      sorted(e["item"] for e in ev[0][1] if e["type"] == "auto-report") == sorted([SWORD, CRES]), json.dumps(ev[0], ensure_ascii=False))
ev = run([(100, sk(), {**STOCK, PARTS: 0, KIT: 18}, D, KEY, 90), (110, sk(handi=(30, 2000, 10000)), {**STOCK, PARTS: 0, KIT: 18}, D, KEY, 105)], start={**STOCK, PARTS: 0, KIT: 18})
check("...키트 held, nothing went (maybe alone) -> nothing (no evidence at all)", ev[0][1] == [], json.dumps(ev[0], ensure_ascii=False))

# ---------------------------------------------------------------- the record, undo
rec = record()
eid = autocheck.record_report(rec, KEY, SWORD, 1407)
it = rec["chars"][KEY]["items"][SWORD]
check("record: +1, marked by 자동 체크", it["reported"] == 1 and it["edited"]["reported"]["by"] == "자동 체크")
with open(autocheck.EDITS, encoding="utf-8") as fh:
    entry = [json.loads(x) for x in fh][-1]
check("...an edit entry (widget.py's format): auto-report, its changes", entry["id"] == eid and entry["cmd"] == "auto-report"
      and any(c[0] == ["chars", KEY, "items", SWORD, "reported"] and c[1] == 0 and c[2] == 1 for c in entry["changes"]))
check("되돌리기: back to 0, the mark gone", autocheck.undo(rec, eid) and rec["chars"][KEY]["items"][SWORD]["reported"] == 0
      and "reported" not in rec["chars"][KEY]["items"][SWORD].get("edited", {}))
check("...once only", autocheck.undo(rec, eid) is False)
rec = record()
eid = autocheck.record_report(rec, KEY, PARTS, 1071)
ws.save(rec, "test")
env = {**os.environ, "MOBINGI_WIDGET_DATA": DATA, "MOBINGI_WIDGET_USER_DATA": os.path.join(TMP, "ud"), "APPDATA": os.path.join(TMP, "appdata"),
       "PYTHONIOENCODING": "utf-8"}
p = subprocess.run([sys.executable, "-B", os.path.join(W, "src", "widget.py"), "undo", "--json"], capture_output=True, env=env)
back = ws.load()["chars"][KEY]["items"][PARTS]["reported"]
check("widget.py undo takes an automatic check back too", p.returncode == 0 and back == 0, (p.stdout + p.stderr).decode("utf-8", "replace")[:300])

# ---------------------------------------------------------------- feed.py's loop
emitted = []
feed.emit = emitted.append
feed.stdin_reader = lambda: None
feed.watch_game_window = lambda *a, **k: None
feed.watch_files = lambda *a, **k: None
feed.refresh_catalog = lambda: False
feed.EVERY.update({"fast": 3, "stock": 3, "works": 999, "recipes": 999})   # (the loop sleeps at least 1 s)
feed.EXP_EVERY = 0.15
state = {"skills": sk(), "stock": {**STOCK, PARTS: 10}, "closed": False, "infos": 0, "stocks": 0}   # only the sword is ready


def info(fresh=False):
    if state["closed"]:
        raise game.MMError("get_my_info -> exit 5", 5)
    state["infos"] += 1
    return {"Vitals": {"InventoryWeightMax": 1030}, "EnabledCombatJobDisplayName": "궁수", "CombatScore": 1,
            "LivingSkills": list(state["skills"].values())}


def stock(places=None):
    if state["closed"]:
        raise game.MMError("get_items -> exit 5", 5)
    state["stocks"] += 1
    return dict(state["stock"]), {}, {}


feed.read_info = info
feed.read_stock = stock
feed.read_recipes = lambda: RECIPES
feed.gather.gatherable = lambda call: {}         # the 채집 100 menu lines: never the real game (it reached it - 2026-12-01)
feed.read_quests = lambda: {}
feed.read_wings = lambda: 100
feed.read_works = lambda: {}
feed.read_weight = lambda: None                  # (the bag's weight alone: never the real game either)
feed.recent_runs = lambda *a, **k: ([], 0)
ws.save(record(), "test")
ws.crafted_add(WEEK, KEY, SWORD, 6, "test")
th = threading.Thread(target=feed.main, daemon=True)
th.start()


def wait_for(pred, secs=8):
    end = time.time() + secs
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


wait_for(lambda: any(e.get("type") == "snapshot" and e.get("connector") == "ok" for e in emitted))
time.sleep(1.5)                                     # a chain of looks with its own stock read
before_infos = state["infos"]
time.sleep(3.0)
ready_reads = state["infos"] - before_infos
state["skills"] = sk(smith=(30, 2407, 10000))       # a 론 엣지소드S report: 대장 +1,407, nothing else moves
ok_rep = wait_for(lambda: any(e.get("type") == "auto-report" for e in emitted))
ev = next((e for e in emitted if e.get("type") == "auto-report"), {})
check("feed: the report is seen and said (auto-report, the item, the character, an id)", ok_rep and ev.get("item") == SWORD and ev.get("char") == "시험" and ev.get("id"))
check("feed: ...and recorded (+1, by 자동 체크)", wait_for(lambda: ws.load()["chars"][KEY]["items"][SWORD]["reported"] == 1))
time.sleep(1.2)                                     # nothing ready now (reported): the usual reads only
before_infos = state["infos"]
time.sleep(3.0)
idle_reads = state["infos"] - before_infos
check("feed: something ready -> get_my_info more often than with nothing ready", ready_reads > idle_reads, "%d vs %d in 3 s" % (ready_reads, idle_reads))
feed.COMMANDS.put({"cmd": "auto-undo", "id": ev.get("id")})
check("feed: 되돌리기 from the overlay -> 0 again", wait_for(lambda: ws.load()["chars"][KEY]["items"][SWORD]["reported"] == 0))
emitted.clear()
state["closed"] = True                               # the connector closes...
wait_for(lambda: any(e.get("type") == "snapshot" and e.get("connector") == "off" for e in emitted))
state["skills"] = sk(smith=(30, 3814, 10000))        # ...a report meanwhile (checked by hand)...
time.sleep(0.5)
state["closed"] = False                              # ...and it reopens
wait_for(lambda: any(e.get("type") == "snapshot" and e.get("connector") == "ok" for e in emitted[-3:]))
time.sleep(1.5)
check("feed: a report while the connector was closed is not judged after it reopens", not any(e.get("type") == "auto-report" for e in emitted))
feed.COMMANDS.put({"cmd": "quit"})
th.join(5)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
