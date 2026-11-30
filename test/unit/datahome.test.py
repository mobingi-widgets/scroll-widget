"""The records in the app's own data (user 2026-12-01: "앱 데이터 삭제 시 runs 도 지워지도록 runs 의 위치를 구성하고, 에이전트가
이 앱에 질의 시 runs 경로를 알려주면") - temp folders only, the registry files too (MOBINGI_WIDGET_WHERE,
MOBINGI_WORKSPACE_FILE), nothing of the user's:
- paths.data_dir: MOBINGI_WIDGET_DATA > the registry's current app (its folder there) > the workspace's runs/ (one
  warning line) - a registered folder that is gone is not used
- paths.runs_dir (other tools' run logs, read only): MOBINGI_WIDGET_RUNS > workspace.json > the workspace's runs/
- adopt_old: only the widget's own files, the record last, sha256 checked, the originals into _moved-to-widget-<date>/,
  the pointer .old; nothing when the target has a record or no source has one; other files of the folder stay
- feed.py adopt(): MOBINGI_WIDGET_OLD {sources, pointer} - the pointer's folder first - and the 'adopted' line
- scripts/migrate_data.py: no --yes = nothing changed; --yes moves (+ icons copied); refused while a live driver flag
  is up, or when the target has a record
- widget.py where: data, runs, found, the registered app
"""
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import contextlib

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-datahome-")
os.environ["MOBINGI_WIDGET_WHERE"] = os.path.join(TMP, "local", "mobingi", "scroll-widget.json")
os.environ["MOBINGI_WORKSPACE_FILE"] = os.path.join(TMP, "local", "mobingi", "workspace.json")
for k in ("MOBINGI_WIDGET_DATA", "MOBINGI_WIDGET_RUNS", "MOBINGI_WIDGET_OLD"):
    os.environ.pop(k, None)
sys.path.insert(0, os.path.join(W, "src"))
import paths  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    ok = ok and bool(cond)


def write(p, text):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(text)


same = lambda a, b: os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))  # noqa: E731
ws_runs = paths._workspace_runs()

