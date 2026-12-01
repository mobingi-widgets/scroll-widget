# -*- coding: utf-8 -*-
"""Make the shareable build of 주간 납품 위젯: the program only, no personal data, no game art.
Only when the user asks for one (workspace policy).

    python scripts/build_dist.py                  # -> <workspace>/dist/주간 납품 위젯 <version>.zip
    python scripts/build_dist.py --release        # -> <workspace>/dist/release/scroll-widget/<version>/
    python scripts/build_dist.py --release --out <dir>

--release makes the GitHub release files the widget's updater reads (updater.js):
    scroll-widget-<v>-full.zip   the program ("주간 납품 위젯/" folder) - first install
    scroll-widget-full.zip       the same bytes under a fixed name, signed on its own - for links to
                                 releases/latest/download/ (not in latest.json: updaters never see it)
    scroll-widget-<v>-app.zip    the same files at the top, without icons/ - what an update swaps
                                 in (node_modules, data/ and icons/ stay where they are); also what
                                 모빙기 애드온 installs it from (an add-on)
    both carry runtime/python: python.org's embeddable Python 3.12.10 (user 2026-12-01 - the feed then
    runs on any PC, no Python to install): the zip downloaded once into <out>/cache/, its sha256 pinned
    (PY_EMBED), every file as it came except python312._pth (ours: src/ on the path, no site), and
    runtime/python/runtime.json - the official file list, for the release precheck:
        {"schema": 1, "source": {"url", "name", "sha256"}, "files": {name: sha256 - as in the official zip},
         "ours": {name: sha256 - replaced by this build}}
    (LICENSE.txt, the PSF license, is one of the official files.)
    scroll-widget-notice-<N>.html the notice (이용 안내) of this version, N = its notice-version
    latest.json                  {schema, app, version, pub_date, notes (CHANGELOG), runtime, notice, assets, icon}
                                 icon: assets/tray@2x.png at 64x64 as a data: URL (feed_icon - 모빙기 애드온's list)
    *.minisig                    each of the five, signed by <workspace>/tools/release/sign.js
--release first runs `npm test` (test/run.js) and makes nothing if a suite fails.
Publishing them (tag v<version>) is done separately (tools/release/publish.js).

Left out: node_modules (installed on first run), data/ and every record/log, the tests (test/) and the dev
tools (scripts/: this file), icons/*.png
(cut from the game's screen - each user makes their own), caches. The script refuses to
build if a packed file mentions a name from the local record (a character name), a
webhook or this machine (the workspace path, a path into a user profile folder, the Windows user name),
or if a key file (*.pem, *.key, minisign*) or a Python cache (*.pyc - it holds the
workspace's absolute path) would be packed - personal data and secrets must never ship.
"""
from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile

SCRIPTS = os.path.dirname(os.path.abspath(__file__))
HERE = os.path.dirname(SCRIPTS)            # the app (this file is in its scripts/)
WORKSPACE = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(HERE, "src"))
import paths  # noqa: E402

NAME = "주간 납품 위젯"
APP_ID = "scroll-widget"
SIBLING = "mangho-scanner"           # the other overlay: src/shared/ must match it
INCLUDE_EXT = {".js", ".html", ".css", ".py", ".json", ".md", ".bat", ".cmd", ".png", ".ps1", ".svg"}   # (.svg: assets/skill-icons - fan-made; .cmd: the agent CLI)
SKIP_DIRS = {"node_modules", "data", "__pycache__", ".git", "test", "scripts",
             "runtime"}   # tests and dev tools never ship (runtime/: python_runtime adds it, a local copy never)
SKIP_FILES = {"package-lock.json",
              "AGENTS.md", "CLAUDE.md"}      # instructions for AI agents in the workspace - never shipped
