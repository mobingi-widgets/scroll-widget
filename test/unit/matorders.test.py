"""A material row's right-click (user 2026-11-29): 가공 1회 / 최대 N회 and a shared product's 제작 1회 / 최대 N - no game,
nothing written to the user's data:
- game.order(): altering only with altering's own consent (crafting's does not open it), stop_action with any
- alter_offer / craft_offer (no game calls): N = what the inputs allow, 8 waiting at most; greyed with the material
  (돌멩이 12/90) or a queue the game called full (Reason queue_full - its size goes by the facility's level) (n초 뒤 빔)
- plan_alter / plan_mat_craft (free reads): the game's own reason first (시설 레벨 · 수수료 재화), then the
  materials, the queue, the bag, the wings; a recipe whose inputs were never measured: the game's yes, 1회 only
- AlterOrder on a stand-in game: what is done is collected first (free), then one execute_altering per work;
  counted by "started" or the inputs gone; the queue is looked at before each work - full = stop, no refused call
  (a 2-work queue as well as an 8-work one); blocked with the queue full = stop too; the AI-run check waits
"""
import json
import os
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-matorders-")
os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "data")
sys.path.insert(0, os.path.join(W, "src"))
import catalog  # noqa: E402
import game  # noqa: E402
import orders  # noqa: E402
import weekly_scrolls as ws  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


def raises(fn, exc):
    try:
        fn()
    except exc:
        return True
    except Exception:            # noqa: BLE001
        return False
    return False


# ------------------------------------------------------------------ game.order: one consent per kind
CRAFT, ALTER = {"craft": game.EDITIONS["craft"]}, {"alter": game.EDITIONS["alter"]}
check("order(): execute_altering with crafting's consent only -> refused (its own kind)", raises(lambda: game.order("execute_altering", {"displayName": "x"}, consent=CRAFT), PermissionError))
check("order(): complete_altering_work with crafting's consent only -> refused", raises(lambda: game.order("complete_altering_work", {"displayName": "x"}, consent=1), PermissionError))
check("order(): execute_crafting with altering's consent only -> refused", raises(lambda: game.order("execute_crafting", {"displayName": "x", "craftCount": 1}, consent=ALTER), PermissionError))
check("order(): altering's edition as True / a string / another number -> refused",
      all(raises(lambda b=b: game.order("execute_altering", {"displayName": "x"}, consent={"alter": b}), PermissionError) for b in (True, "1", game.EDITIONS["alter"] + 1)))
check("order(): execute_gathering still refused with both", raises(lambda: game.order("execute_gathering", {}, consent={**CRAFT, **ALTER}), PermissionError))
src = open(os.path.join(W, "src", "order-ui.js"), encoding="utf-8").read()
js_alter = int(src.split("alter: { edition: ")[1].split(",")[0])
check("altering's edition: order-ui.js and game.py agree", js_alter == game.EDITIONS["alter"], f"{js_alter} / {game.EDITIONS['alter']}")

# ------------------------------------------------------------------ offers (no game calls)
ALT = catalog.alter_recipes()
steel = ALT["강철괴"]                     # 철괴 3 · 석탄 4 per work, 금속 가공 시설
FAC = steel["facility"]
held = {"철괴": 18, "석탄": 100}
o = orders.alter_offer("강철괴", held, {})
check("alter offer: 철괴 18 / 3 and 석탄 100 / 4 -> 최대 6 (the inputs bound it), empty queue",
      o["n"] == 6 and not o["why"] and o["known"], json.dumps(o, ensure_ascii=False))
