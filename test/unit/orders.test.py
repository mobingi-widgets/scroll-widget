"""정령의 날개 소모 기능 - crafting (user 2026-11-29, first called 게임 내 지시) - no game anywhere, nothing written to the user's data:
- game.py: call() stays free reads only; order() only crafting / stop_action, only with the consent
  edition (and that edition is order-ui.js's); through a fake CLI (a .cmd and a script in a temp
  folder): Korean bodies arrive whole, exit 5 = the connector closed, exit 3 = canceled, a refused
  command is never sent
- orders.row_offer / plan: what is left to make (tracker, stock, this week's crafts), what the
  materials allow, the reasons it is greyed, the shared-material warning, the bag, the character
- orders.Order on a stand-in game: one call; the facility's ceiling (invalid_count + maxCount);
  overweight counted by the materials; blocked (the AI-run check waits for the user; a craft that went
  on meanwhile is counted, the rest asked for without overshooting; billed and nothing moved: stop);
  stopped_by_user; 멈춤 (stop_action); a full bag; the connector closing; wings measured; the tally
- the weekly tally (scrolls_crafted.json, shared with scrolls --craft); feed.py's order commands
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # the app
TMP = tempfile.mkdtemp(prefix="widget-orders-")
os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "data")     # before the modules decide their paths
sys.path.insert(0, os.path.join(W, "src"))
import game  # noqa: E402
import orders  # noqa: E402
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


def raises(fn, exc):
    try:
        fn()
    except exc:
        return True
    except Exception:            # noqa: BLE001 - another kind is a failure too
        return False
    return False


# ------------------------------------------------------------------ game.py: the guard
check("call(): a paid command is refused", raises(lambda: game.call("execute_crafting", {}), PermissionError))
check("call(): stop_action is not a read either", raises(lambda: game.call("stop_action"), PermissionError))
for bad in (None, 0, 2, "1", True):
    check(f"order(): no consent edition {bad!r} -> refused",
          raises(lambda b=bad: game.order("execute_crafting", {"displayName": "x", "craftCount": 1}, consent=b), PermissionError))
for cmd in ("execute_gathering", "execute_altering", "complete_altering_work", "write_chat"):
    check(f"order(): {cmd} refused even with consent", raises(lambda c=cmd: game.order(c, None, consent=game.ORDER_EDITION), PermissionError))
src = open(os.path.join(W, "src", "order-ui.js"), encoding="utf-8").read()
js_ed = int(src.split("craft: { edition: ")[1].split(",")[0])        # KINDS.craft.edition - crafting's consent
check("ORDER_EDITION: order-ui.js and game.py agree", js_ed == game.ORDER_EDITION, f"{js_ed} / {game.ORDER_EDITION}")

# a fake CLI: the real subprocess path, no game
fake_dir = os.path.join(TMP, "cli")
os.makedirs(fake_dir)
log_path = os.path.join(fake_dir, "sent.jsonl")
with open(os.path.join(fake_dir, "fake_cli.py"), "w", encoding="utf-8") as fh:
    fh.write(
        "import base64, json, os, sys\n"
        "cmd = sys.argv[1]\n"
        "body = sys.argv[2] if len(sys.argv) > 2 else ''\n"
        "if body.startswith('base64:'):\n"
        "    body = base64.b64decode(body[7:]).decode('utf-8')\n"
        "with open(%r, 'a', encoding='utf-8') as fh:\n"
        "    fh.write(json.dumps([cmd, body]) + '\\n')\n"
        "code = int(os.environ.get('FAKE_EXIT') or 0)\n"
        "if code:\n"
        "    sys.exit(code)\n"
        "print(json.dumps({'echo': cmd, 'body': body}))\n" % log_path)
with open(os.path.join(fake_dir, "fake.cmd"), "w", encoding="ascii") as fh:
    fh.write('@"%s" -B "%%~dp0fake_cli.py" %%*\r\n' % sys.executable)
os.environ["MOBINGI_CLI"] = os.path.join(fake_dir, "fake.cmd")


def sent():
    try:
        with open(log_path, encoding="utf-8") as fh:
            return [json.loads(x) for x in fh]
    except OSError:
        return []


body = {"displayName": "론 엣지소드S", "craftCount": 2}
r = game.order("execute_crafting", body, consent=game.ORDER_EDITION)
check("fake CLI: order() sends execute_crafting, the Korean name whole", r.get("echo") == "execute_crafting"
      and json.loads(r.get("body") or "{}") == body, json.dumps(r, ensure_ascii=False))
r = game.order("stop_action", None, consent=game.ORDER_EDITION)
check("fake CLI: stop_action, no body", r.get("echo") == "stop_action" and r.get("body") == "")
r = game.call("get_items")
check("fake CLI: a free read still goes", r.get("echo") == "get_items")
before = len(sent())
raises(lambda: game.order("execute_gathering", {"displayName": "x"}, consent=game.ORDER_EDITION), PermissionError)
raises(lambda: game.order("execute_crafting", body, consent=None), PermissionError)
check("a refused order is never sent", len(sent()) == before)
os.environ["FAKE_EXIT"] = "5"
try:
    game.call("get_my_info")
    check("exit 5: MMError, closed()", False)
except game.MMError as exc:
    check("exit 5: MMError, closed() - the connector is closed", exc.closed() and exc.code == 5)
try:
    game.order("execute_crafting", body, consent=game.ORDER_EDITION)
    check("exit 5 on an order: MMError closed()", False)
except game.MMError as exc:
    check("exit 5 on an order: MMError closed()", exc.closed())
os.environ["FAKE_EXIT"] = "3"
r = game.order("execute_crafting", body, consent=game.ORDER_EDITION)
check("exit 3: a canceled body, not a failure to deliver", r.get("error") == "canceled")
os.environ["FAKE_EXIT"] = "2"
check("exit 2: MMError, not closed", raises(lambda: game.call("get_items"), game.MMError))
os.environ.pop("FAKE_EXIT")
os.environ.pop("MOBINGI_CLI")

# ------------------------------------------------------------------ a stand-in game
KEY = "1030|장궁병"
RECIPES = {
    "론 엣지소드S": {"DisplayName": "론 엣지소드S", "ProducedPerCraft": 1, "Craftable": True,
                 "Ingredients": [{"DisplayName": "강철괴", "Required": 5, "Owned": 0}, {"DisplayName": "가죽", "Required": 2, "Owned": 0}]},
    "크레센트 엣지소드": {"DisplayName": "크레센트 엣지소드", "ProducedPerCraft": 1, "Craftable": True,
                  "Ingredients": [{"DisplayName": "강철괴", "Required": 4}]},
    "마법 유탄 부품": {"DisplayName": "마법 유탄 부품", "ProducedPerCraft": 5, "Craftable": True,
                 "Ingredients": [{"DisplayName": "마나석", "Required": 3}]},
}


class Fake:
    """Holds the game's state; read() answers reads, act() runs execute_crafting from a script."""

    def __init__(self, stock=None, bag=(500, 1030), wings=1000, weight=1030, job="장궁병"):
        self.stock = dict(stock or {"강철괴": 40, "가죽": 30, "마나석": 60})
        self.bag = list(bag)
        self.wings = wings
        self.weight, self.job = weight, job
        self.quests = []
        self.script = []
        self.calls = []
        self.reads = 0

    def read(self, cmd, body=None, log=False, fresh=False):
        self.reads += 1
        if cmd == "get_items":    # two locations: get_items rows are per location
            return {"items": [{"DisplayName": k, "Count": v // 2, "Location": "bag"} for k, v in self.stock.items()]
                    + [{"DisplayName": k, "Count": v - v // 2, "Location": "account_storage"} for k, v in self.stock.items()]}
        if cmd == "get_inventory":
            return {"CurrentInventoryWeight": self.bag[0], "MaxInventoryWeight": self.bag[1]}
        if cmd == "get_currencies":
            return {"currencies": [{"DisplayName": game.WING, "Amount": self.wings}]}
        if cmd == "get_my_info":
            return {"Vitals": {"InventoryWeightMax": self.weight}, "EnabledCombatJobDisplayName": self.job, "CombatScore": 50000}
        if cmd == "get_craftable_items":
            return {"items": [v for k, v in RECIPES.items() if body in k]}
        if cmd == "get_quests":
            return {"quests": self.quests}
        raise AssertionError("unexpected read " + cmd)

    def act(self, cmd, body=None, consent=None):
        assert consent == game.ORDER_EDITION, "act without consent"
        self.calls.append((cmd, dict(body or {})))
        if cmd == "stop_action":
            return {"message": "stopped"}
        step = self.script.pop(0) if self.script else (lambda f, b: f.craft(b["displayName"], b["craftCount"]))
        return step(self, body)

    def use(self, item, runs, extra=0):
        """The game crafting runs of item: materials go, a consumable shows up (+ extra: a great success)."""
        r = RECIPES[item]
        for ing in r["Ingredients"]:
            self.stock[ing["DisplayName"]] -= ing["Required"] * runs
        if item == "마법 유탄 부품":
            self.stock[item] = self.stock.get(item, 0) + runs * r["ProducedPerCraft"] + extra

    def craft(self, item, runs, extra=0):
        self.use(item, runs, extra)
        self.wings -= 5
        return {"result": "completed", "craftCount": runs}

    def count(self, cmd):
        return sum(1 for c, _ in self.calls if c == cmd)


def record(reported=0, provisional=False, chars_target=1):
    return {"version": 2, "week": "2026-11-26", "goals": {}, "chars_target": chars_target, "quests_per_item": None,
            "chars": {KEY: {"name": "테스트", "fp": {"weight": 1030, "job": "장궁병", "combat": 50000}, "provisional": provisional,
                            "candidates": [], "items": {"론 엣지소드S": {"bought": 3, "used": 3, "reported": reported, "bag": 0}}}},
            "current": KEY}


def feed_recipes():
    return {k: {"kind": "craft", "per": v["ProducedPerCraft"], "ingredients": [(i["DisplayName"], i["Required"]) for i in v["Ingredients"]]}
            for k, v in RECIPES.items()}


REC = feed_recipes()
EMPTY = {"week": "2026-11-26", "chars": {}}

# ------------------------------------------------------------------ row_offer (no game calls)
stock = {"강철괴": 40, "가죽": 30, "마나석": 60}
o = orders.row_offer(record(), KEY, "론 엣지소드S", REC["론 엣지소드S"], {}, stock, EMPTY, 3)
check("offer: gear, nothing made -> 6 to make, 6 crafts", o["want"] == 6 and o["crafts"] == 6 and o["why"] is None, json.dumps(o, ensure_ascii=False))
o = orders.row_offer(record(), KEY, "론 엣지소드S", REC["론 엣지소드S"], {}, {"강철괴": 20, "가죽": 30}, EMPTY, 3)
check("offer: materials for 4 -> 4 of 6 crafts", o["crafts"] == 4 and o["need_crafts"] == 6 and o["possible"] == 4 and o["why"] is None)
o = orders.row_offer(record(), KEY, "론 엣지소드S", REC["론 엣지소드S"], {}, {"강철괴": 4, "가죽": 30}, EMPTY, 3)
check("offer: not one craft's materials -> greyed with the material", o["why"] and "강철괴 4/5" in o["why"], o["why"])
o = orders.row_offer(record(reported=1), KEY, "론 엣지소드S", REC["론 엣지소드S"], {}, stock, EMPTY, 3)
check("offer: already reported -> greyed", o["why"] == "이번 주 보고 끝")
tally6 = {"week": "2026-11-26", "chars": {KEY: {"론 엣지소드S": 6}}}
o = orders.row_offer(record(), KEY, "론 엣지소드S", REC["론 엣지소드S"], {}, stock, tally6, 3)
check("offer: this week's tally says 6 made -> 이미 충분", o["why"] and o["why"].startswith("이미 충분") and o["have_from"] == "crafted", o["why"])
o = orders.row_offer(record(), KEY, "론 엣지소드S", REC["론 엣지소드S"], {"론 엣지소드S": {"count": 2, "goal": 6, "ready": False}}, stock, tally6, 3)
check("offer: the tracker's count wins over the tally", o["want"] == 4 and o["have_from"] == "tracker")
check("offer: no character -> greyed", orders.row_offer(record(), None, "론 엣지소드S", REC["론 엣지소드S"], {}, stock, EMPTY, 3)["why"])
check("offer: a provisional character -> greyed", orders.row_offer(record(provisional=True), KEY, "론 엣지소드S", REC["론 엣지소드S"], {}, stock, EMPTY, 3)["why"])
check("offer: no recipe -> greyed", orders.row_offer(record(), KEY, "론 엣지소드S", None, {}, stock, EMPTY, 3)["why"] == "제작 레시피가 안 보임")
check("offer: an altering recipe is not offered", orders.row_offer(record(), KEY, "론 엣지소드S", {**REC["론 엣지소드S"], "kind": "alter"}, {}, stock, EMPTY, 3)["why"])
o = orders.row_offer(record(chars_target=3), KEY, "마법 유탄 부품", REC["마법 유탄 부품"], {}, {"마나석": 60, "마법 유탄 부품": 30}, EMPTY, 3)
check("offer: a shared product counts every character (3 x 30 - 30 held = 60 -> 12 crafts)", o["want"] == 60 and o["crafts"] == 12 and o["shared"], json.dumps(o, ensure_ascii=False))

# ------------------------------------------------------------------ plan (free reads)
f = Fake()
rq = lambda: {}      # noqa: E731 - no quests on the tracker
p = orders.plan("론 엣지소드S", KEY, record(), REC, rq, 3, read=f.read)
check("plan: ok, 6 crafts, its materials, 5 wings, the bag", p["ok"] and p["crafts"] == 6 and p["wings_est"] == 5
      and p["uses"][0] == {"name": "강철괴", "per_craft": 5, "use": 30, "held": 40} and p["bag"]["pct"] == 48.5, json.dumps(p, ensure_ascii=False))
check("plan: 강철괴 left after it (10) does not cover 크레센트 엣지소드 (24) -> a warning",
      any("강철괴" in w and "크레센트 엣지소드" in w for w in p["warn"]), json.dumps(p["warn"], ensure_ascii=False))
check("plan: sends nothing that acts", not f.calls)
f2 = Fake(stock={"강철괴": 20, "가죽": 30})
p = orders.plan("론 엣지소드S", KEY, record(), REC, rq, 3, read=f2.read)
check("plan: materials for 4 -> crafts 4, need 6 (the card says 4/6)", p["ok"] and p["crafts"] == 4 and p["need_crafts"] == 6)
p = orders.plan("론 엣지소드S", KEY, record(), REC, rq, 3, read=Fake(job="수도사").read)
check("plan: another character logged in -> not ok", not p["ok"] and "캐릭터" in p["why"])
p = orders.plan("론 엣지소드S", KEY, record(), REC, rq, 3, read=Fake(bag=(1040, 1030)).read)
check("plan: a full bag -> not ok", not p["ok"] and "가방" in p["why"])
p = orders.plan("론 엣지소드S", KEY, record(), REC, rq, 3, read=Fake(wings=3).read)
check("plan: not enough wings -> not ok", not p["ok"] and "날개" in p["why"])
p = orders.plan("없는 품목", KEY, record(), REC, rq, 3, read=Fake().read)
check("plan: no crafting recipe -> not ok", not p["ok"] and "레시피" in p["why"])

# ------------------------------------------------------------------ Order.run on the stand-in
events = []
DATA = os.environ["MOBINGI_WIDGET_DATA"]
ws.save(record(), "test")


def run(f, item="론 엣지소드S", crafts=6, setup=None, plan_over=None):
    events.clear()
    p = orders.plan(item, KEY, record(), REC, rq, 3, read=f.read)
    p.update(plan_over or {})
    p["crafts"] = crafts
    o = orders.Order(p, game.ORDER_EDITION, events.append, read=f.read, act=f.act, wait=lambda s: False, week="2026-11-26")
    if setup:
        setup(o)
    return o.run(), o


def crafted(item="론 엣지소드S"):
    return ws.crafted(ws.crafted_load("2026-11-26"), KEY, item)


f = Fake()
d, _ = run(f)
check("run: one call for 6 crafts, 6 made (n 이상), 5 wings measured", d["ok"] and d["runs"] == 6 and f.count("execute_crafting") == 1
      and d["spent"] == 5 and d["floor"] and d["made"] == 6, json.dumps(d, ensure_ascii=False))
check("run: events start -> progress -> done", [e["phase"] for e in events] == ["start", "progress", "done"])
check("run: the gear goes into this week's tally (6)", crafted() == 6, crafted())

f = Fake()
f.script = [lambda f, b: {"error": "invalid_count", "maxCount": 4}]
d, o4 = run(f)
sizes = [b["craftCount"] for c, b in f.calls if c == "execute_crafting"]
check("run: the facility takes 4 -> 6 asked, then 4 + 2", sizes == [6, 4, 2] and d["runs"] == 6 and d["spent"] == 10, str(sizes))
check("run: ...it learned the ceiling (max 4, took 4)", o4.learned == {"max": 4, "ok": 4}, json.dumps(o4.learned))
check("run: the tally adds up (6 + 6)", crafted() == 12, crafted())
f = Fake()
d, _ = run(f, plan_over={"limit": 4})
sizes = [b["craftCount"] for c, b in f.calls if c == "execute_crafting"]
check("run: a known ceiling (4) -> 4 + 2 at once, no refusal to learn it again", sizes == [4, 2], str(sizes))
check("calls_for: unknown -> 1 call, maybe more; 1 craft -> 1, known; max 4 -> 6 crafts in 2; took 6 -> 6 in 1",
      orders.calls_for(6) == (1, False) and orders.calls_for(1) == (1, True) and orders.calls_for(6, {"max": 4}) == (2, True)
      and orders.calls_for(6, {"ok": 6}) == (1, True) and orders.calls_for(7, {"ok": 6}) == (1, False))
p = orders.plan("론 엣지소드S", KEY, {**record(), "week": "2026-12-03"}, REC, rq, 3, read=Fake().read, limit={"max": 4})   # (a week with no crafts yet)
check("plan with a known ceiling: 2 calls, 10 wings expected", p["calls"] == 2 and p["calls_known"] and p["wings_est"] == 10 and p["limit"] == 4)

f = Fake()
f.script = [lambda f, b: (f.use("론 엣지소드S", 3), setattr(f, "wings", f.wings - 5), {"error": "overweight"})[-1]]
d, _ = run(f)
check("run: overweight after 3 -> counted 3 by the materials, stops", d["runs"] == 3 and d["stop"] == "overweight" and not d["ok"]
      and f.count("execute_crafting") == 1 and "가방 무게 초과" in d["text"], d["text"])

f = Fake()
f.script = [lambda f, b: {"error": "blocked", "kind": "continuous_run_limit"}, lambda f, b: {"error": "blocked", "kind": "continuous_run_limit"}]
d, _ = run(f)
waits = [e for e in events if e["phase"] == "wait"]
check("run: the AI-run check -> waits (its line), tried again, then crafted", d["ok"] and d["runs"] == 6 and len(waits) == 2
      and all(w["wait"] == "popup" and "확인 창" in w["text"] for w in waits) and d["spent"] == 5)

f = Fake()
f.script = [lambda f, b: (f.use("론 엣지소드S", 2), {"error": "blocked", "kind": "unknown_modal"})[-1]]
d, _ = run(f)
sizes = [b["craftCount"] for c, b in f.calls if c == "execute_crafting"]
check("run: blocked after 2 went on -> asked for the other 4, not 6 again", sizes == [6, 4] and d["runs"] == 6, str(sizes))

f = Fake()
f.script = [lambda f, b: (f.use("론 엣지소드S", 6), {"error": "blocked", "kind": "unknown_modal"})[-1]]
d, _ = run(f)
check("run: blocked, but the game finished all 6 -> done, no second call", d["ok"] and f.count("execute_crafting") == 1)

f = Fake()
f.script = [lambda f, b: (setattr(f, "wings", f.wings - 5), {"error": "blocked", "kind": "unknown_modal"})[-1]]
d, _ = run(f)
check("run: blocked, billed, nothing moved -> no retry", d["stop"] == "blocked_billed" and f.count("execute_crafting") == 1)

f = Fake()
f.script = [lambda f, b: {"result": "stopped_by_user"}]
d, _ = run(f)
check("run: stopped_by_user -> stops, 0", d["stop"] == "stopped_by_user" and d["runs"] == 0 and "게임에서 멈춤" in d["text"])

f = Fake()
holder = {}
f.script = [lambda f, b: (f.use("론 엣지소드S", 1), holder["o"].stop(), {"error": "canceled"})[-1]]
d, o = run(f, setup=lambda o: holder.setdefault("o", o))
check("run: 멈춤 during a call -> stop_action sent, stops at 1 as 멈춤을 누름", f.count("stop_action") == 1 and d["runs"] == 1
      and d["stop"] == "stopped" and "멈춤을 누름" in d["text"], d["text"])

f = Fake(bag=(1031, 1030))
d, _ = run(f)
check("run: a full bag -> no craft call at all", f.count("execute_crafting") == 0 and d["stop"] == "bag_full")


def closes(f, b):
    f.use("론 엣지소드S", 2)
    raise game.MMError("execute_crafting -> exit 5", 5)


before = crafted()
f = Fake()
f.script = [closes]
real_read = f.read
d, _ = run(f)
check("run: the connector closes -> stops quietly (게임 설정에서 AI 커넥터를 켜 주세요)", d["stop"] == "connector" and "AI 커넥터를 켜 주세요" in d["text"])
check("run: ...with what the materials said last (nothing read after: 0 counted)", d["runs"] == 0 and crafted() == before)

f = Fake(job="장궁병")
f.script = [lambda f, b: (f.use("론 엣지소드S", 2), setattr(f, "job", "수도사"), setattr(f, "wings", f.wings - 5),
                          {"error": "blocked", "kind": "unknown_modal"})[-1]]
d, _ = run(f)
check("run: the character changed meanwhile -> stops before the next call", d["stop"] == "char" and f.count("execute_crafting") == 1 and d["runs"] == 2)

f = Fake()
f.script = [lambda f, b: (f.use("마법 유탄 부품", b["craftCount"], extra=2), setattr(f, "wings", f.wings - 5), {"result": "completed", "craftCount": b["craftCount"]})[-1]]
before = crafted("마법 유탄 부품")
d, _ = run(f, item="마법 유탄 부품", crafts=4)
check("run: a consumable -> made = what the stock gained (20 + 2 great success), no tally", d["made"] == 22 and not d["floor"]
      and crafted("마법 유탄 부품") == before, json.dumps(d, ensure_ascii=False))

# ------------------------------------------------------------------ the weekly tally file
check("tally: another week reads as empty", ws.crafted(ws.crafted_load("2026-12-03"), KEY, "론 엣지소드S") == 0)
raw = json.load(open(ws.CRAFTED_PATH, encoding="utf-8"))
check("tally: scrolls --craft's format ({week, chars: {key: {item: n}}}) + who wrote it",
      raw["week"] == "2026-11-26" and isinstance(raw["chars"][KEY]["론 엣지소드S"], int) and raw.get("updated_by") == "위젯 주문")
check("tally: in the data folder", os.path.dirname(ws.CRAFTED_PATH) == DATA)

# ------------------------------------------------------------------ feed.py: build + the order commands
tr = feed.ExpTracker("2026-11-26")
snap = feed.build(record(), KEY, REC, stock, {}, {}, {}, tr, {}, EMPTY)
row = next(i for i in snap["items"] if i["item"] == "론 엣지소드S")
check("feed.build: each row carries its offer", row["order"]["want"] == 6 and row["order"]["why"] is None)

out = []
feed.emit = out.append
os.remove(ws.CRAFTED_PATH)         # the runs above made this week's 론 엣지소드S: start the feed's part from none
f = Fake()
game.call = f.read                 # orders resolves game.call / game.order when it runs: the stand-in
game.order = f.act
feed.read_quests = lambda: {}


def wait_for(pred, secs=10):
    end = time.time() + secs
    while time.time() < end:
        hit = [e for e in out if pred(e)]
        if hit:
            return hit[-1]
        time.sleep(0.05)
    return None


feed.order_cmd({"cmd": "order-plan", "item": "론 엣지소드S", "consent": game.ORDER_EDITION, "seq": 7}, KEY, REC)
e = wait_for(lambda e: e.get("type") == "order-plan")
check("feed: order-plan -> the plan, with its seq", e and e["seq"] == 7 and e["plan"]["ok"] and e["plan"]["crafts"] == 6)
feed.order_cmd({"cmd": "order-plan", "item": "론 엣지소드S", "consent": None, "seq": 8}, KEY, REC)
e = wait_for(lambda e: e.get("type") == "order-plan" and e.get("seq") == 8)
check("feed: without the consent edition -> refused, nothing read or sent", e and not e["plan"]["ok"] and "동의" in e["plan"]["why"])
out.clear()
feed.order_cmd({"cmd": "order-run", "item": "론 엣지소드S", "crafts": 3, "key": KEY, "consent": game.ORDER_EDITION}, KEY, REC)
e = wait_for(lambda e: e.get("type") == "order" and e.get("phase") == "done")
check("feed: order-run -> crafts what the card said (3, not 6)", e and e["runs"] == 3 and [b["craftCount"] for c, b in f.calls if c == "execute_crafting"] == [3])
time.sleep(0.1)
check("feed: ...then the overlay reads again (reread)", any(c.get("cmd") == "reread" for c in list(feed.COMMANDS.queue)))
out.clear()
feed.order_cmd({"cmd": "order-run", "item": "론 엣지소드S", "crafts": 3, "key": "999|다른", "consent": game.ORDER_EDITION}, KEY, REC)
e = wait_for(lambda e: e.get("type") == "order")
check("feed: an order for another character -> refused", e and e["stop"] == "refused" and not feed.ORDER["busy"])
gate = threading.Event()
f.script = [lambda f, b: (gate.wait(5), f.craft(b["displayName"], 1))[-1]]
out.clear()
feed.order_cmd({"cmd": "order-run", "item": "론 엣지소드S", "crafts": 2, "key": KEY, "consent": game.ORDER_EDITION}, KEY, REC)
wait_for(lambda e: e.get("phase") == "start")
feed.order_cmd({"cmd": "order-plan", "item": "크레센트 엣지소드", "consent": game.ORDER_EDITION, "seq": 9}, KEY, REC)
e = wait_for(lambda e: e.get("type") == "order-plan" and e.get("seq") == 9)
check("feed: one order at a time", e and "다른 작업" in e["plan"]["why"] and feed.order_state()["item"] == "론 엣지소드S")
feed.order_cmd({"cmd": "order-stop"}, KEY, REC)
time.sleep(0.2)
gate.set()
e = wait_for(lambda e: e.get("type") == "order" and e.get("phase") == "done")
check("feed: order-stop -> stop_action, the order ends", e and f.count("stop_action") == 1 and e["stop"] == "stopped" and feed.order_state() is None)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