KEY_LIKE = re.compile(r"(\.pem$|\.key$|minisign|\.credentials)", re.I)
ICON_MAX = 8192                      # 모빙기 애드온's cap on a feed icon (source-feed.js ICON_MAX)
# python.org's embeddable package; sha256 of the file as downloaded 2026-11-30 (its MD5 fe8ef205f2e9c3ba44d0cf9954e1abd3
# matches the one python.org's 3.12.10 page lists)
PY_EMBED = {"url": "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip",
            "name": "python-3.12.10-embed-amd64.zip",
            "sha256": "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"}
PY_PTH = "python312._pth"
# ours: the stdlib zip, the folder itself, and the program's src/ (runtime/python -> ../../src: feed.py's imports of
# its own modules - a ._pth replaces sys.path, the script's folder is not added); no site (nothing installed)
PY_PTH_TEXT = "python312.zip\n.\n../../src\n"


def version():
    with open(os.path.join(HERE, "package.json"), encoding="utf-8") as fh:
        return json.load(fh)["version"]


def electron_version():
    with open(os.path.join(HERE, "node_modules", "electron", "package.json"), encoding="utf-8") as fh:
        return json.load(fh)["version"]


def changelog_notes(ver):
    """The CHANGELOG.md section of this version (without its heading)."""
    text = open(os.path.join(HERE, "CHANGELOG.md"), encoding="utf-8").read()
    m = re.search(r"^## %s\b.*?$(.*?)(?=^## |\Z)" % re.escape(ver), text, re.S | re.M)
    return m.group(1).strip() if m else ""


def notice_version():
    """<meta name="notice-version" content="N"> in notice.html - the one place the notice's version is set."""
    m = re.search(r'<meta\s+name="notice-version"\s+content="(\d+)"', open(os.path.join(HERE, "src", "notice.html"), encoding="utf-8").read())
    if not m:
        raise SystemExit("notice.html에 notice-version이 없음")
    return int(m.group(1))


def personal_words():
    """Character names in the local record - none of them may appear in a shipped file."""
    try:
        with open(paths.data("weekly_scrolls.json"), encoding="utf-8") as fh:
            record = json.load(fh)
    except (OSError, json.JSONDecodeError):
        return set()
    return {c.get("name") for c in record.get("chars", {}).values() if c.get("named", True) and c.get("name")}


def files():
    for root, dirs, names in os.walk(HERE):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
        rel_root = os.path.relpath(root, HERE)
        for n in names:
            ext = os.path.splitext(n)[1].lower()
            if ext not in INCLUDE_EXT or n in SKIP_FILES:
                continue
            if rel_root.startswith("icons") and ext == ".png":
                continue                      # game art: not ours to hand out
            yield os.path.join(root, n), os.path.normpath(os.path.join(rel_root, n))


def leaks(text):
    """Where this machine shows through a shipped text: the workspace's absolute path, a user
    profile path (drive, Users, a name), the Windows user name."""
    out = []
    low = text.lower()
    for p in {WORKSPACE, WORKSPACE.replace("\\", "/"), WORKSPACE.replace("\\", "\\\\")}:
        if p.lower() in low:
            out.append("작업 공간 경로")
            break
    if re.search(r"[A-Za-z]:(\\\\|\\|/)+Users(\\\\|\\|/)+\w", text, re.I):
        out.append("사용자 폴더 경로")
    user = os.environ.get("USERNAME", "")
    if len(user) >= 3 and re.search(r"(?<![A-Za-z0-9])%s(?![A-Za-z0-9])" % re.escape(user), text, re.I):
        out.append("Windows 사용자 이름")
    return out


def check(picked):
    words = personal_words()
    bad = []
    for full, rel in picked:
        if KEY_LIKE.search(rel):
            bad.append("%s: 키 파일처럼 보임" % rel)
            continue
        if rel.endswith(".pyc") or "__pycache__" in rel:
            bad.append("%s: Python 캐시 (작업 공간 경로가 박힘)" % rel)
            continue
        if rel.endswith(".png"):
            continue
        text = open(full, encoding="utf-8", errors="replace").read()
        for w in words:
            if w and w in text:
                bad.append("%s: '%s'" % (rel, w))
        if re.search(r"discord(app)?\.com/api/webhooks", text) and not rel.endswith("build_dist.py"):
            bad.append("%s: webhook URL" % rel)
        bad += ["%s: %s" % (rel, f) for f in leaks(text)]
    return bad


