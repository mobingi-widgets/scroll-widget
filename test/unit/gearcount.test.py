"""Equipment held = this week's crafts (user 2026-11-29: "장비 제작이 완료되면 다시 재료가 부족한 상태로 뜨는 거죠?") -
no game, nothing of the user's:
- feed.build: gear that never shows in get_items counts this week's crafts less what was reported (the tracker's
  count first, a consumable's stock as before) - its materials are not asked for again, its state is "report",
  the row says where the count comes from; the character's material ledger leaves it out
- ledger.demand (every character): the same - made, not yet reported equipment covers its quests
- 직접 만든 수 (crafted-add): +n / −n on this week's crafts by hand ("손 입력"), never below 0, a known character only
"""
import json
import os
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-gear-")
os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "data")
sys.path.insert(0, os.path.join(W, "src"))
import feed  # noqa: E402
import ledger  # noqa: E402
import weekly_scrolls as ws  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


KEY = "1030|궁수"
WEEK = "2026-11-26"
SWORD, CRES, PARTS = "론 엣지소드S", "크레센트 엣지소드", "마법 유탄 부품"
RECIPES = {SWORD: {"kind": "craft", "per": 1, "ingredients": [("강철괴", 5), ("가죽", 2)]},
           CRES: {"kind": "craft", "per": 1, "ingredients": [("강철괴", 4)]},
           PARTS: {"kind": "craft", "per": 5, "ingredients": [("마나석", 3)]}}


def record(reported=None):
    items = {i: {"bought": 3, "used": 3, "reported": (reported or {}).get(i, 0), "bag": 0} for i in (SWORD, CRES, PARTS)}
    return {"version": 2, "week": WEEK, "goals": {}, "chars_target": 1, "quests_per_item": None, "current": KEY,
            "chars": {KEY: {"name": "시험", "fp": {"weight": 1030, "job": "궁수", "combat": 1}, "provisional": False,
                            "candidates": [], "items": items}}}


STOCK = {"강철괴": 40, "가죽": 30, "마나석": 60}
tr = feed.ExpTracker(WEEK)


def row(snap, item):
    return next(i for i in snap["items"] if i["item"] == item)


none = feed.build(record(), KEY, RECIPES, STOCK, {}, {}, {}, tr, {}, {"week": WEEK, "chars": {}})
made = feed.build(record(), KEY, RECIPES, STOCK, {}, {}, {}, tr, {}, {"week": WEEK, "chars": {KEY: {SWORD: 6}}})
s0, s1 = row(none, SWORD), row(made, SWORD)
check("nothing made: 론 엣지소드S needs its materials (강철괴 30)", any(m["name"] == "강철괴" and m["need"] == 30 for m in s0["materials"]), json.dumps(s0["materials"], ensure_ascii=False))
check("made 6 this week: held 6 (this week's crafts), nothing asked for, state report", s1["count"] == 6 and s1["have_from"] == "crafted"
      and s1["crafted"] == 6 and all(m["need"] == 0 for m in s1["materials"]) and s1["state"] == "report", json.dumps(s1, ensure_ascii=False)[:300])
led0 = {m["name"]: m["need"] for m in none["shared_materials"]}
led1 = {m["name"]: m["need"] for m in made["shared_materials"]}
check("the character's ledger: 강철괴 30 + 24 -> only 크레센트's 24 once the sword is made", led0.get("강철괴") == 54 and led1.get("강철괴") == 24, f"{led0.get('강철괴')} -> {led1.get('강철괴')}")
rep = feed.build(record({SWORD: 1}), KEY, RECIPES, STOCK, {}, {}, {}, tr, {}, {"week": WEEK, "chars": {KEY: {SWORD: 6}}})
check("reported once: done (the 6 made went to the board)", row(rep, SWORD)["state"] == "done")
trk = feed.build(record(), KEY, RECIPES, STOCK, {}, {SWORD: {"count": 2, "goal": 6, "ready": False}}, {}, tr, {}, {"week": WEEK, "chars": {KEY: {SWORD: 6}}})
check("the tracker's count first (2, not the 6 of the tally)", row(trk, SWORD)["count"] == 2 and row(trk, SWORD)["have_from"] == "tracker")
p = row(feed.build(record(), KEY, RECIPES, {**STOCK, PARTS: 12}, {}, {}, {}, tr, {}, {"week": WEEK, "chars": {}}), PARTS)
check("a consumable: its stock, as before", p["count"] == 12 and p["have_from"] == "stock")
check("another week's tally counts nothing", row(feed.build(record(), KEY, RECIPES, STOCK, {}, {}, {}, tr, {}, ws.crafted_load("x")), SWORD)["crafted"] == 0)

