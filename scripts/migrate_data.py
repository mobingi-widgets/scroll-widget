# -*- coding: utf-8 -*-
"""Move the widget's records into an app's data folder, once (1.14.0, user 2026-12-01: the records live in the app's
data). The same rule the app runs by itself on its first start (src/paths.py adopt_old): only while the target has no
record yet; the widget's own files only (paths.OWN_FILES - not the run logs, loot logs or anything else of the folder);
each copied and its sha256 checked, then the original moved into <from>/_moved-to-widget-<date>/ (not deleted).

    python scripts/migrate_data.py --from <folder> --to <data folder>            # what it would do
    python scripts/migrate_data.py --from <folder> --to <data folder> --yes      # do it
      [--pointer <data-dir.txt>]   the old pointer too: renamed .old
      [--icons <icons folder>]     the life-skill glyphs (*.png) copied into <to>/../icons/ (kept where they were)

Close the widget (installed copy and add-on) first, and run nothing that drives the character (driver.json).
Exit 0 done or nothing to do, 1 refused, 2 usage.
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))
import driver  # noqa: E402
import paths  # noqa: E402


def take(argv, name):
    if name in argv:
        i = argv.index(name)
        if i + 1 < len(argv):
            v = argv[i + 1]
            del argv[i:i + 2]
            return v
    return None


def main(argv):
    argv = list(argv)
    yes = "--yes" in argv
    src, dst = take(argv, "--from"), take(argv, "--to")
    pointer, icons = take(argv, "--pointer"), take(argv, "--icons")
    if not src or not dst:
        print(__doc__.strip())
        return 2
    try:
        with open(os.path.join(src, "driver.json"), encoding="utf-8") as fh:
            d = json.load(fh)
        if d.get("by") and time.time() - float(d.get("beat") or 0) <= driver.STALE:   # (driver.py's rule: a dead flag is nobody's)
            print("누가 캐릭터를 움직이는 중 (%s) — 끝난 뒤에 다시" % d.get("by"))
            return 1
    except (OSError, ValueError, AttributeError):
        pass
    if os.path.isfile(os.path.join(dst, "weekly_scrolls.json")):
        print("대상에 이미 기록이 있음 — 옮기지 않음: %s" % dst)
        return 1
    plan = paths.adopt_old(dst, [src], pointer=pointer, apply=False)
    if not plan:
        print("옮길 기록이 없음 (%s에 weekly_scrolls.json 없음)" % src)
        return 0
    pngs = sorted(glob.glob(os.path.join(icons, "*.png"))) if icons else []
    icon_dst = os.path.join(os.path.dirname(os.path.abspath(dst)), "icons")
    print("%s → %s" % (plan["from"], plan["to"]))
    for f in plan["files"]:
        print("  %-28s %8.1f KB" % (f, os.path.getsize(os.path.join(src, f)) / 1e3))
    print("원본은 %s로 옮김 (지우지 않음)" % plan["kept"])
    if plan["pointer"]:
        print("포인터 %s → .old" % plan["pointer"])
    if pngs:
        print("그림 %d개 → %s (원본은 그대로)" % (len(pngs), icon_dst))
    if not yes:
        print("(바뀐 것 없음 — 하려면 --yes)")
        return 0
    r = paths.adopt_old(dst, [src], pointer=pointer, apply=True)
    if pngs:
        os.makedirs(icon_dst, exist_ok=True)
        for p in pngs:
            shutil.copy2(p, os.path.join(icon_dst, os.path.basename(p)))
    print("옮김: %d개%s" % (len(r["files"]), " · 그림 %d개" % len(pngs) if pngs else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
