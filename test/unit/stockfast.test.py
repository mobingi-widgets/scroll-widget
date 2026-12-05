"""Stock shown sooner (feed.py, user 2026-11-29) on its real main loop - every game read a stand-in that counts its calls,
the timings shortened (the bag's weight every 0.2 s, stock reads 0.3 s apart at least, the background stock read
every 1.5 s): the weight unchanged -> no stock read until the background one; the weight changed -> one stock read at
once; gathering (the weight moving all the time) -> stock reads kept apart; a loading screen's weight (0 / FLT_MAX)
is no change; the overlay out of sight, the game window minimised or paused -> no weight reads; 'stock' (the panel
opened, a tab) -> a stock read now; a get_my_info on the way is the weight read too. And the readers themselves:
get_inventory's weight, Vitals.InventoryWeightCurrent, 0 / FLT_MAX / text as nothing."""
import os
import sys
import tempfile
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # the app (test/unit/ is in it)
sys.path.insert(0, os.path.join(W, "src"))
import feed  # noqa: E402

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


# ---- the readers
real_call = feed.call
answers = {}
feed.call = lambda command, body=None, log=False: answers[command]
# (the real answer, 2026-12-05: CurrentInventoryWeight 591.623 = get_my_info's; ...AsDecimal 591 - cut to a whole number)
answers["get_inventory"] = {"CurrentInventoryWeight": 812.4, "CurrentInventoryWeightAsDecimal": 812, "MaxInventoryWeight": 1800.0, "MaxInventoryWeightAsDecimal": 1800}
check("get_inventory: the weight with its fraction (as get_my_info says it)", feed.read_weight() == 812.4, str(feed.read_weight()))
answers["get_inventory"] = {"CurrentInventoryWeightAsDecimal": 812, "MaxInventoryWeightAsDecimal": 1800}
check("...without it: the whole one", feed.read_weight() == 812)
answers["get_inventory"] = {"CurrentInventoryWeight": 0, "CurrentInventoryWeightAsDecimal": 0}
check("...a loading screen's 0: nothing", feed.read_weight() is None)
answers["get_inventory"] = {"CurrentInventoryWeightAsDecimal": 3.4028234663852886e38}
check("...FLT_MAX: nothing", feed.read_weight() is None)
check("bag_weight: {Value} / text / inf", feed.bag_weight({"Value": 512.5}) == 512.5 and feed.bag_weight("x") is None and feed.bag_weight(float("inf")) is None)
check("get_my_info: Vitals.InventoryWeightCurrent", feed.info_weight({"Vitals": {"InventoryWeightCurrent": 640.0, "InventoryWeightMax": 1800}}) == 640.0
      and feed.info_weight({"Vitals": {}}) is None and feed.info_weight(None) is None)
feed.call = real_call

# ---- the loop, everything around the reads a stand-in
calls = []
emitted = []
WEIGHT = [700.733]                 # with a fraction, as the game says it (get_inventory also has it cut: 700)
KEY = "1800|검술사"
FP = {"weight": 1800, "job": "검술사", "combat": 5000}


def mark(name, ret):
    def f(*a, **k):
        calls.append((name, time.time()))
        return ret() if callable(ret) else ret
    return f


class Dummy:
    data = {"week": "w"}

    def __init__(self, *a, **k):
        pass

    def __getattr__(self, name):
        return lambda *a, **k: None


class Auto(Dummy):
    def look(self, *a, **k):
        return [], None

    def started(self):
        return False


feed.emit = lambda o: emitted.append(o)
feed.stdin_reader = lambda: None
feed.watch_game_window = lambda *a, **k: None
feed.watch_files = lambda *a, **k: None
feed.refresh_catalog = lambda: False
feed.read_recipes = mark("recipes", {})
feed.gather.gatherable = lambda call: {}         # the 채집 100 menu lines: never the real game (it reached it - 2026-12-01)
feed.read_info = mark("info", lambda: {"Vitals": {"InventoryWeightCurrent": WEIGHT[0], "InventoryWeightMax": 1800}, "LivingSkills": []})
feed.read_quests = mark("quests", {})
feed.read_stock = mark("stock", ({}, {}, {}))
feed.read_wings = mark("wings", None)
feed.read_works = mark("works", None)
# the bag's weight as the real get_inventory answers it (both fields; read_weight picks) - get_my_info above says the
# fraction: a whole number taken here was "a change" every time (2026-12-05)
inv_real = feed.read_weight


def inv_weight():
    w = WEIGHT[0]
    body = {"CurrentInventoryWeight": w, "CurrentInventoryWeightAsDecimal": int(w) if 0 < w < 1e7 else w}
    saved = feed.call
    feed.call = lambda command, b=None, log=False: body       # (never the real game)
    try:
        return inv_real()
    finally:
        feed.call = saved