d0 = ledger.demand(record(), RECIPES, STOCK, {}, main_key=KEY, per_week=3)
d1 = ledger.demand(record(), RECIPES, STOCK, {}, main_key=KEY, per_week=3, tally={"week": WEEK, "chars": {KEY: {SWORD: 6}}})
check("ledger.demand (every character): the made sword's materials drop out (강철괴 54 -> 24)", d0["main"].get("강철괴") == 54 and d1["main"].get("강철괴") == 24,
      f"{d0['main'].get('강철괴')} -> {d1['main'].get('강철괴')}")
check("...without a tally: as before", ledger.demand(record(), RECIPES, STOCK, {}, main_key=KEY, per_week=3, tally=None)["main"] == d0["main"])

# 직접 만든 수
ws.save(record(), "test")
feed.record_cmd({"cmd": "crafted-add", "key": KEY, "item": SWORD, "n": 3}, KEY)
t = ws.crafted_load(WEEK)
check("직접 만든 수 +3 -> 3, by 손 입력", ws.crafted(t, KEY, SWORD) == 3 and t.get("updated_by") == "손 입력")
feed.record_cmd({"cmd": "crafted-add", "key": KEY, "item": SWORD, "n": -5}, KEY)
check("...−5 -> 0 (never below)", ws.crafted(ws.crafted_load(WEEK), KEY, SWORD) == 0)
feed.record_cmd({"cmd": "crafted-add", "key": "999|없음", "item": SWORD, "n": 2}, KEY)
feed.record_cmd({"cmd": "crafted-add", "key": KEY, "item": "없는 품목", "n": 2}, KEY)
check("...an unknown character or item: nothing", ws.crafted_load(WEEK)["chars"].get("999|없음") is None and ws.crafted(ws.crafted_load(WEEK), KEY, "없는 품목") == 0)
feed.record_cmd({"cmd": "crafted-add", "key": KEY, "item": SWORD, "n": 2}, None)
check("...any character, not only the one logged in", ws.crafted(ws.crafted_load(WEEK), KEY, SWORD) == 2)

# the 품목 rows town by town (user 2026-11-29): catalog town_order (이멘마하 -> ... -> 티르코네일, the suggested level
# high to low), the catalog's own order inside a town - the snapshot's items in that order (the tab and the grid read it)
towns = [i["town"] for i in none["items"]]
order = feed.CAT["town_order"]
check("items town by town: 이멘마하 · 반호르 · 콜헨 · 던바튼 · 티르코네일", order == ["이멘마하", "반호르", "콜헨", "던바튼", "티르코네일"]
      and towns == sorted(towns, key=order.index) and towns[0] == "이멘마하" and towns[-1] == "티르코네일", json.dumps(towns, ensure_ascii=False))
cat_order = list(feed.CAT["items"])
check("...inside a town: the catalog's order", all([i["item"] for i in none["items"] if i["town"] == t] == [x for x in cat_order if feed.TOWN[x] == t] for t in order))
check("...the towns line keeps the walking route (티르코네일 first)", feed.ROUTE[0] == "티르코네일")

# build() with an auction switch on: the character's 재료 rows go through mark_cut's netting again without it
# (2026-11-30: a local "ledger" dict hid the ledger module there - the feed died on every snapshot; no test took it)
for bought in ({"합금강괴"}, {"강철괴"}, set()):
    feed.STORE["bought"] = set(bought)
    try:
        b = feed.build(record(), KEY, RECIPES, STOCK, {}, {}, {}, tr, {}, {"week": WEEK, "chars": {}})
        sm = b["shared_materials"]
        good = isinstance(sm, list) and all("cut" in r and "zero" in r for r in sm)
        err = ""
    except Exception as exc:          # noqa: BLE001 - what the feed died of
        good, err = False, repr(exc)
    check(f"build() with {sorted(bought) or 'no'} bought at the auction: the character's rows marked (cut / zero), no error", good, err)
feed.STORE["bought"] = set()

# the characters in a fixed order (user 2026-11-29): first seen first - the one logged in is not lifted to the top
rc = record()
rc["chars"][KEY]["first_seen"] = "2026-11-20 10:00:00"
rc["chars"] = {"900|나중": {"name": "나중", "fp": {"weight": 900, "job": "궁수"}, "first_seen": "2026-11-25 10:00:00", "items": {}},
               "800|처음": {"name": "처음", "fp": {"weight": 800, "job": "궁수"}, "first_seen": "2026-11-01 10:00:00", "items": {}},
               KEY: rc["chars"][KEY], "700|모름": {"name": "모름", "fp": {"weight": 700, "job": "궁수"}, "items": {}}}
order = [c["name"] for c in feed.build(rc, KEY, RECIPES, STOCK, {}, {}, {}, tr, {}, {"week": WEEK, "chars": {}})["chars"]]
check("characters: first seen first, the logged-in one in its place (not on top), never seen last", order == ["처음", "시험", "나중", "모름"], json.dumps(order, ensure_ascii=False))

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
