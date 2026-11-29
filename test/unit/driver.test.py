"""The shared 'someone is driving the character' flag (src/driver.py, 2026-11-29) on a temp data folder and a pretend
clock: acquire by one, refused to another (who is told the holder), renewed by the same one (its start kept); a beat
keeps it alive, a flag not beaten for 2 min is dead (anyone takes it); release only by its owner; the file's fields."""
import json
import os
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="driver-test-")
os.environ["MOBINGI_WIDGET_DATA"] = TMP
sys.path.insert(0, os.path.join(W, "src"))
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


try:
    T = 1_800_000_000.0
    check("nobody at first", driver.holder(T) is None)
    got, me = driver.acquire("widget", "채집 100 · 통나무", kind="gather", item="통나무", now=T)
    check("acquire: taken, the flag written", got and me["by"] == "widget" and os.path.exists(driver.path()))
    d = json.load(open(driver.path(), encoding="utf-8"))
    check("the file: by · what · kind · item · pid · since · beat", set(d) == {"by", "what", "kind", "item", "pid", "since", "beat"}
          and d["pid"] == os.getpid() and d["since"] == T, str(d))
    got, other = driver.acquire("agent:grind", "채집 · 감자", now=T + 10)
    check("another one: refused, told who holds it", not got and other["by"] == "widget" and other["what"] == "채집 100 · 통나무")
    got, me = driver.acquire("widget", "채집 100 · 통나무", kind="gather", now=T + 20)
    check("the same one again: renewed, its start kept", got and me["since"] == T and me["beat"] == T + 20)
    check("beat by the holder: alive", driver.beat("widget", now=T + 100) and driver.holder(T + 200)["beat"] == T + 100)
    check("beat by someone else: no", driver.beat("agent:grind", now=T + 110) is False)
    check("not beaten for 2 min: dead (nobody holds it)", driver.holder(T + 100 + 121) is None)
    got, other = driver.acquire("agent:grind", "채집 · 감자", now=T + 100 + 121)
    check("...and another may take it", got and other["by"] == "agent:grind")
    check("the old owner's beat now: refused (it is not its any more)", driver.beat("widget", now=T + 230) is False)
    check("release by someone else: left alone", driver.release("widget") is False and driver.holder(T + 230)["by"] == "agent:grind")
    check("release by the owner: gone", driver.release("agent:grind") and driver.holder(T + 230) is None and not os.path.exists(driver.path()))
    with open(driver.path(), "w", encoding="utf-8") as fh:
        fh.write("not json")
    check("a broken file: nobody (and acquire works over it)", driver.holder(T) is None and driver.acquire("widget", "x", now=T)[0])
except Exception:  # noqa: BLE001
    import traceback
    check("exception", False, traceback.format_exc())
finally:
    shutil.rmtree(TMP, ignore_errors=True)
print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