feed.read_weight = mark("weight", inv_weight)
record = {"week": "w", "chars": {KEY: {"name": "데모론", "fp": dict(FP), "items": {}}}, "goals": {}, "current": KEY}
feed.ws.load = lambda: record
feed.ws.save = lambda r, by: None
feed.ws.fingerprint = lambda info: dict(FP) if info else None
feed.ws.match = lambda r, fp: KEY
feed.ws.identify = lambda r, fp: KEY
feed.ws.observe = lambda *a, **k: False
feed.ws.crafted_load = lambda *a, **k: {}
feed.remember_holdings = lambda *a, **k: False
feed.roll_week = lambda r: False
feed.autocheck.AutoCheck = Auto
feed.autocheck.ready_items = lambda *a, **k: []
feed.ExpTracker = Dummy
feed.WingsTracker = Dummy
feed.build = lambda *a, **k: {}
feed.all_materials = lambda *a, **k: {}
feed.store_view = lambda *a, **k: {}
feed.recent_runs = lambda *a, **k: ([], 0)
feed.order_state = lambda: None
tmp = tempfile.NamedTemporaryFile(delete=False)
tmp.close()
feed.ws.PATH = tmp.name
feed.EVERY.update(fast=1000, stock=1.5, works=1000, recipes=1000)
feed.WEIGHT_EVERY = 0.2
feed.STOCK_GAP = 0.3
feed.MIN_WAIT = 0.05

count = lambda name, a, b=None: len([c for c in calls if c[0] == name and c[1] >= a and (b is None or c[1] < b)])
put = feed.COMMANDS.put
result = []
th = threading.Thread(target=lambda: result.append(feed.main()), daemon=True)
th.start()
time.sleep(0.6)
check("start: the character, the stock", count("info", 0) >= 1 and count("stock", 0) == 1, str(calls[:8]))

# unchanged
t0 = time.time()
time.sleep(0.9)
check("weight unchanged: the weight read every 0.2 s, no stock read", 3 <= count("weight", t0) <= 6 and count("stock", t0) == 0,
      f"weight {count('weight', t0)} stock {count('stock', t0)}")
# changed once
t1 = time.time()
WEIGHT[0] = 705.0
time.sleep(0.5)
check("weight changed: one stock read at once", count("stock", t1) == 1, str(count("stock", t1)))
# gathering: the weight moving all the time
t2 = time.time()
for i in range(15):
    WEIGHT[0] = 706.0 + i
    time.sleep(0.1)
g = count("stock", t2)
check("gathering (the weight every 0.1 s for 1.5 s): stock reads kept STOCK_GAP apart (2..6)", 2 <= g <= 6, str(g))
stocks = [c[1] for c in calls if c[0] == "stock" and c[1] >= t2]
check("...never closer than STOCK_GAP", all(b - a >= 0.28 for a, b in zip(stocks, stocks[1:])), str([round(b - a, 2) for a, b in zip(stocks, stocks[1:])]))
# a loading screen: 0, then the same weight again (right after a stock read: the background one is 1.5 s off)
time.sleep(0.4)
put({"cmd": "stock"})
time.sleep(0.4)
t3 = time.time()
held = WEIGHT[0]
WEIGHT[0] = 0
time.sleep(0.45)
WEIGHT[0] = held
time.sleep(0.45)
check("a loading screen's weight (0) and back to the same: no stock read for it", count("stock", t3, t3 + 0.9) == 0, str(count("stock", t3, t3 + 0.9)))
# the background read without a change
t4 = time.time()
time.sleep(1.8)
b = count("stock", t4)
check("no change for 1.8 s: the background stock read (every 1.5 s) still comes", 1 <= b <= 2, str(b))
# out of sight
put({"cmd": "quiet", "on": True})
time.sleep(0.3)
t5 = time.time()
WEIGHT[0] = 900.0
time.sleep(1.0)
check("the overlay out of sight (quiet): no weight reads, the change not read early", count("weight", t5) == 0 and count("stock", t5, t5 + 0.6) == 0,
      f"weight {count('weight', t5)} stock {count('stock', t5)}")
put({"cmd": "quiet", "on": False})
time.sleep(0.6)
t6 = time.time()
WEIGHT[0] = 910.0
time.sleep(0.5)
check("in sight again: weight reads back, a change read at once", count("weight", t6) >= 1 and count("stock", t6) >= 1)
# the game window minimised
feed.GAME["minimized"] = True
time.sleep(0.3)
t7 = time.time()
time.sleep(0.8)
check("the game window minimised: no weight reads", count("weight", t7) == 0, str(count("weight", t7)))
feed.GAME["minimized"] = False
feed.GAME["found"] = False
time.sleep(0.3)
t8 = time.time()
time.sleep(0.6)
check("no game window: no weight reads", count("weight", t8) == 0)
feed.GAME["found"] = True
# 'stock': the panel opened / a tab
time.sleep(0.7)
t9 = time.time()
put({"cmd": "stock"})
time.sleep(0.25)
check("'stock' (the panel opened, 창고 / 재료 tab): a stock read now", count("stock", t9) == 1, str(count("stock", t9)))
# a get_my_info on the way is the weight read too
t10 = time.time()
put({"cmd": "reread"})                  # fast + stock now: three get_my_info
time.sleep(0.15)
w = [c[1] for c in calls if c[0] == "weight" and c[1] >= t10]
check("a get_my_info read just now: no get_inventory right after it", not w or w[0] - t10 > 0.15, str([round(x - t10, 2) for x in w]))
# paused
put({"cmd": "pause"})
time.sleep(0.3)
t11 = time.time()
WEIGHT[0] = 999.0
time.sleep(0.8)
check("paused: no reads at all (weight included)", len([c for c in calls if c[1] >= t11]) == 0)
put({"cmd": "quit"})
th.join(3)
check("quit: ends", not th.is_alive() and result == [0], str(result))
os.unlink(tmp.name)
print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
