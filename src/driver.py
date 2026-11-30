# -*- coding: utf-8 -*-
"""driver - who is driving the character right now (user 2026-11-29: the overlay's orders - craft, process, gather - and
an agent's task must not move one character at the same time). One file, <data>/driver.json:

    {"by": "widget" | "<agent / task name>", "what": "채집 100 · 통나무", "kind": "gather", "item": "통나무",
     "pid": 1234, "since": <epoch s>, "beat": <epoch s>}

whoever starts something that moves the character takes it (acquire), keeps it alive (beat, every BEAT seconds) and
gives it back when done (release). A flag whose beat is older than STALE seconds is dead (its owner crashed): nobody
holds it. Writes are atomic (temp file + replace); acquire is a check then a write - two starting in the same instant
can both win, which the beat-age rule then settles within a beat (good enough for one person's PC).

    import driver                       # (tools/: sys.path to scroll-widget/src, as tools/widget.py does)
    ok, holder = driver.acquire("agent:grind", "채집 · 통나무", kind="gather", item="통나무")
    if not ok: print("다른 작업 진행 중 —", holder["what"])
    ... driver.beat("agent:grind") every 30 s ...
    driver.release("agent:grind")
    driver.holder()  -> the live flag or None

Data only - no game calls. The path follows paths.py data_dir (MOBINGI_WIDGET_DATA, the app's registered folder, the
workspace's runs/)."""
from __future__ import annotations

import json
import os
import time

import paths

BEAT = 30            # s - the holder writes its beat this often
STALE = 120          # s - a flag not beaten for this long is dead


def path():
    return paths.data("driver.json")


def _read():
    try:
        with open(path(), encoding="utf-8") as fh:
            d = json.load(fh)
        return d if isinstance(d, dict) and d.get("by") else None
    except (OSError, ValueError):
        return None


def _write(d):
    p = path()
    tmp = "%s.%d.tmp" % (p, os.getpid())
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(d, fh, ensure_ascii=False)
    os.replace(tmp, p)


def holder(now=None):
    """The live flag ({by, what, kind, item, pid, since, beat}) or None (none, or dead: not beaten for STALE s)."""
    d = _read()
    now = time.time() if now is None else now
    if not d or now - float(d.get("beat") or 0) > STALE:
        return None
    return d


def acquire(by, what, kind=None, item=None, now=None):
    """Take the flag for `by` -> (True, mine) or (False, the other holder). Taking it again by the same `by` renews it."""
    now = time.time() if now is None else now
    d = holder(now)
    if d and d.get("by") != by:
        return False, d
    mine = {"by": by, "what": what, "kind": kind, "item": item, "pid": os.getpid(),
            "since": (d or {}).get("since", now) if d else now, "beat": now}
    try:
        _write(mine)
    except OSError:
        return False, None
    return True, mine


def beat(by, now=None):
    """Keep `by`'s flag alive -> False when it is not `by`'s any more (released, taken over after it died)."""
    now = time.time() if now is None else now
    d = _read()
    if not d or d.get("by") != by:
        return False
    d["beat"] = now
    try:
        _write(d)
    except OSError:
        return False
    return True


def release(by):
    """Give it back (only `by`'s own; a flag of someone else is left alone) -> whether it was `by`'s."""
    d = _read()
    if not d or d.get("by") != by:
        return False
    try:
        os.remove(path())
    except OSError:
        return False
    return True
