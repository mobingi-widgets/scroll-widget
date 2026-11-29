"""게임 내 지시 (user 2026-11-29, opt-in), the cards' part - no game anywhere, nothing written to the
user's data, and nothing that acts:
- game.py: call() stays free reads only, there is no way to act yet; the consent edition is
  order-ui.js's; through a fake CLI (a .cmd and a script in a temp folder): exit 5 = the connector
  closed, exit 3 = canceled, a paid command is never sent
- orders.row_offer / plan: what is left to make (tracker, stock, this week's crafts), what the
  materials allow, the reasons it is greyed, the shared-material warning, the bag, the character
- the weekly tally (scrolls_crafted.json, shared with scrolls --craft); feed.py's order commands
  (the plan; carrying one out is refused for now)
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
check("no way to act yet (game.order comes with carrying orders out)", not hasattr(game, "order"))
src = open(os.path.join(W, "src", "order-ui.js"), encoding="utf-8").read()
js_ed = int(src.split("const ORDER_EDITION = ")[1].split(";")[0])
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


r = game.call("get_craftable_items", "론 엣지소드S")
check("fake CLI: a free read goes, its Korean body whole", r.get("echo") == "get_craftable_items" and r.get("body") == "론 엣지소드S",
      json.dumps(r, ensure_ascii=False))
before = len(sent())
raises(lambda: game.call("execute_crafting", {"displayName": "x", "craftCount": 1}), PermissionError)
check("a paid command is never sent", len(sent()) == before)
os.environ["FAKE_EXIT"] = "5"
try:
    game.call("get_my_info")
    check("exit 5: MMError, closed()", False)
except game.MMError as exc:
    check("exit 5: MMError, closed() - the connector is closed", exc.closed() and exc.code == 5)
os.environ["FAKE_EXIT"] = "3"
check("exit 3 on a read: refused (canceled), not a failure to deliver", raises(lambda: game.call("get_items"), game.GameError))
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

    def read(self, cmd, body=None, log=False):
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

# ------------------------------------------------------------------ the weekly tally file
DATA = os.environ["MOBINGI_WIDGET_DATA"]
ws.save(record(), "test")
check("tally: nothing crafted yet", ws.crafted(ws.crafted_load("2026-11-26"), KEY, "론 엣지소드S") == 0)
check("tally: crafted_add adds up, per week", ws.crafted_add("2026-11-26", KEY, "론 엣지소드S", 6, "시험") == 6 and ws.crafted_add("2026-11-26", KEY, "론 엣지소드S", 2, "시험") == 8)
check("tally: another week reads as empty", ws.crafted(ws.crafted_load("2026-12-03"), KEY, "론 엣지소드S") == 0)
raw = json.load(open(ws.CRAFTED_PATH, encoding="utf-8"))
check("tally: scrolls --craft's format ({week, chars: {key: {item: n}}}) + who wrote it",
      raw["week"] == "2026-11-26" and isinstance(raw["chars"][KEY]["론 엣지소드S"], int) and raw.get("updated_by") == "시험")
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
game.call = f.read                 # orders resolves game.call when it reads: the stand-in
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
check("feed: without the consent edition -> refused, nothing read or sent", e and not e["plan"]["ok"] and "꺼져" in e["plan"]["why"])
out.clear()
feed.order_cmd({"cmd": "order-run", "item": "론 엣지소드S", "crafts": 3, "key": KEY, "consent": game.ORDER_EDITION}, KEY, REC)
e = wait_for(lambda e: e.get("type") == "order")
check("feed: order-run -> refused for now, nothing sent", e and e["stop"] == "refused" and not f.calls and feed.order_state() is None)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