o = orders.alter_offer("강철괴", {"철괴": 300, "석탄": 1000}, {FAC: {"n": 5, "done": 1, "next": 40}})
check("...lots of inputs, 5 queued there (1 done - collected first): 최대 = 8 - 4 = 4", o["n"] == 4 and not o["why"], json.dumps(o, ensure_ascii=False))
o = orders.alter_offer("강철괴", {"철괴": 300, "석탄": 1000}, {FAC: {"n": 7, "done": 0, "next": 95}})
check("...7 waiting, the game does not call it full -> still offered", o["n"] == 1 and not o["why"], json.dumps(o, ensure_ascii=False))
o = orders.alter_offer("강철괴", {"철괴": 300, "석탄": 1000}, {FAC: {"n": 4, "done": 1, "next": 95, "full": True}})
check("...full with one done (collected first) -> offered", o["n"] >= 1 and not o["why"], json.dumps(o, ensure_ascii=False))
FULL_ROWS = [{"DisplayName": "강철괴", "Reason": "queue_full"}, {"DisplayName": "옷감", "Reason": "not_enough_ingredient"}]
check("full_facilities: by the rows the game calls queue_full", orders.full_facilities(FULL_ROWS) == {FAC}, str(orders.full_facilities(FULL_ROWS)))
o = orders.alter_offer("강철괴", {"철괴": 300, "석탄": 1000}, {FAC: {"n": 2, "done": 0, "next": 95, "full": True}})
check("...a queue of 2 the game calls full -> greyed 대기열 가득 — 95초 뒤 빔", o["n"] == 0 and o["why"] == "대기열 가득 — 95초 뒤 빔", o["why"])
o = orders.alter_offer("강철괴", {"철괴": 2, "석탄": 100}, {})
check("...not one work's inputs -> greyed 가공 불가 — 재료 부족 (철괴 2/3)", o["n"] == 0 and o["why"] == "가공 불가 — 재료 부족 (철괴 2/3)", o["why"])
check("...a material with no altering recipe -> nothing offered", orders.alter_offer("석탄", held, {}) is None)
kit = {"kind": "craft", "per": 1, "ingredients": [("나뭇가지", 5), ("상급 통나무+", 4), ("돌멩이", 10)]}
c = orders.craft_offer("전문 캠프파이어 키트", kit, {"나뭇가지": 100, "상급 통나무+": 40, "돌멩이": 95})
check("craft offer: 나뭇가지 100/5 · 통나무 40/4 · 돌멩이 95/10 -> 9 crafts (돌멩이 bounds it)", c["possible"] == 9 and c["made"] == 9 and not c["why"], json.dumps(c, ensure_ascii=False))
c = orders.craft_offer("전문 캠프파이어 키트", kit, {"나뭇가지": 100, "상급 통나무+": 40, "돌멩이": 2})
check("...not one craft -> greyed 제작 불가 — 재료 부족 (돌멩이 2/10)", c["possible"] == 0 and c["why"] == "제작 불가 — 재료 부족 (돌멩이 2/10)", c["why"])
check("...the facility's ceiling known (10 a call): 25 crafts = 3 calls", orders.craft_offer("x", {"per": 1, "ingredients": [("a", 1)]}, {"a": 25}, {"max": 10})["calls"] == 3)

# ------------------------------------------------------------------ a stand-in game
KEY = "1030|장궁병"


class Fake:
    def __init__(self, stock=None, works=None, alterable=True, reason=None, bag=(500, 1030), wings=1000, room=7):
        self.stock = dict(stock if stock is not None else {"철괴": 30, "석탄": 100})
        self.works = list(works or [])          # [{DisplayName, FacilityName, IsCompleted, RemainingSeconds}]
        self.alterable, self.reason, self.room = alterable, reason, room
        self.bag, self.wings = list(bag), wings
        self.calls, self.script = [], []

    def read(self, cmd, body=None, log=False):
        if cmd == "get_items":
            return {"items": [{"DisplayName": k, "Count": v, "Location": "account_storage"} for k, v in self.stock.items()]}
        if cmd == "get_inventory":
            return {"CurrentInventoryWeight": self.bag[0], "MaxInventoryWeight": self.bag[1]}
        if cmd == "get_currencies":
            return {"currencies": [{"DisplayName": game.WING, "Amount": self.wings}]}
        if cmd == "get_my_info":
            return {"Vitals": {"InventoryWeightMax": 1030}, "EnabledCombatJobDisplayName": "장궁병", "CombatScore": 1}
        if cmd == "get_alterable_items":
            full = len(self.works) >= self.room
            return {"items": [{"DisplayName": "강철괴", "Alterable": self.alterable and not full, "ProducedPerWork": 3,
                               "Reason": "queue_full" if full else self.reason,
                               "MissingIngredients": []}]}
        if cmd == "get_altering_works":
            return {"completedCount": sum(1 for w in self.works if w.get("IsCompleted")), "works": self.works}
        if cmd == "get_craftable_items":
            return {"items": [{"DisplayName": "전문 캠프파이어 키트", "ProducedPerCraft": 1, "Craftable": True,
                               "Ingredients": [{"DisplayName": "나뭇가지", "Required": 5}, {"DisplayName": "돌멩이", "Required": 10}]}]}
        raise AssertionError("unexpected read " + cmd)

    def act(self, cmd, body=None, consent=None):
        assert consent == ALTER, "act without altering's consent: %r" % (consent,)
        self.calls.append((cmd, dict(body or {})))
        if self.script:
            return self.script.pop(0)(self, body)
        if cmd == "complete_altering_work":
            self.works = [w for w in self.works if not w.get("IsCompleted")]
            return {"collected": 1}
        return self.queue_one()

    def queue_one(self):
        self.stock["철괴"] -= 3
        self.stock["석탄"] -= 4
        self.wings -= 5
        self.works.append({"DisplayName": "강철괴", "FacilityName": FAC, "IsCompleted": False, "RemainingSeconds": 300})
        return {"result": "started"}


