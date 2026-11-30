# -*- coding: utf-8 -*-
"""Where the program and its data live (user 2026-12-01: the records live in the app's own data - deleting the app's
data deletes them; an agent asks where they are).

The program is this folder. Personal data never lives in it, so the folder can be handed to someone else as it is.

Its own data - data_dir(), written (records, hand fixes, the notify queue, the timeline, wings, the driver flag):
    MOBINGI_WIDGET_DATA=<dir>            the app always sets it for its feed (main.js): an add-on - the host's
                                         addon-data/scroll-widget/data; an installed copy - %APPDATA%/
                                         mobingi-scroll-widget/data; the developer's copy - the workspace's runs/.
                                         Tests set it too.
    the registry (WHERE)                 outside the app (tools, agents): the folder the app last said it uses -
                                         %LOCALAPPDATA%/mobingi/scroll-widget.json, written by main.js at start
    <workspace>/runs                     none registered, this folder in the mobingi workspace (a developer's
                                         checkout) - with one warning line on stderr
    <this folder>/data                   otherwise
Other tools' run logs - runs_dir(), read only (<date>.jsonl: the commands an agent ran; loot_*.jsonl):
    MOBINGI_WIDGET_RUNS=<dir> > %LOCALAPPDATA%/mobingi/workspace.json "runs_dir" (written by the workspace's
    tools/mmlib.py) > <workspace>/runs beside this folder > data_dir()
(data-dir.txt, the pointer of 1.13 and before, is gone: adopt_old() moves what it pointed at once.)
"""
from __future__ import annotations

import datetime
import hashlib
import json
import os
import shutil
import sys

# the program folder: the one above src/ (this file)
PROGRAM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_LOCAL = os.path.join(os.environ.get("LOCALAPPDATA", ""), "mobingi")
WHERE = os.environ.get("MOBINGI_WIDGET_WHERE") or os.path.join(_LOCAL, "scroll-widget.json")
WORKSPACE_FILE = os.environ.get("MOBINGI_WORKSPACE_FILE") or os.path.join(_LOCAL, "workspace.json")
# the widget's own files - what adopt_old() moves (driver.json, a flag of the moment, is made anew)
OWN_FILES = ("weekly_scrolls.json", "weekly_scrolls_widget.json", "scrolls_crafted.json", "widget_edits.jsonl",
             "widget_notify.jsonl", "wings_daily.json", "char_timeline.jsonl")

_warned = False


def _read_json(path):
    try:
        with open(path, encoding="utf-8-sig") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def _workspace_runs():
    parent = os.path.dirname(PROGRAM)
    if os.path.isfile(os.path.join(parent, "tools", "mmlib.py")) and os.path.isdir(os.path.join(parent, "runs")):
        return os.path.join(parent, "runs")
    return None


def where():
    """The registry: {v, current, apps: {kind: {data_dir, version, host, pid, at}}} or None."""
    j = _read_json(WHERE)
    return j if isinstance(j, dict) and j.get("v") == 1 and isinstance(j.get("apps"), dict) else None


def registered_dir():
    """The data folder the app registered last (its folder there), or None."""
    j = where()
    a = j and j["apps"].get(j.get("current"))
    d = a and a.get("data_dir")
    return d if isinstance(d, str) and os.path.isdir(d) else None


def data_dir():
    global _warned
    path = os.environ.get("MOBINGI_WIDGET_DATA") or registered_dir()
    if not path:
        path = _workspace_runs()
        if path and not _warned:
            _warned = True
            print("(위젯 데이터 위치를 찾지 못해 작업 공간 runs\\를 씀 — 위젯을 한 번 켜면 그 자리를 등록합니다)", file=sys.stderr)
        path = path or os.path.join(PROGRAM, "data")
    os.makedirs(path, exist_ok=True)
    return path


def data(name):
    return os.path.join(data_dir(), name)


def runs_dir():
    """Where other tools' run logs are (read only)."""
    env = os.environ.get("MOBINGI_WIDGET_RUNS")
    if env:
        return env
    j = _read_json(WORKSPACE_FILE)
    d = j.get("runs_dir") if isinstance(j, dict) else None
    if isinstance(d, str) and os.path.isdir(d):
        return d
    return _workspace_runs() or data_dir()


def runs(name):
    return os.path.join(runs_dir(), name)


def _sha(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def adopt_old(target, sources, pointer=None, apply=True):
    """Once (1.14.0): the widget's own files from where 1.13 and before kept them into target - only while target has
    no record (weekly_scrolls.json) yet. sources: folders to look in, first with a record wins. Each file copied, its
    sha256 checked, then the original moved into <source>/_moved-to-widget-<date>/ (not deleted). pointer: the old
    data-dir.txt - renamed data-dir.txt.old. apply=False: what it would do.
    -> {"from", "to", "files": [...], "kept": dir, "pointer"} or None (nothing to do)."""
    if os.path.isfile(os.path.join(target, "weekly_scrolls.json")):
        return None
    src = next((s for s in sources if s and os.path.normcase(os.path.abspath(s)) != os.path.normcase(os.path.abspath(target))
                and os.path.isfile(os.path.join(s, "weekly_scrolls.json"))), None)
    if not src:
        return None
    # (the record last: it is what says "moved" - a copy broken off halfway is tried again next time)
    files = [f for f in OWN_FILES[1:] + OWN_FILES[:1] if os.path.isfile(os.path.join(src, f))]
    kept = os.path.join(src, "_moved-to-widget-" + datetime.date.today().strftime("%Y%m%d"))
    out = {"from": src, "to": target, "files": files, "kept": kept, "pointer": pointer if pointer and os.path.isfile(pointer) else None}
    if not apply:
        return out
    os.makedirs(target, exist_ok=True)
    for f in files:
        a, b = os.path.join(src, f), os.path.join(target, f)
        tmp = b + ".part"
        shutil.copy2(a, tmp)
        if _sha(tmp) != _sha(a):
            os.remove(tmp)
            raise OSError("복사본이 원본과 다름: %s" % f)
        os.replace(tmp, b)
    os.makedirs(kept, exist_ok=True)
    for f in files:
        os.replace(os.path.join(src, f), os.path.join(kept, f))
    if out["pointer"]:
        os.replace(out["pointer"], out["pointer"] + ".old")
    return out