def write_zip(out, entries):
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for full, arc in entries:
            if isinstance(full, bytes):
                z.writestr(arc, full)          # (runtime/python: bytes from the official zip, or ours)
            else:
                z.write(full, arc)


def python_runtime(cache_dir):
    """runtime/python for the zips: [(bytes, 'runtime/python/<name>')] - the official embeddable zip (downloaded once into
    cache_dir, refused if its sha256 is not PY_EMBED's), python312._pth ours, runtime.json the file list."""
    import urllib.request
    os.makedirs(cache_dir, exist_ok=True)
    src = os.path.join(cache_dir, PY_EMBED["name"])
    if not os.path.isfile(src) or hashlib.sha256(open(src, "rb").read()).hexdigest() != PY_EMBED["sha256"]:
        tmp = src + ".part"
        with urllib.request.urlopen(PY_EMBED["url"], timeout=120) as r, open(tmp, "wb") as fh:
            fh.write(r.read())
        got = hashlib.sha256(open(tmp, "rb").read()).hexdigest()
        if got != PY_EMBED["sha256"]:
            os.remove(tmp)
            raise SystemExit("받은 %s의 sha256이 고정값과 다름 (%s) — 만들지 않음" % (PY_EMBED["name"], got))
        os.replace(tmp, src)
    out, files, ours = [], {}, {}
    with zipfile.ZipFile(src) as z:
        for info in z.infolist():
            if info.is_dir():
                continue
            data = z.read(info)
            files[info.filename] = hashlib.sha256(data).hexdigest()
            if info.filename == PY_PTH:
                continue
            out.append((data, "runtime/python/" + info.filename))
    pth = PY_PTH_TEXT.encode("ascii")
    ours[PY_PTH] = hashlib.sha256(pth).hexdigest()
    out.append((pth, "runtime/python/" + PY_PTH))
    del files[PY_PTH]
    listing = {"schema": 1, "source": PY_EMBED, "files": files, "ours": ours}
    out.append((json.dumps(listing, indent=1, sort_keys=True).encode("utf-8"), "runtime/python/runtime.json"))
    return out


