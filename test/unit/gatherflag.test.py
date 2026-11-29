"""feed.py's order_cmd with 채집 and the shared flag (2026-11-29), on a temp data folder - stand-ins for the game: an order
(채집 here; 제작 · 가공 go the same way) takes the flag 'widget' while it runs, beats it, gives it back after; an agent's
live flag refuses it ("다른 작업 진행 중 — <what>") and nothing runs; a dead flag (no beat for 2 min) does not; 채집 asks for
the gather consent (a craft one is not enough); the snapshot's offers: gatherable rows get 채집 100, a byproduct greyed."""
import os
import shutil
import sys
import tempfile
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="gatherflag-test-")
os.environ["MOBINGI_WIDGET_DATA"] = TMP
sys.path.insert(0, os.path.join(W, "src"))
import feed  # noqa: E402
import driver  # noqa: E402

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


emitted = []
feed.emit = lambda e: emitted.append(e)
feed.COMMANDS.put = lambda c: None                     # (the reread after an order: not here)
seen = {}


class FakeGather:
    def __init__(self, p, consent, emit, **k):
        self.p, self.consent, self.state, self.learned = p, consent, {"item": p["item"]}, {}

    def run(self):
        h = driver.holder()
        seen["holder"] = dict(h) if h else None
        seen["consent"] = self.consent
        time.sleep(0.2)
        return {"type": "order", "phase": "done", "ok": True}

    def stop(self):
        pass


feed.gather.GatherOrder = FakeGather
feed.gather.plan = lambda item, key, read, cat: {"ok": True, "item": item, "key": key, "n": 1}
K = "1800|검술사"


def run(cmd):
    emitted.clear()
    feed.order_cmd({"cmd": "order-run", "what": "gather", "item": "통나무", "crafts": 1, "key": K, **cmd}, K, {})
    for _ in range(100):
        if not feed.ORDER["busy"]:
            break
        time.sleep(0.02)


try:
    run({"consent": {"gather": 1}})
    check("채집: runs while holding the flag as 'widget' (what says 채집 · the item)",
          seen.get("holder") and seen["holder"]["by"] == "widget" and seen["holder"]["what"] == "위젯 채집 · 통나무" and seen["holder"]["kind"] == "gather",
          str(seen.get("holder")))
    check("...with the gather consent only ({gather: 1})", seen.get("consent") == {"gather": 1}, str(seen.get("consent")))
    check("...and gives it back after", driver.holder() is None and not feed.ORDER["busy"])
    seen.clear()
    run({"consent": {"craft": 1}})
    check("a craft consent is not enough for 채집: refused, nothing ran",
          not seen and emitted and emitted[-1]["stop"] == "refused" and "동의" in emitted[-1]["reason"], str(emitted[-1:]))
    driver.acquire("agent:grind", "grind 감자 100", now=time.time())
    seen.clear()
    run({"consent": {"gather": 1}})
    check("an agent's live flag: refused, its what said, nothing ran",
          not seen and emitted[-1]["reason"] == "다른 작업 진행 중 — grind 감자 100", str(emitted[-1:]))
    check("...the agent's flag left alone", driver.holder()["by"] == "agent:grind")
    driver.acquire("agent:grind", "grind 감자 100", now=time.time() - 200)        # beaten 200 s ago: dead
    seen.clear()
    run({"consent": {"gather": 1}})
    check("a dead flag (no beat for 2 min): the order runs", seen.get("holder", {}).get("by") == "widget")
    # the offers on the snapshot
    snap = {"store": {"rows": [{"name": "통나무"}, {"name": "돌멩이"}, {"name": "상급 목재"}]}, "all_materials": {"rows": [{"name": "철 광석"}]}}
    feed.gather_offers(snap, {"통나무": True, "철 광석": False}, (100, 1000), "ok", None)
    mo = snap["mat_orders"]
    check("offers: 통나무 채집 100 on, 철 광석 greyed (no tool), 돌멩이 greyed (byproduct), 상급 목재 none",
          mo["통나무"]["gather"]["disabled"] is False and mo["철 광석"]["gather"]["disabled"] and mo["돌멩이"]["gather"]["disabled"]
          and "상급 목재" not in mo, str(mo))
    feed.gather_offers(snap, {"통나무": True}, (100, 1000), "ok", "grind 감자 100")
    check("...someone driving: greyed with what", snap["mat_orders"]["통나무"]["gather"]["why"] == "다른 작업 진행 중 — grind 감자 100")
except Exception:  # noqa: BLE001
    import traceback
    check("exception", False, traceback.format_exc())
finally:
    shutil.rmtree(TMP, ignore_errors=True)
print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