def record():
    return {"version": 2, "week": "2026-11-26", "goals": {}, "chars_target": 1, "quests_per_item": None, "current": KEY,
            "chars": {KEY: {"name": "테스트", "fp": {"weight": 1030, "job": "장궁병", "combat": 1}, "provisional": False, "candidates": [], "items": {}}}}


ws.save(record(), "test")
f = Fake()
p = orders.plan_alter("강철괴", KEY, record(), "max", read=f.read)
check("plan_alter max: inputs for 10 -> 8 works at most, 24 made at least, wings 40, the inputs it uses", p["ok"] and p["n"] == 8 and p["made_min"] == 24
      and p["wings_est"] == 40 and {u["name"]: u["use"] for u in p["uses"]} == {"철괴": 24, "석탄": 32}, json.dumps(p, ensure_ascii=False))
p = orders.plan_alter("강철괴", KEY, record(), "one", read=f.read)
check("plan_alter one: 1 work", p["ok"] and p["n"] == 1 and p["wings_est"] == 5)
check("...sends nothing that acts", not f.calls)
p = orders.plan_alter("강철괴", KEY, record(), "max", read=Fake(alterable=False, reason="insufficient_transfer_cost").read)
check("plan_alter: the game's own reason first (수수료 재화)", not p["ok"] and "수수료 재화" in p["why"], p.get("why"))
p = orders.plan_alter("강철괴", KEY, record(), "max", read=Fake(works=[{"DisplayName": "강철괴", "FacilityName": FAC, "RemainingSeconds": 60}] * 7).read)
check("plan_alter: the queue full -> not ok, 대기열 가득 — 60초 뒤 빔", not p["ok"] and p["why"] == "대기열 가득 — 60초 뒤 빔", p.get("why"))
p = orders.plan_alter("강철괴", KEY, record(), "max", read=Fake(stock={"철괴": 300, "석탄": 1000},
                      works=[{"DisplayName": "강철괴", "FacilityName": FAC, "RemainingSeconds": 60}] * 3 + [{"DisplayName": "강철괴", "FacilityName": FAC, "IsCompleted": True}] * 2).read)
check("plan_alter: 5 queued, 2 done -> 5 at most (done ones collected first)", p["ok"] and p["n"] == 5 and p["done"] == 2, json.dumps(p, ensure_ascii=False))
p = orders.plan_mat_craft("전문 캠프파이어 키트", KEY, record(), "max", read=Fake(stock={"나뭇가지": 100, "돌멩이": 95}).read)
check("plan_mat_craft max: 9 crafts (돌멩이 95/10), shown as stock (visible)", p["ok"] and p["crafts"] == 9 and p["visible"] and p["made_min"] == 9, json.dumps(p, ensure_ascii=False))
p = orders.plan_mat_craft("전문 캠프파이어 키트", KEY, record(), "one", read=Fake(stock={"나뭇가지": 100, "돌멩이": 5}).read)
check("plan_mat_craft: not one craft -> 제작 불가 — 재료 부족 (돌멩이 5/10)", not p["ok"] and p["why"] == "제작 불가 — 재료 부족 (돌멩이 5/10)", p.get("why"))

