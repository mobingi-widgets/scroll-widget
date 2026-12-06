"""game.exe() - where the CLI is found (bug 2026-12-06: a game installed outside C~F:\\Program Files (x86)\\MabinogiMobile
gave "noexe"). Order: MOBINGI_CLI -> registry uninstall entry -> a running game's folder -> default paths -> PATH;
each source failing quietly, a found path kept while it exists, a miss not searched again for MISS_WAIT s.
Stand-ins only: the sources are swapped out, a temp folder holds a fake CLI - the real registry/processes untouched,
except one read of _from_registry / _from_running that must not raise."""
import os
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(W, "src"))
os.environ.pop("MOBINGI_CLI", None)
import game  # noqa: E402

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


tmp = tempfile.mkdtemp(prefix="cliexe-")
reg_dir, run_dir = os.path.join(tmp, "reg"), os.path.join(tmp, "run")
for d in (reg_dir, run_dir):
    os.makedirs(d)
    open(os.path.join(d, game.CLI_NAME), "wb").close()
reg_cli, run_cli = os.path.join(reg_dir, game.CLI_NAME), os.path.join(run_dir, game.CLI_NAME)

calls = []
state = {"reg": None, "run": None, "path": None, "boom": False}
real = (game._from_registry, game._from_running, game._on_path, game.DEFAULT_EXES)


def src(name):
    def f():
        calls.append(name)
        if state["boom"]:
            raise OSError("boom")
        return state[name]
    return f


game._from_registry, game._from_running, game._on_path = src("reg"), src("run"), src("path")
game.DEFAULT_EXES = [os.path.join(tmp, "nowhere", game.CLI_NAME)]


def reset():
    game._found, game._missed = None, 0.0
    calls.clear()


# ---- _cli_in: only a folder that holds the CLI
check("_cli_in(folder with the CLI)", game._cli_in(reg_dir) == reg_cli)
check("_cli_in(quoted folder)", game._cli_in('"%s"' % reg_dir) == reg_cli)
check("_cli_in(folder without it) -> None", game._cli_in(tmp) is None)
check("_cli_in('') / None -> None", game._cli_in("") is None and game._cli_in(None) is None)

# ---- order
reset()
os.environ["MOBINGI_CLI"] = r"X:\env\MabinogiMobile_CLI.exe"
state.update(reg=reg_cli, run=run_cli)
check("MOBINGI_CLI first, nothing searched", game.exe() == os.environ["MOBINGI_CLI"] and calls == [])
del os.environ["MOBINGI_CLI"]

reset()
check("registry before a running game", game.exe() == reg_cli and calls == ["reg"], str(calls))
reset()
state.update(reg=None)
check("no registry entry -> the running game's folder", game.exe() == run_cli and calls == ["reg", "run"], str(calls))
reset()
state.update(run=None)
game.DEFAULT_EXES = [os.path.join(tmp, "nowhere", game.CLI_NAME), reg_cli]
check("then the default paths", game.exe() == reg_cli and calls == ["reg", "run"], str(calls))
game.DEFAULT_EXES = [os.path.join(tmp, "nowhere", game.CLI_NAME)]
reset()
state.update(path=run_cli)
check("then PATH", game.exe() == run_cli and calls == ["reg", "run", "path"], str(calls))

# ---- failures are quiet
reset()
state.update(boom=True)
check("every source raising -> the bare name, no exception", game.exe() == "MabinogiMobile_CLI")
state.update(boom=False)

# ---- cache
reset()
state.update(reg=reg_cli, run=None, path=None)
game.exe()
calls.clear()
check("found path kept: no search on the next call", game.exe() == reg_cli and calls == [], str(calls))
os.remove(reg_cli)
state.update(reg=None, run=run_cli)
check("kept path gone -> searched again", game.exe() == run_cli and calls == ["reg", "run"], str(calls))

# ---- a miss waits MISS_WAIT before searching again
reset()
state.update(reg=None, run=None, path=None)
check("nothing found -> the bare name", game.exe() == "MabinogiMobile_CLI")
calls.clear()
state.update(run=run_cli)
check("within MISS_WAIT: no new search", game.exe() == "MabinogiMobile_CLI" and calls == [], str(calls))
game._missed -= game.MISS_WAIT + 1
check("after MISS_WAIT: searched again, found", game.exe() == run_cli and calls == ["reg", "run"], str(calls))

# ---- forget(): the game window appeared -> a miss is not kept
reset()
state.update(reg=None, run=None, path=None)
game.exe()
state.update(run=run_cli)
calls.clear()
game.forget()
check("forget() ends the miss wait: searched at once", game.exe() == run_cli and calls == ["reg", "run"], str(calls))

# ---- the user's pick (☰ → 커넥터 위치 지정…): right after MOBINGI_CLI
picked_dir = os.path.join(tmp, "picked")
os.makedirs(picked_dir)
picked = os.path.join(picked_dir, game.CLI_NAME)
open(picked, "wb").close()
open(reg_cli, "wb").close()
reset()
state.update(reg=reg_cli, run=run_cli)
game.exe()                       # something kept ...
game.pick(picked)                # ... a pick drops it
check("pick(): before the registry, the kept path dropped", game.exe() == picked and calls == ["reg"], str(calls))
os.environ["MOBINGI_CLI"] = r"X:\env\MabinogiMobile_CLI.exe"
check("MOBINGI_CLI still before the pick", game.exe() == os.environ["MOBINGI_CLI"])
del os.environ["MOBINGI_CLI"]
os.remove(picked)
calls.clear()
check("picked file gone -> quietly the next (registry)", game.exe() == reg_cli and calls == ["reg"], str(calls))
game.pick(None)

# ---- the default paths: Program Files (x86) then Nexon (a customer's PC 2026-12-06), C..F each
d = [p.lower() for p in real[3]]
check("defaults: 8 paths, Program Files (x86) C..F then Nexon C..F",
      len(d) == 8 and all("program files (x86)" in p for p in d[:4]) and all("\\nexon\\mabinogimobile\\" in p for p in d[4:])
      and [p[0] for p in d] == list("cdefcdef"), str(d))

# ---- nothing found: MMError NOEXE (not FileNotFoundError - the feed went down on it), no process started
import subprocess  # noqa: E402
ran = []
real_run = subprocess.run
subprocess.run = lambda *a, **k: ran.append(a) or real_run(*a, **k)
reset()
state.update(reg=None, run=None, path=None)
try:
    game.call("status")
    check("nothing found -> MMError", False)
except game.MMError as e:
    check("nothing found -> MMError missing() (code noexe), nothing run", e.missing() and not e.closed() and ran == [], repr(e))
os.environ["MOBINGI_CLI"] = os.path.join(tmp, "gone", game.CLI_NAME)
try:
    game.call("status")
    check("a path that does not start -> MMError", False)
except game.MMError as e:
    check("a path that does not start -> MMError missing(), not OSError", e.missing(), repr(e))
except OSError as e:
    check("a path that does not start -> MMError missing(), not OSError", False, repr(e))
del os.environ["MOBINGI_CLI"]
subprocess.run = real_run

# ---- the real sources on this machine must not raise (whatever they find)
game._from_registry, game._from_running, game._on_path, game.DEFAULT_EXES = real
for f in (game._from_registry, game._from_running):
    try:
        r = f()
        check(f"real {f.__name__}() returns a CLI path or None", r is None or (os.path.isfile(r)
              and os.path.basename(r).lower() == game.CLI_NAME.lower()), str(r))
    except Exception as e:  # noqa: BLE001
        check(f"real {f.__name__}() does not raise", False, repr(e))

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