try:
    # ---- data_dir
    app_data = os.path.join(TMP, "addon-data", "scroll-widget", "data")
    os.makedirs(app_data)
    err = io.StringIO()
    with contextlib.redirect_stderr(err):
        d0 = paths.data_dir()
    check("nothing registered: the workspace's runs/ (this checkout sits in it) or the program's data/, with one warning",
          same(d0, ws_runs) if ws_runs else same(d0, os.path.join(paths.PROGRAM, "data")), d0)
    check("...the warning line", "등록" in err.getvalue() if ws_runs else True, err.getvalue().strip())
    write(paths.WHERE, json.dumps({"v": 1, "current": "addon", "apps": {
        "addon": {"data_dir": app_data, "version": "1.14.0", "host": "mobingi-addon", "pid": 1, "at": "2026-12-01T00:00:00Z"},
        "standalone": {"data_dir": os.path.join(TMP, "gone"), "version": "1.14.0", "host": None, "pid": 2, "at": "2026-11-30T00:00:00Z"}}}))
    check("registered: the current app's folder", same(paths.data_dir(), app_data) and same(paths.data("weekly_scrolls.json"), os.path.join(app_data, "weekly_scrolls.json")))
    j = json.load(open(paths.WHERE, encoding="utf-8"))
    j["current"] = "standalone"
    write(paths.WHERE, json.dumps(j))
    check("...a registered folder that is gone: not used", not paths.registered_dir() and not same(paths.data_dir(), os.path.join(TMP, "gone")))
    j["current"] = "addon"
    write(paths.WHERE, json.dumps(j))
    os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "explicit")
    check("MOBINGI_WIDGET_DATA (what the app passes its feed): over the registry", same(paths.data_dir(), os.path.join(TMP, "explicit")))
    del os.environ["MOBINGI_WIDGET_DATA"]

    # ---- runs_dir
    check("runs_dir, nothing said: the workspace's runs/ (or the data folder)", same(paths.runs_dir(), ws_runs or paths.data_dir()))
    logs = os.path.join(TMP, "workspace", "runs")
    os.makedirs(logs)
    write(paths.WORKSPACE_FILE, json.dumps({"v": 1, "runs_dir": logs, "at": "x"}))
    check("...workspace.json (written by mmlib)", same(paths.runs_dir(), logs) and same(paths.runs("2026-12-01.jsonl"), os.path.join(logs, "2026-12-01.jsonl")))
    os.environ["MOBINGI_WIDGET_RUNS"] = os.path.join(TMP, "r2")
    check("...MOBINGI_WIDGET_RUNS over it", same(paths.runs_dir(), os.path.join(TMP, "r2")))
    del os.environ["MOBINGI_WIDGET_RUNS"]

    # ---- adopt_old
    old = os.path.join(TMP, "old-runs")
    for f in paths.OWN_FILES:
        write(os.path.join(old, f), '{"f": "%s"}' % f)
    write(os.path.join(old, "2026-11-30.jsonl"), "{}\n")
    write(os.path.join(old, "loot_x.jsonl"), "{}\n")
    write(os.path.join(old, "driver.json"), "{}")
    ptr = os.path.join(TMP, "ud", "data-dir.txt")
    write(ptr, old + "\n")
    target = os.path.join(TMP, "new", "data")
    plan = paths.adopt_old(target, [os.path.join(TMP, "none"), old], pointer=ptr, apply=False)
    check("adopt_old, apply=False: the plan (the record last), nothing changed",
          plan and plan["files"][-1] == "weekly_scrolls.json" and set(plan["files"]) == set(paths.OWN_FILES) and not os.path.exists(target)
          and os.path.isfile(os.path.join(old, "weekly_scrolls.json")), json.dumps(plan, ensure_ascii=False)[:200])
    r = paths.adopt_old(target, [old], pointer=ptr)
    moved_ok = all(open(os.path.join(target, f), encoding="utf-8").read() == '{"f": "%s"}' % f for f in paths.OWN_FILES)
    check("...applied: the widget's 7 files in the target, the same bytes", moved_ok)
    check("...the originals in _moved-to-widget-<date>/ (not deleted), none left beside",
          all(os.path.isfile(os.path.join(r["kept"], f)) and not os.path.exists(os.path.join(old, f)) for f in paths.OWN_FILES))
    check("...the other tools' files stay where they were (run log, loot log, driver.json)",
          all(os.path.isfile(os.path.join(old, f)) for f in ("2026-11-30.jsonl", "loot_x.jsonl", "driver.json"))
          and not os.path.exists(os.path.join(target, "loot_x.jsonl")))
    check("...the pointer renamed .old", not os.path.exists(ptr) and os.path.isfile(ptr + ".old"))
    check("...again: nothing (the target has a record)", paths.adopt_old(target, [r["kept"]]) is None)
    check("...no source with a record: nothing", paths.adopt_old(os.path.join(TMP, "new2"), [os.path.join(TMP, "none")]) is None)

    # ---- feed.py adopt(): the pointer's folder first
    old2 = os.path.join(TMP, "old2")
    write(os.path.join(old2, "weekly_scrolls.json"), "{}")
    prog_data = os.path.join(TMP, "progdata")
    write(os.path.join(prog_data, "weekly_scrolls.json"), '{"prog": 1}')
    ptr2 = os.path.join(TMP, "ud2", "data-dir.txt")
    write(ptr2, old2 + "\n")
    t2 = os.path.join(TMP, "t2")
    env = {**os.environ, "MOBINGI_WIDGET_DATA": t2, "MOBINGI_WIDGET_OLD": json.dumps({"sources": [prog_data], "pointer": ptr2}), "PYTHONUTF8": "1"}
    code = "import sys; sys.argv=['feed.py']; import feed; feed.adopt()"
    p = subprocess.run([sys.executable, "-B", "-c", code], cwd=os.path.join(W, "src"), env=env, capture_output=True, text=True, encoding="utf-8")
    line = next((json.loads(x) for x in p.stdout.splitlines() if '"adopted"' in x), None)
    check("feed adopt(): the pointer's folder first, told as an 'adopted' line (ok, files, from, pointer)",
          p.returncode == 0 and line and line["ok"] and same(line["from"], old2) and line["files"] == ["weekly_scrolls.json"] and line["pointer"]
          and os.path.isfile(os.path.join(t2, "weekly_scrolls.json")) and os.path.isfile(os.path.join(prog_data, "weekly_scrolls.json")),
          (p.stdout + p.stderr)[-300:])
    env["MOBINGI_WIDGET_OLD"] = ""
    env["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "t3")
    p = subprocess.run([sys.executable, "-B", "-c", code], cwd=os.path.join(W, "src"), env=env, capture_output=True, text=True, encoding="utf-8")
    check("...no MOBINGI_WIDGET_OLD (the developer's copy, an add-on): nothing", p.returncode == 0 and '"adopted"' not in p.stdout, p.stderr[-200:])

    # ---- scripts/migrate_data.py
    mig = os.path.join(W, "scripts", "migrate_data.py")
    src3 = os.path.join(TMP, "runs3")
    for f in paths.OWN_FILES:
        write(os.path.join(src3, f), "x")
    write(os.path.join(TMP, "icons3", "cooking.png"), "png")
    dst3 = os.path.join(TMP, "addon3", "data")
    run = lambda *a: subprocess.run([sys.executable, "-B", mig, *a], capture_output=True, text=True, encoding="utf-8", env={**os.environ, "PYTHONUTF8": "1"})  # noqa: E731
    write(os.path.join(src3, "driver.json"), json.dumps({"by": "agent:x", "what": "채집", "beat": time.time()}))
    p = run("--from", src3, "--to", dst3)
    check("migrate_data: refused while someone drives the character (a live flag)", p.returncode == 1 and "움직이는 중" in p.stdout, p.stdout)
    write(os.path.join(src3, "driver.json"), json.dumps({"by": "agent:x", "what": "채집", "beat": time.time() - 999}))
    p = run("--from", src3, "--to", dst3, "--icons", os.path.join(TMP, "icons3"))
    check("...a dead flag: no --yes - the plan (7 files, the icons), nothing changed",
          p.returncode == 0 and "--yes" in p.stdout and "그림 1개" in p.stdout and not os.path.exists(dst3) and os.path.isfile(os.path.join(src3, "weekly_scrolls.json")), p.stdout)
    p = run("--from", src3, "--to", dst3, "--icons", os.path.join(TMP, "icons3"), "--yes")
    check("...--yes: moved, the icons copied to <to>/../icons (kept where they were)",
          p.returncode == 0 and all(os.path.isfile(os.path.join(dst3, f)) for f in paths.OWN_FILES)
          and os.path.isfile(os.path.join(TMP, "addon3", "icons", "cooking.png")) and os.path.isfile(os.path.join(TMP, "icons3", "cooking.png")), p.stdout + p.stderr)
    write(os.path.join(src3, "weekly_scrolls.json"), "y")
    p = run("--from", src3, "--to", dst3, "--yes")
    check("...the target has a record already: refused", p.returncode == 1 and "이미" in p.stdout, p.stdout)

    # ---- widget.py where
    p = subprocess.run([sys.executable, "-B", os.path.join(W, "src", "widget.py"), "where", "--json"], capture_output=True, text=True, encoding="utf-8",
                       env={**os.environ, "PYTHONUTF8": "1"})
    o = json.loads(p.stdout) if p.returncode == 0 else {}
    check("widget.py where --json: the registered app's data, the run logs (workspace.json), found, which app",
          same(o.get("data", ""), app_data) and same(o.get("runs", ""), logs) and o.get("found") is True and o.get("app") == "addon"
          and o.get("appVersion") == "1.14.0" and same(o.get("registry", ""), paths.WHERE), p.stdout[-300:] + p.stderr[-200:])
except Exception as e:  # noqa: BLE001
    import traceback
    traceback.print_exc()
    check("exception: %r" % e, False)
finally:
    import shutil
    shutil.rmtree(TMP, ignore_errors=True)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