# ------------------------------------------------------------------ AlterOrder on the stand-in
events = []


def run(f, want="max", consent=ALTER):
    events.clear()
    p = orders.plan_alter("강철괴", KEY, record(), want, read=f.read)
    o = orders.AlterOrder(p, consent, emit=events.append, read=f.read, act=f.act, wait=lambda s: False, week="2026-11-26")
    return p, o.run()


f = Fake(works=[{"DisplayName": "강철괴", "FacilityName": FAC, "IsCompleted": True, "RemainingSeconds": 0}])
p, d = run(f)
check("run 최대: what is done collected first (free), then one call each until the queue fills (7); full is its end, not a failure; wings measured (35)",
      f.calls[0] == ("complete_altering_work", {"displayName": "강철괴"}) and sum(1 for c, _ in f.calls if c == "execute_altering") == 7
      and d["ok"] and d["runs"] == 7 and d["spent"] == 35 and d["collected"] == 1 and "완료 1건 수령" in d["text"]
      and d["text"].startswith("가공 등록 · ") and d["text"].endswith("가공 대기열이 가득 참"), json.dumps(d, ensure_ascii=False))
f = Fake(room=2)
p, d = run(f)
check("run 최대 at a queue of 2: 2 works, no refused call (wings 10)", d["ok"] and d["runs"] == 2 and d["spent"] == 10
      and sum(1 for c, _ in f.calls if c == "execute_altering") == 2, json.dumps(d, ensure_ascii=False))
f = Fake(room=8, stock={"철괴": 300, "석탄": 1000})
p, d = run(f)
check("run 최대 at a queue of 8: all 8", d["ok"] and d["runs"] == 8 and d["stop"] is None, json.dumps(d, ensure_ascii=False))
f = Fake(stock={"철괴": 300, "석탄": 1000})
f.script = [lambda g, b: g.queue_one(), lambda g, b: {"error": "blocked", "kind": "continuous_run_limit"}, lambda g, b: g.queue_one()]
p, d = run(f, "one")
check("run one: 1 work queued, done", d["ok"] and d["runs"] == 1, json.dumps(d, ensure_ascii=False))
f = Fake(stock={"철괴": 300, "석탄": 1000})
f.script = [lambda g, b: g.queue_one(), lambda g, b: {"error": "blocked", "kind": "continuous_run_limit"}]
p, d = run(f)
check("run: the AI-run check (blocked continuous_run_limit) waits, then goes on to the queue's room (7)",
      d["ok"] and d["runs"] == 7 and any(e.get("wait") == "popup" for e in events), json.dumps(d, ensure_ascii=False))


def fill(g, b):
    g.works.extend([{"DisplayName": "강철괴", "FacilityName": FAC, "IsCompleted": False, "RemainingSeconds": 300}] * 7)
    return {"error": "blocked", "kind": "ui"}


f = Fake()
f.script = [lambda g, b: g.queue_one(), fill]
p, d = run(f)
check("run: blocked with the facility's queue full (someone queued meanwhile) -> stop 대기열 가득, not a wait",
      d["stop"] == "queue_full" and d["runs"] == 1 and d["text"].endswith("가공 대기열이 가득 참"), json.dumps(d, ensure_ascii=False))
f = Fake()
f.script = [lambda g, b: (g.stock.__setitem__("철괴", g.stock["철괴"] - 3), g.stock.__setitem__("석탄", g.stock["석탄"] - 4),
                          {"error": "blocked", "kind": "loading"})[2], lambda g, b: {"error": "not_enough_ingredient"}]
p, d = run(f)
check("run: a blocked answer that still took one work's inputs counts it (by the inputs gone)", d["runs"] == 1 and d["stop"] == "not_enough_ingredient", json.dumps(d, ensure_ascii=False))
f = Fake()
f.script = [lambda g, b: {"result": "stopped_by_user"}]
p, d = run(f)
check("run: stopped in the game -> stops, nothing counted", d["stop"] == "stopped_by_user" and d["runs"] == 0)
check("run: crafting's consent cannot carry it (game.order refuses)", raises(lambda: orders.AlterOrder(p, CRAFT, emit=lambda e: None).act("execute_altering", {"displayName": "강철괴"}, consent=CRAFT), PermissionError))

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
