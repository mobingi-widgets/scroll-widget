"""채집 100 (src/gather.py, user 2026-11-29) against a stand-in game - no CLI, no wings: one call gathers to 100 and says
what came with it and the wings measured; the wrong spot (a forbidden item rising) stops it at once; the bag past 88 %
stops it (and a bag already past it never starts); 멈춤 stops it; a fishing-only answer (started) is stopped at once;
blocked by the game's hourly AI-run check waits for the user's click and goes on; a billed blocked call that gained
nothing is not retried; the menu line: not gatherable / byproduct only / fishing / no tool / connector / busy / bag."""
import os
import sys
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(W, "src"))
import gather  # noqa: E402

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


class Game:
    """Items, the bag, the wings; execute_gathering runs `script` - a list of (seconds, {item: +n}, weight+) steps then
    answers `answer` - unless stop_action comes first."""

    def __init__(self, items=None, weight=500, cap=1000, wings=1000):
        self.items = dict(items or {})
        self.weight, self.cap, self.wings = weight, cap, wings
        self.calls = []
        self.stopped = threading.Event()
        self.script, self.answers = [], []

    def read(self, command, body=None):
        if command == "get_items":
            return {"items": [{"DisplayName": k, "Count": v} for k, v in self.items.items()]}
        if command == "get_inventory":
            return {"CurrentInventoryWeight": self.weight, "MaxInventoryWeight": self.cap}
        if command == "get_currencies":
            return [{"DisplayName": gather.WING, "Amount": self.wings}]
        raise AssertionError(command)

    def act(self, command, body, consent=None):
        self.calls.append(command)
        if command == "stop_action":
            self.stopped.set()
            return {"result": "stopped"}
        self.stopped.clear()
        self.wings -= 5
        gained = 0
        for secs, adds, w in (self.script.pop(0) if self.script else []):
            if self.stopped.wait(secs):
                return {"error": "canceled", "gained": gained, "target": 100}
            for k, v in adds.items():
                self.items[k] = self.items.get(k, 0) + v
            gained += adds.get(body["displayName"], 0)
            self.weight += w
        ans = self.answers.pop(0) if self.answers else {"result": "completed", "target": 100}
        return {"gained": gained, **ans}


def run(g, p, **kw):
    events = []
    o = gather.GatherOrder(p, {"gather": 1}, events.append, read=g.read, act=g.act, watch_every=0.05, **kw)
    return o, o.run(), events