def feed_icon():
    """The app's icon for its add-on row in 모빙기 애드온's 확장 프로그램: assets/tray@2x.png (the widget has no larger
    one) at 64 x 64, a PNG data URI - over 8 KB stops the release."""
    import base64
    import io
    from PIL import Image
    im = Image.open(os.path.join(HERE, "assets", "tray@2x.png")).convert("RGBA").resize((64, 64), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    data = buf.getvalue()
    if len(data) > ICON_MAX:
        raise SystemExit("피드 아이콘이 %d바이트 — 8KB(%d)를 넘어 릴리스를 만들지 않음" % (len(data), ICON_MAX))
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def asset(path):
    data = open(path, "rb").read()
    return {"name": os.path.basename(path), "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def electron_selftest(files):
    """Check every new signature with the updater as the app runs it - inside Electron, whose
    crypto (BoringSSL) is not node's (1.3.0 shipped an updater that could not hash BLAKE2b there).
    -> (ok, output)"""
    exe = os.path.join(HERE, "node_modules", "electron", "dist", "electron.exe")
    js = ("const u = require(process.argv[1]), fs = require('fs'), p = require('path');"
          "for (const f of process.argv.slice(2)) u.verifyMinisig(fs.readFileSync(f), fs.readFileSync(f + '.minisig', 'utf8'), p.basename(f));"
          "console.log('verified ' + (process.argv.length - 2) + ' in electron ' + process.versions.electron)")
    run = subprocess.run([exe, "-e", js, os.path.join(HERE, "src", "shared", "updater.js"), *files], capture_output=True, text=True,
                         encoding="utf-8", env=dict(os.environ, ELECTRON_RUN_AS_NODE="1"))
    out = (run.stdout + run.stderr).strip()
    return run.returncode == 0 and "verified" in run.stdout, out[-800:]


def shared_diff():
    """src/shared/ holds the copies every overlay shares: byte for byte the same as the other program's (the
    workspace keeps both side by side). -> the differences, [] when none; None without the other program beside
    this one (nothing to compare)."""
    other = os.path.join(WORKSPACE, SIBLING, "src", "shared")
    if not os.path.isdir(other):
        return None

    def listing(top):
        out = {}
        for base, _dirs, names in os.walk(top):
            for n in names:
                full = os.path.join(base, n)
                with open(full, "rb") as fh:
                    out[os.path.relpath(full, top).replace(os.sep, "/")] = fh.read()
        return out

    a, b = listing(os.path.join(HERE, "src", "shared")), listing(other)
    return ["%s: %s" % (n, "여기만 있음" if n not in b else "저쪽만 있음" if n not in a else "내용 다름")
            for n in sorted(set(a) | set(b)) if a.get(n) != b.get(n)]


def not_ascii():
    """.bat (cmd) and .ps1 (Windows PowerShell 5.1) are read in the system code page: ASCII only, wherever they are."""
    bad = []
    for base, dirs, names in os.walk(HERE):
        dirs[:] = [d for d in dirs if d not in ("node_modules", "dist", "out") and not d.startswith(".")]
        for n in names:
            if n.endswith((".bat", ".cmd", ".ps1")):
                with open(os.path.join(base, n), "rb") as fh:
                    if any(b > 127 for b in fh.read()):
                        bad.append(os.path.relpath(os.path.join(base, n), HERE))
    return bad


def run_tests():
    """`npm test` (test/run.js): a release is never made from a tree whose tests fail. -> (ok, its output)"""
    npm = "npm.cmd" if os.name == "nt" else "npm"
    run = subprocess.run([npm, "test"], cwd=HERE, capture_output=True, text=True, encoding="utf-8", errors="replace")
    return run.returncode == 0, (run.stdout or "") + (run.stderr or "")


def main(argv):
    release = "--release" in argv
    out_root = argv[argv.index("--out") + 1] if "--out" in argv else os.path.join(WORKSPACE, "dist")
    bad = not_ascii()
    if bad:
        print("ASCII가 아닌 글자가 있어 만들지 않음: %s" % ", ".join(bad))
        return 1
    diff = shared_diff()
    if diff:
        print("src/shared/가 %s의 것과 달라 만들지 않음 (공통 사본은 두 프로그램에 똑같이):\n  %s" % (SIBLING, "\n  ".join(diff)))
        return 1
    if diff is None:
        print("  (src/shared/: 옆에 %s가 없어 비교하지 않음)" % SIBLING)
    picked = list(files())
    bad = check(picked)
    if bad:
        print("개인 정보·키가 들어 있어 만들지 않음:\n  " + "\n  ".join(bad))
        return 1
    ver = version()
    if "--runtime" in argv:                  # (the test: runtime/python unpacked into <dir>/runtime/python, nothing else)
        dest = argv[argv.index("--runtime") + 1]
        for data, arc in python_runtime(os.path.join(out_root, "cache")):
            p = os.path.join(dest, *arc.split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as fh:
                fh.write(data)
        print(dest)
        return 0
    runtime = python_runtime(os.path.join(out_root, "cache"))
    if not release:
        os.makedirs(out_root, exist_ok=True)
        out = os.path.join(out_root, "%s %s.zip" % (NAME, ver))
        write_zip(out, [(full, os.path.join(NAME, rel)) for full, rel in picked] + [(d, NAME + "/" + a) for d, a in runtime])
        print("%s · %d개 파일" % (out, len(picked)))
        for _, rel in picked:
            print("  " + rel)
        return 0

    if not changelog_notes(ver):
        print("CHANGELOG.md에 %s 절이 없음 — 릴리스 노트가 비어 만들지 않음" % ver)
        return 1
    ok, out = run_tests()
    if not ok:
        print("npm test 실패 — 릴리스를 만들지 않음:\n" + "\n".join(out.strip().splitlines()[-40:]))
        return 1
    print("  " + out.strip().splitlines()[-1])
    icon = feed_icon()                        # (over the cap stops the release before anything is built)
    rel_dir = os.path.join(out_root, "release", APP_ID, ver)
    os.makedirs(rel_dir, exist_ok=True)
    for n in os.listdir(rel_dir):
        os.remove(os.path.join(rel_dir, n))
    full = os.path.join(rel_dir, "%s-%s-full.zip" % (APP_ID, ver))
    appzip = os.path.join(rel_dir, "%s-%s-app.zip" % (APP_ID, ver))
    write_zip(full, [(f, os.path.join(NAME, rel)) for f, rel in picked] + [(d, NAME + "/" + a) for d, a in runtime])
    # the update keeps icons/ in place (the user's own glyph PNGs live there)
    # (and docs/ - the README's pictures are not needed to run)
    write_zip(appzip, [(f, rel) for f, rel in picked if not rel.startswith(("icons" + os.sep, "docs" + os.sep))] + runtime)
    # the notice (이용 안내) of this version: shown before the download when its version went up
    nver = notice_version()
    notice = os.path.join(rel_dir, "%s-notice-%d.html" % (APP_ID, nver))
    with open(os.path.join(HERE, "src", "notice.html"), "rb") as src, open(notice, "wb") as dst:
        dst.write(src.read())
    feed = {
        "schema": 1, "app": APP_ID, "version": ver,
        "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "notes": changelog_notes(ver),
        "runtime": {"electron": electron_version(), "python": "3.12.10 (runtime/python)"},
        "notice": {"version": nver, **asset(notice)},
        "assets": {"app": asset(appzip), "full": asset(full)},
        "icon": icon,
    }
    # the first-install zip again under a fixed name (user 2026-11-27): posts can link
    # releases/latest/download/<app>-full.zip and always hand out the newest build. Same bytes,
    # its own signature (the trusted comment names the file); never in latest.json - the updater
    # checks assets.full.name == <app>-<v>-full.zip, so that one keeps its name
    fixed = os.path.join(rel_dir, "%s-full.zip" % APP_ID)
    with open(full, "rb") as src, open(fixed, "wb") as dst:
        while True:
            chunk = src.read(1 << 20)
            if not chunk:
                break
            dst.write(chunk)
    if asset(fixed)["sha256"] != asset(full)["sha256"]:
        print("고정 이름 사본이 원본과 다름 — 만들지 않음")
        return 1
    latest = os.path.join(rel_dir, "latest.json")
    with open(latest, "w", encoding="utf-8") as fh:
        json.dump(feed, fh, ensure_ascii=False, indent=1)
    sign = subprocess.run(["node", os.path.join(WORKSPACE, "tools", "release", "sign.js"), appzip, full, fixed, notice, latest],
                          capture_output=True, text=True, encoding="utf-8")
    if sign.returncode != 0:
        print("서명 실패:\n" + sign.stderr[-1000:])
        return 1
    ok, out = electron_selftest([appzip, full, fixed, notice, latest])
    if not ok:
        print("Electron 안에서 서명 확인 실패 — 앱이 이 릴리스를 받을 수 없음, 게시하지 말 것:\n" + out)
        return 1
    print("  " + out.splitlines()[-1])
    for n in sorted(os.listdir(rel_dir)):
        print("  %-40s %10.1f KB" % (n, os.path.getsize(os.path.join(rel_dir, n)) / 1e3))
    print(rel_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
