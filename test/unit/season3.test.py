"""Season 3 (2026-12-17) against the connector's new answers - no game, nothing written to the user's data:
- the life skills' top level is 40 (catalog.json, the program's own file: an update replaces it)
- ExpTracker: a skill that was at the old top (Level 37, no Exp) and now reads Exp 30342 / 30342 counts from there,
  and its first level up is the new Exp only
- the same DisplayName twice in get_alterable_items (강철괴 x3 then the bulk x50, 최상급 목재+ with two recipes): the first
  row, the one execute_altering goes by (seen 2026-12-17), in plan_alter and in feed.read_recipes
- Reason "queue_full": never shown as the raw code; the done works, collected first, still make room
"""
import json
import os
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-season3-")
os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "data")
sys.path.insert(0, os.path.join(W, "src"))
import catalog  # noqa: E402
import feed  # noqa: E402
import game  # noqa: E402
import orders  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


# ------------------------------------------------------------------ the top level
check("the catalog's top level is 40, and feed.py reads it", catalog.load()["top_level"] == 40 and feed.TOP_LEVEL == 40)

# ------------------------------------------------------------------ the EXP tracker over the patch
SKILL = next(iter(feed.SCROLLS))
t = feed.ExpTracker("2026-12-14")
t.update({SKILL: {"Level": 37}})
t.update({SKILL: {"Level": 37, "Exp": 30342, "MaxExp": 30342}})
rec = t.data["skills"][SKILL]
check("Lv37 without Exp, then 30342 / 30342: counted from there, no gain made up", rec["exp"] == 30342 and rec["gain"] == 0, json.dumps(rec))
t.update({SKILL: {"Level": 38, "Exp": 6, "MaxExp": 30780}})
check("...Lv38 with 6: +6, one level up", rec["gain"] == 6 and rec["levels_up"] == 1 and rec["level"] == 38, json.dumps(rec))
t.update({SKILL: {"Level": 38, "Exp": 106, "MaxExp": 30780}})
check("...+100 inside the level as before", rec["gain"] == 106, json.dumps(rec))
t.update({SKILL: {"Level": 38}})
check("...an answer without Exp changes nothing", rec["gain"] == 106 and rec["exp"] == 106, json.dumps(rec))

# ------------------------------------------------------------------ the same name twice
FAC = catalog.alter_recipes()["강철괴"]["facility"]
KEY = "1030|장궁병"
REC = {"version": 2, "week": "2026-12-14", "goals": {}, "chars_target": 1, "quests_per_item": None, "current": KEY,
       "chars": {KEY: {"name": "테스트", "fp": {"weight": 1030, "job": "장궁병", "combat": 1}, "provisional": False, "candidates": [], "items": {}}}}


def row(per, alterable=True, reason=None):
    r = {"DisplayName": "강철괴", "Alterable": alterable, "ProducedPerWork": per}
    if reason:
        r["Reason"] = reason
    return r


def reader(entries, works=()):
    def read(cmd, body=None, **_):
        if cmd == "get_my_info":
            return {"Vitals": {"InventoryWeightMax": 1030}, "EnabledCombatJobDisplayName": "장궁병", "CombatScore": 1}
        if cmd == "get_items":
            return {"items": [{"DisplayName": k, "Count": v, "Location": "account_storage"} for k, v in {"철괴": 300, "석탄": 1000}.items()]}
        if cmd == "get_inventory":
            return {"CurrentInventoryWeight": 100, "MaxInventoryWeight": 1030}
        if cmd == "get_currencies":
            return {"currencies": [{"DisplayName": game.WING, "Amount": 1000}]}
        if cmd == "get_altering_works":
            return {"completedCount": 0, "works": list(works)}
        if cmd == "get_alterable_items":
            return {"items": entries}
        raise AssertionError("unexpected read " + cmd)
    return read


def plan(entries, works=()):
    return orders.plan_alter("강철괴", KEY, REC, "one", read=reader(entries, works))


p = plan([row(3), row(50)])
check("plan_alter: the first row, the plain work (3 each)", p["ok"] and p["per_work"] == 3 and p["made_min"] == 3, json.dumps(p, ensure_ascii=False))
p = plan([row(3), row(50, False, "insufficient_facility_level")])
check("...a bulk work the facility cannot do does not stop the plain one", p["ok"], p.get("why") or "")
p = plan([row(3, False, "insufficient_facility_level"), row(3)])
check("...the first cannot, a second of the same output can: refused, as the game does", not p["ok"], p.get("why") or "")
check("alter_row: no exact name -> None", orders.alter_row([row(3)], "철괴") is None)

item = feed.ALL_ITEMS[0]
real = feed.call
feed.call = lambda cmd, body=None, **_: {"items": [] if cmd == "get_craftable_items" else [
    {"DisplayName": body, "ProducedPerWork": 3, "MissingIngredients": [{"DisplayName": "철괴", "Required": 3}]},
    {"DisplayName": body, "ProducedPerWork": 50, "MissingIngredients": [{"DisplayName": "철괴", "Required": 45}]}]}
try:
    r = feed.read_recipes()[item]
finally:
    feed.call = real
check("read_recipes: an altered item's recipe is the plain one", r["per"] == 3 and r["ingredients"] == [("철괴", 3)], json.dumps(r, ensure_ascii=False))

# ------------------------------------------------------------------ Reason queue_full
FULL = [row(3, False, "queue_full"), row(50, False, "queue_full")]
wait = {"DisplayName": "강철괴", "FacilityName": FAC, "IsCompleted": False, "RemainingSeconds": 60}
done = {"DisplayName": "강철괴", "FacilityName": FAC, "IsCompleted": True, "RemainingSeconds": 0}
p = plan(FULL, [wait] * 8)
check("queue_full, 8 waiting: 대기열 가득 — 60초 뒤 빔", not p["ok"] and p["why"] == "대기열 가득 — 60초 뒤 빔", p.get("why") or "")
p = plan(FULL, [wait] * 5 + [done] * 3)
check("queue_full with 3 done: those are collected first, so it can be ordered", p["ok"] and p["done"] == 3, p.get("why") or "")
p = plan(FULL, [wait] * 2)
check("queue_full with 2 waiting (a low-level facility): full", not p["ok"] and p["why"].startswith("대기열 가득"), p.get("why") or "")
p = plan([row(3), row(50)], [wait] * 7)
check("7 waiting, not called full (level 7 holds 8): can be ordered", p["ok"] and p["n"] == 1, p.get("why") or "")

# the feed's own look at the queue: works + the game's word, in one go
feed.call = lambda cmd, body=None, **_: {"works": [wait] * 2} if cmd == "get_altering_works" else {"items": FULL}
try:
    feed.read_works()
finally:
    feed.call = real
check("read_works: the facility is marked full, the menu greys it", feed.QUEUE[FAC]["full"]
      and orders.alter_offer("강철괴", {"철괴": 300, "석탄": 1000}, feed.QUEUE)["why"] == "대기열 가득 — 60초 뒤 빔", json.dumps(feed.QUEUE, ensure_ascii=False))

print(f"{n} checks")
print("ALL OK" if ok else "FAILED")
sys.exit(0 if ok else 1)