try:
    # a full call
    g = Game({"통나무": 10, "돌멩이": 0})
    g.script = [[(0.02, {"통나무": 40, "나뭇가지": 3}, 30), (0.02, {"통나무": 60, "나뭇가지": 2}, 40)]]
    o, done, ev = run(g, {"item": "통나무", "key": "k", "forbid": ["조개"]})
    check("one call to 100: done, gained 100, what came with it, the wings measured",
          done["ok"] and done["stop"] is None and done["gained"] == 100 and done["extras"] == {"나뭇가지": 5} and done["spent"] == 5
          and done["text"].startswith("채집 완료 · 통나무 100개 · 함께 나뭇가지 5"), str(done))
    check("...one paid call, no stop_action", g.calls == ["execute_gathering"], str(g.calls))
    # the wrong spot
    g = Game({"통나무": 0, "조개": 0})
    g.script = [[(0.02, {"통나무": 5}, 5), (0.1, {"조개": 1}, 1), (0.1, {"조개": 2}, 2), (5, {"통나무": 50}, 50)]]
    o, done, ev = run(g, {"item": "통나무", "key": "k", "forbid": ["조개"]})
    check("a forbidden item (조개) coming in: stopped at once (stop_action), said", done["stop"] == "stray" and "stop_action" in g.calls
          and "엉뚱한 채집처" in done["text"] and done["gained"] < 50, str(done))
    # the bag
    g = Game({"통나무": 0}, weight=860, cap=1000)
    g.script = [[(0.05, {"통나무": 10}, 30), (5, {"통나무": 50}, 50)]]
    o, done, ev = run(g, {"item": "통나무", "key": "k"})
    check("the bag past 88 % while gathering: stopped", done["stop"] == "heavy" and "stop_action" in g.calls, str(done))
    g = Game({"통나무": 0}, weight=900, cap=1000)
    o, done, ev = run(g, {"item": "통나무", "key": "k"})
    check("the bag already past 88 %: not started (no paid call)", done["stop"] == "heavy" and g.calls == [], str(g.calls))
    # 멈춤
    g = Game({"통나무": 0})
    g.script = [[(0.02, {"통나무": 5}, 5), (5, {"통나무": 50}, 50)]]
    box = {}
    o = gather.GatherOrder({"item": "통나무", "key": "k"}, {"gather": 1}, lambda e: None, read=g.read, act=g.act, watch_every=0.05)
    th = threading.Thread(target=lambda: box.setdefault("done", o.run()))
    th.start()
    time.sleep(0.3)
    o.stop()
    th.join(5)
    check("멈춤: stopped (stop_action), what was gained kept", box["done"]["stop"] == "stopped" and box["done"]["gained"] == 5, str(box["done"]))
    # fishing
    g = Game({"붕어": 0})
    g.answers = [{"result": "started"}]
    o, done, ev = run(g, {"item": "붕어", "key": "k"})
    check("a fishing-only answer (started): stopped at once", done["stop"] == "fishing" and g.calls == ["execute_gathering", "stop_action"], str(g.calls))
    # blocked: the hourly AI-run check
    g = Game({"통나무": 0})
    g.script = [[(0.01, {"통나무": 30}, 10)], [(0.01, {"통나무": 70}, 20)]]
    g.answers = [{"error": "blocked", "kind": "continuous_run_limit"}, {"result": "completed"}]
    waits = []
    o, done, ev = run(g, {"item": "통나무", "key": "k"}, wait=lambda s: (waits.append(s), False)[1])
    check("blocked by the AI-run check: waits for the click (10 s), tries again, ends at 100",
          done["gained"] == 100 and done["stop"] is None and waits == [gather.POPUP_RETRY] and any(e.get("wait") == "popup" for e in ev), str(done))
    g = Game({"통나무": 0})
    g.script = [[]]
    g.answers = [{"error": "blocked", "kind": "inventory_ui"}]
    o, done, ev = run(g, {"item": "통나무", "key": "k"}, wait=lambda s: False)
    check("blocked, billed, nothing gained: not retried", done["stop"] == "blocked_billed" and g.calls == ["execute_gathering"], str(done))
    # the menu line
    cat = {"byproducts": {"돌멩이": "석탄 · 동 광석 채집의 부산물"}, "fishing_only": ["붕어"]}
    gat = {"통나무": True, "붕어": True, "철 광석": False}
    o_ = lambda it, **k: gather.offer(it, gat, cat, k.get("bag", (100, 1000)), k.get("conn", "ok"), k.get("busy"))   # noqa: E731
    check("menu: not gatherable at all -> nothing", o_("상급 목재") is None)
    check("...a byproduct: greyed, where it comes from", o_("돌멩이")["disabled"] and "부산물" in o_("돌멩이")["why"])
    check("...fishing only: greyed", o_("붕어")["disabled"] and "낚시" in o_("붕어")["why"])
    check("...no tool: greyed", o_("철 광석")["disabled"] and "도구" in o_("철 광석")["why"])
    check("...the connector off: greyed, what to do", o_("통나무", conn="off")["why"] == "게임 설정에서 AI 커넥터를 켜 주세요")
    check("...someone else driving: greyed, what", o_("통나무", busy="agent:grind 감자")["why"] == "다른 작업 진행 중 — agent:grind 감자")
    check("...the bag past 88 %: greyed", o_("통나무", bag=(900, 1000))["disabled"])
    check("...otherwise: 채집 100, on", o_("통나무") == {"label": "채집 100", "disabled": False, "why": None})
except Exception:  # noqa: BLE001
    import traceback
    check("exception", False, traceback.format_exc())
print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
