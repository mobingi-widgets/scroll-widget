"""runtime/python (user 2026-12-01: "스탠드얼론 파이썬을 다운받아 임베드 형식으로 구동하는게 제일 어디서나 실행하기 안전") -
nothing of the user's (the data folder rules: unit/datahome.test.py):
- scripts/build_dist.py python_runtime: python.org's embeddable 3.12.10 (pinned sha256; downloaded once into the
  workspace's dist/cache, as a release build does), every official file as it came but python312._pth (ours),
  runtime.json = the official list (files) + what this build replaced (ours) - the release precheck's input
- that Python, unpacked as a build lays it out (runtime/python beside src/), runs the feed's modules: the ._pth puts
  ../../src on the path, nothing installed needed
No network and no cached zip: skipped (said so).
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(W, "scripts"))
sys.path.insert(0, os.path.join(W, "src"))
TMP = tempfile.mkdtemp(prefix="widget-runtime-")

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    ok = ok and bool(cond)


sha = lambda b: hashlib.sha256(b).hexdigest()  # noqa: E731

try:
    import build_dist as B  # noqa: E402

    cache = os.path.join(os.path.dirname(W), "dist", "cache")
    if not os.path.isdir(os.path.dirname(cache)):
        cache = os.path.join(tempfile.gettempdir(), "widget-runtime-cache")
    try:
        rt = B.python_runtime(cache)
    except (OSError, SystemExit) as e:
        rt = None
        check("runtime/python: skipped - no cached zip and could not download (%s)" % str(e)[:80], True)
    if rt is not None:
        by = {arc: data for data, arc in rt}
        with zipfile.ZipFile(os.path.join(cache, B.PY_EMBED["name"])) as z:
            official = {i.filename: z.read(i) for i in z.infolist() if not i.is_dir()}
        check("the cached zip is the pinned one", sha(open(os.path.join(cache, B.PY_EMBED["name"]), "rb").read()) == B.PY_EMBED["sha256"])
        same = [n_ for n_ in official if n_ != B.PY_PTH and by.get("runtime/python/" + n_) != official[n_]]
        check("every official file as it came (python.exe, python312.zip, LICENSE.txt ...)", not same and "runtime/python/LICENSE.txt" in by, ", ".join(same[:5]))
        check("python312._pth: ours (src/ on the path, no site)", by["runtime/python/" + B.PY_PTH] == B.PY_PTH_TEXT.encode("ascii"))
        listing = json.loads(by["runtime/python/runtime.json"])
        check("runtime.json: the source pinned, the official list (all but ._pth), ours = ._pth with its sha256",
              listing["schema"] == 1 and listing["source"]["sha256"] == B.PY_EMBED["sha256"]
              and set(listing["files"]) == set(official) - {B.PY_PTH}
              and all(listing["files"][k] == sha(official[k]) for k in listing["files"])
              and listing["ours"] == {B.PY_PTH: sha(B.PY_PTH_TEXT.encode("ascii"))})
        check("...nothing else under runtime/python", set(by) == {"runtime/python/" + k for k in [*listing["files"], *listing["ours"], "runtime.json"]})

        # laid out as a build does: <app>/runtime/python + <app>/src
        app = os.path.join(TMP, "app")
        for arc, data in by.items():
            p = os.path.join(app, *arc.split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as fh:
                fh.write(data)
        shutil.copytree(os.path.join(W, "src"), os.path.join(app, "src"), ignore=shutil.ignore_patterns("__pycache__"))
        env = {k: v for k, v in os.environ.items() if not k.startswith(("PYTHON", "MOBINGI_"))}
        env.update(APPDATA=os.path.join(TMP, "appdata"), MOBINGI_WIDGET_DATA=os.path.join(TMP, "home"), PYTHONUTF8="1")
        r = subprocess.run([os.path.join(app, "runtime", "python", "python.exe"), "-B", "-c",
                            "import sys, paths, game, weekly_scrolls, feed, orders, gather; print(sys.version.split()[0]); print(paths.data_dir())"],
                           cwd=app, env=env, capture_output=True, text=True, encoding="utf-8")
        lines = (r.stdout or "").split()
        check("the bundled Python (3.12.10) runs the feed's modules from ../../src", r.returncode == 0 and lines[:1] == ["3.12.10"], (r.stderr or "")[-300:])
        check("...and keeps the data where the app says (MOBINGI_WIDGET_DATA)", r.returncode == 0 and os.path.normcase(lines[-1]) == os.path.normcase(os.path.join(TMP, "home")), lines[-1:])

except Exception as e:  # noqa: BLE001
    check("exception: %r" % e, False)
finally:
    shutil.rmtree(TMP, ignore_errors=True)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
