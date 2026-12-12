#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""weekly_scrolls - the weekly delivery record, per character (the widget's data model).

<data>/weekly_scrolls.json (see paths.py) is written by the overlay (feed.py), by
widget.py, and by other tools that import this module. Write only through
save(): temp file + os.replace.

The game never tells which character is logged in by name, so a character is
told apart by a fingerprint:
    weight = Vitals.InventoryWeightMax   (changes only on bag expansion)
    job    = EnabledCombatJobDisplayName (changes on a class change)
    combat = CombatScore                 (drifts with gear - only a tie-breaker)
Title is a chosen 칭호 and RealmName is the server - both useless for this.
Life skills and their EXP are account-wide; scrolls, bags, character storage
and 정령의 날개 are per character. A new install starts with no characters; each
one is added the first time it is seen, and the user names it.

Format (version 2):
{
 "version": 2, "week": "YYYY-MM-DD", "note": "...",        # week: the game week's Monday (roll_week_if_due, 06:00 KST)
 "goals": {"<품목>": required count},                 # read off the tracker; overrides catalog.json
 "chars": {
   "<key>": {"name": "...", "fp": {"weight": 1800, "job": "...", "combat": 100000},
             "provisional": false, "candidates": [],   # unconfirmed new fingerprint
             "first_seen": "...", "last_seen": "...",
             "items": {"<품목>": {"bought": n, "used": n, "reported": n, "bag": n|null}}}
 },
 "current": "<key of the character logged in last>",
 "chars_target": n,                                    # characters doing the scrolls each week
 "quests_per_item": 1 | 3 | null,                      # override; null = catalog.json's value
 "main": "<key>",                                      # gathers for all, crafts the shared items
 (per character also "holdings": {재료: bag + character storage}, "holdings_at": "..." -
  the last look at a character's own stock, since only the logged-in one can be read)
 "updated_at": "...", "updated_by": "..."
}
A key is "<weight>|<job>" when the entry is made and never changes; matching is
by fp, so a bag expansion or class change only updates fp.

bought / used come from watching "제작 스크롤: <품목>" in that character's bag:
a rise is a purchase, a fall is a scroll used. A scroll bought and used between
two polls is missed - a "<품목> 만들기" quest on the tracker then stands in for
one bought-and-used scroll.
"""
from __future__ import annotations

import copy
import datetime
import json
import math
import os
import time

import catalog
import ledger  # noqa: F401  - re-exported: tools use ws.ledger.demand / ws.ledger.net (pure, no game calls)
import paths

PATH = paths.data("weekly_scrolls.json")
VERSION = 2


def _now():
    return time.strftime("%Y-%m-%d %H:%M:%S")


def _val(x):
    return x.get("Value") if isinstance(x, dict) else x


# ------------------------------------------------------------------ file

def load():
    try:
        with open(PATH, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, json.JSONDecodeError):
        data = {}
    if data.get("version") != VERSION:
        # nothing before v2 was ever handed out: an unknown or missing file starts empty
        data = {"version": VERSION, "week": time.strftime("%Y-%m-%d"), "chars": {}, "current": None}
    data.setdefault("goals", {})
    data.setdefault("chars", {})
    # how many characters do the scrolls every week; ones not seen yet this week
    # count as nothing done in the overall completion (widget.py chars-target)
    data.setdefault("chars_target", 1)
    # override of catalog.json's quests_per_item (null = use the catalog)
    data.setdefault("quests_per_item", None)
    return data


def main_key(data):
    """The character that gathers for everyone and crafts the shared items.
    Set with widget.py main; otherwise the biggest bag."""
    if data.get("main") in data["chars"]:
        return data["main"]
    if not data["chars"]:
        return None
    return max(data["chars"], key=lambda k: data["chars"][k]["fp"].get("weight") or 0)


def quests_per_item(data, default=None):
    """(count, confirmed): the record's override, else catalog.json's game rule
    (3 scrolls of a kind merge into 1 quest, confirmed 2026-11-27)."""
    q = data.get("quests_per_item") or catalog.load().get("quests_per_item")
    return (q, True) if q else (default or catalog.load().get("scrolls_per_week", 3), False)


def completion(data, items, per_week=3):
    """Weekly completion, the overlay's title number: board quests reported out of
    every character's quests (chars_target x items x quests_per_item). Buying and
    using scrolls are far easier than gathering, crafting and reporting, so they
    are not in it - they are shown as prerequisites (user, 2026-11-27). Characters
    never seen this week count as nothing reported.
    -> {"chars": {key: {done, total, bought, used, reported, report_want}}, "done", "total", "target", "seen"}"""
    q, _ = quests_per_item(data, per_week)
    per_char = q * len(items)
    out = {}
    for key, c in data["chars"].items():
        its = c.get("items", {})
        b = sum(min(have_scrolls(its.get(i, {})), per_week) for i in items)
        u = sum(min(its.get(i, {}).get("used", 0), per_week) for i in items)
        r = sum(min(its.get(i, {}).get("reported", 0), q) for i in items)
        out[key] = {"done": r, "total": per_char, "bought": b, "used": u, "reported": r,
                    "report_want": per_char, "scroll_want": per_week * len(items)}
    target = max(data.get("chars_target") or 1, len(out))
    return {"chars": out, "done": sum(v["done"] for v in out.values()), "total": target * per_char,
            "target": target, "seen": len(out), "quests_per_item": q}


def save(data, by):
    data["version"] = VERSION
    data["updated_at"] = _now()
    data["updated_by"] = by
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, PATH)


# ----------------------------------------------------------- characters

WEIGHT_OK = (100, 100000)        # a real bag; outside this the game is still loading
COMBAT_OK = (1, 10 ** 8)


def _in(value, bounds):
    return isinstance(value, (int, float)) and math.isfinite(value) and bounds[0] <= value <= bounds[1]


def fingerprint(my_info):
    """(weight, job, combat) from a get_my_info body, or None while loading.

    During a character switch Vitals come back as zeros - or, for a moment, as
    placeholders: InventoryWeightMax = 3.4e38 (FLT_MAX) with a CombatScore a few
    thousand off (2026-11-27, which made a phantom character). Anything outside a
    real bag's range counts as loading."""
    if not isinstance(my_info, dict):
        return None
    weight = (my_info.get("Vitals") or {}).get("InventoryWeightMax")
    job = _val(my_info.get("EnabledCombatJobDisplayName"))
    if not job or not _in(weight, WEIGHT_OK):
        return None
    combat = _val(my_info.get("CombatScore"))
    return {"weight": int(round(weight)), "job": job, "combat": combat if _in(combat, COMBAT_OK) else None}


def valid_fp(fp):
    return bool(fp) and bool(fp.get("job")) and _in(fp.get("weight"), WEIGHT_OK)


def _closest(chars, keys, combat):
    if len(keys) == 1 or combat is None:
        return keys[0]
    return min(keys, key=lambda k: abs((chars[k]["fp"].get("combat") or 0) - combat))


def match(data, fp):
    """Key of a known character with this fingerprint, or None. No side effects -
    a caller can hold off creating an entry until a fingerprint has been seen twice."""
    chars = data["chars"]
    exact = [k for k, c in chars.items() if c["fp"].get("weight") == fp["weight"] and c["fp"].get("job") == fp["job"]]
    if exact:
        return _closest(chars, exact, fp["combat"])
    unread = [k for k, c in chars.items() if c["fp"].get("job") is None and c["fp"].get("weight") == fp["weight"]]
    return unread[0] if len(unread) == 1 else None    # migrated entry whose job was never read


def order_candidates(data, fp, keys):
    """Look-alike candidates in the order to offer them (user 2026-12-13 - the overlay shows the first 3):
    1) the same job and a smaller bag (the bag was expanded), 2) the same weight and another job (the job
    changed), 3) the same job, a bag as big or bigger (bags do not shrink); inside each, the one seen most
    recently first. Compared with each candidate's fingerprint as it is now (its key keeps the first one).
    Unknown keys dropped; the record itself is not changed (stored lists keep their order - sorted when read)."""
    chars = data["chars"]
    w, job = fp.get("weight"), fp.get("job")

    def rank(k):
        c = chars[k]["fp"]
        cw, cj = c.get("weight"), c.get("job")
        if cj == job and isinstance(cw, int) and isinstance(w, int) and cw < w:
            return 0
        if cw == w and cj != job:
            return 1
        return 2

    out = [k for k in keys if k in chars]
    out.sort(key=lambda k: chars[k].get("last_seen") or "", reverse=True)
    out.sort(key=rank)                       # (stable: the recent-first order stays inside each rank)
    return out


def identify(data, fp):
    """Key of the character with this fingerprint. An unknown fingerprint gets
    a provisional entry listing look-alike candidates, for the user to confirm
    or merge - a class change or bag expansion must not split a character.
    The overlay calls this for an unknown fingerprint only after reading it twice."""
    if not valid_fp(fp):
        raise ValueError("not a real fingerprint (still loading?): %r" % (fp,))
    chars = data["chars"]
    key = match(data, fp)
    if key is not None and chars[key]["fp"].get("job") is None:
        chars[key]["fp"]["job"] = fp["job"]
    if key is None:
        key = "%d|%s" % (fp["weight"], fp["job"])
        n = 2
        while key in chars:
            key = "%d|%s|%d" % (fp["weight"], fp["job"], n)
            n += 1
        looks = order_candidates(data, fp, [k for k, c in chars.items()
                                            if c["fp"].get("weight") == fp["weight"] or c["fp"].get("job") == fp["job"]])
        chars[key] = {"name": "%s (가방 %s)" % (fp["job"], format(fp["weight"], ",")), "named": False,
                      "fp": dict(fp), "provisional": bool(looks), "candidates": looks,
                      "first_seen": _now(), "last_seen": None, "items": {}}
    c = chars[key]
    if fp["combat"] is not None:
        c["fp"]["combat"] = fp["combat"]
    c["last_seen"] = _now()
    data["current"] = key
    return key


def item(data, key, name):
    rec = data["chars"][key]["items"].setdefault(name, {})
    for field in ("bought", "used", "reported"):
        rec.setdefault(field, 0)
    rec.setdefault("bag", None)
    return rec


def observe(data, key, bag=None, quest_items=()):
    """Update bought/used from the character's scroll counts {품목: n} (None =
    no bag read this time), and from delivery quests seen on its tracker.
    Returns True if anything changed."""
    changed = False
    for name in (set(bag) | set(data["chars"][key]["items"])) if bag is not None else ():
        rec = item(data, key, name)
        now = bag.get(name, 0)
        prev = rec["bag"]
        if prev is None:
            rec["bought"] = max(rec["bought"], rec["used"] + now)
        elif now > prev:
            rec["bought"] += now - prev
        elif now < prev:
            rec["used"] += prev - now
        if prev != now:
            rec["bag"] = now
            changed = True
    for name in quest_items:            # a quest means at least one scroll was bought and used
        rec = item(data, key, name)
        # Only where the bag was never watched: when it is, the drop shows up at the
        # next bag read, and the quest often appears first - counting both made one
        # scroll into two (전문 캠프파이어 키트 4/4 on 2026-11-27).
        if rec["bag"] is None and rec["used"] < 1:
            rec["used"] = 1
            rec["bought"] = max(rec["bought"], 1 + (rec["bag"] or 0))
            changed = True
    return changed


def record_report(data, key, name, delta=1):
    rec = item(data, key, name)
    rec["reported"] = max(0, rec["reported"] + delta)
    return rec["reported"]


def rename(data, key, name):
    if key in data["chars"] and name.strip():
        data["chars"][key]["name"] = name.strip()[:24]
        data["chars"][key]["named"] = True


def confirm(data, key):
    if key in data["chars"]:
        data["chars"][key]["provisional"] = False
        data["chars"][key]["candidates"] = []


def merge(data, src, dst):
    """The provisional entry src is really dst (class change / bag expansion):
    its counts are added to dst. dst takes src's fingerprint - that is the point
    when the bag grew or the class changed - but only a real one; a placeholder
    read during loading must never overwrite a good fingerprint (2026-11-27)."""
    chars = data["chars"]
    if src not in chars or dst not in chars or src == dst:
        return
    for name, r in chars[src]["items"].items():
        d = item(data, dst, name)
        for field in ("bought", "used", "reported", "carried"):
            d[field] = (d.get(field) or 0) + (r.get(field) or 0)
        if r.get("bag") is not None:
            d["bag"] = r.get("bag")
    if valid_fp(chars[src]["fp"]):
        fp = dict(chars[src]["fp"])
        if fp.get("combat") is None:
            fp["combat"] = chars[dst]["fp"].get("combat")
        chars[dst]["fp"] = fp
    chars[dst]["last_seen"] = chars[src]["last_seen"] or chars[dst].get("last_seen")
    delete(data, src)
    if data.get("current") is None:
        data["current"] = dst


def delete(data, key):
    """Drop a character entry that should not exist (a phantom from a bad read)."""
    chars = data["chars"]
    if key not in chars:
        return
    del chars[key]
    for c in chars.values():
        c["candidates"] = [k for k in c.get("candidates", []) if k != key]
        if not c["candidates"]:
            c["provisional"] = False
    if data.get("current") == key:
        data["current"] = None
    if data.get("main") == key:
        data.pop("main")


# ------------------------------------------------------------- the game's week
# The game's weekly reset is Monday 06:00, Korean time - the game server's, UTC+9 (user 2026-11-29). Counted from the
# epoch at that fixed offset, so the PC's own time zone never moves it.
KST = datetime.timezone(datetime.timedelta(hours=9), "KST")
RESET_WEEKDAY = 0           # Monday
RESET_HOUR = 6


def week_start(now=None):
    """The date (YYYY-MM-DD, KST) of the Monday whose 06:00 is the last weekly reset at `now` (epoch seconds)."""
    t = datetime.datetime.fromtimestamp(time.time() if now is None else now, KST)
    start = (t - datetime.timedelta(days=(t.weekday() - RESET_WEEKDAY) % 7)).replace(hour=RESET_HOUR, minute=0, second=0, microsecond=0)
    if t < start:
        start -= datetime.timedelta(days=7)
    return start.strftime("%Y-%m-%d")


def roll_week_if_due(data, now=None):
    """The record's week, moved on to the game's when its reset has passed (new_week: counts to 0, the bag's scroll
    count kept as the baseline). The same Monday or a later week: nothing. Weeks missed while nothing ran: once, to
    the last. Reports made before 06:00 stay in the old week. The overlay and the workspace's tools use this one rule.
    -> the new week (YYYY-MM-DD), or None when nothing moved."""
    due = week_start(now)
    if str(data.get("week") or "") >= due:
        return None
    new_week(data, due)
    return due


# --------------------------------------------------- the hand-fix log (widget.py's)
# <data>/widget_edits.jsonl: [path, old, new] leaf changes ("__missing__" = not there) - widget.py undo reads them.
EDITS_PATH = paths.data("widget_edits.jsonl")
MISSING = "__missing__"


def _diff(old, new, path=()):
    if isinstance(old, dict) and isinstance(new, dict):
        out = []
        for k in sorted(set(old) | set(new), key=str):
            if not path and k in ("updated_at", "updated_by"):
                continue
            out += _diff(old.get(k, MISSING), new.get(k, MISSING), path + (k,))
        return out
    return [] if old == new else [[list(path), old, new]]


def log_edit(before, after, by, cmd, **extra):
    """An entry in widget_edits.jsonl for a change the program made by itself (as widget.py logs a hand fix), so it
    can be seen and undone. -> its id (None when nothing changed)."""
    changes = _diff(before, after)
    if not changes:
        return None
    eid = int(time.time() * 1000)
    with open(EDITS_PATH, "a", encoding="utf-8") as fh:
        fh.write(json.dumps({"id": eid, "t": _now(), "by": by, "cmd": cmd, **extra, "changes": changes}, ensure_ascii=False) + "\n")
    return eid


def snapshot(data):
    return copy.deepcopy(data)


def new_week(data, week):
    """Counts go to zero; the bag count stays as the baseline, so scrolls
    left over from last week are not counted as this week's purchases.
    Those scrolls carry over (the game keeps them - user 2026-11-29): carried = the bag count at the turn,
    usable this week with what is bought (have_scrolls)."""
    data["week"] = week
    for c in data["chars"].values():
        for rec in c["items"].values():
            rec["bought"] = rec["used"] = rec["reported"] = 0
            rec["carried"] = max(int(rec.get("bag") or 0), 0)


def have_scrolls(rec):
    """Scrolls of an item this character has had this week: bought + carried over from last week (a quest needs
    one used - the scrolls of an item merge into its one quest)."""
    return (rec.get("bought") or 0) + (rec.get("carried") or 0)


def unreported_used(data, q=None):
    """[(key, item)] whose quest was started (a scroll used) but not reported this week - the game drops them at
    the weekly reset (user 2026-11-29)."""
    if q is None:
        q, _ = quests_per_item(data)
    out = []
    for key, c in data.get("chars", {}).items():
        for item, rec in (c.get("items") or {}).items():
            if (rec.get("used") or 0) > 0 and (rec.get("reported") or 0) < q:
                out.append((key, item))
    return out


def reset_soon(now=None, hours=6):
    """Within `hours` before the next weekly reset (Monday 06:00 KST)?"""
    t = time.time() if now is None else now
    return week_start(t + hours * 3600) != week_start(t)


# ------------------------------------------------------- crafted this week
# <data>/scrolls_crafted.json - how many of each item a character crafted this week, by whoever
# crafted it: the overlay's 게임 내 지시 (orders.py) and the workspace's scrolls --craft write the
# same file, so one never makes again what the other made. Equipment never shows in get_items:
# this is the only count of crafted gear off the tracker. A file in its own right (not in the
# record), so the overlays that do not know it (1.11.1 and before) leave it alone.
#   {"week": "<the record's week>", "chars": {"<key>": {"<품목>": n}}, "updated_at", "updated_by"}
# Another week than the record's = nothing crafted yet. n counts products (crafts x per craft,
# a floor: great-success extras are not seen).

CRAFTED_PATH = paths.data("scrolls_crafted.json")


def crafted_load(week):
    try:
        with open(CRAFTED_PATH, encoding="utf-8") as fh:
            tally = json.load(fh)
    except (OSError, ValueError):
        tally = {}
    if not isinstance(tally, dict) or tally.get("week") != week or not isinstance(tally.get("chars"), dict):
        tally = {"week": week, "chars": {}}
    return tally


def crafted(tally, key, item):
    return int((tally.get("chars", {}).get(key) or {}).get(item, 0) or 0)


def crafted_add(week, key, item, n, by):
    """Add n products of item for key this week (read, add, write right away: two writers). -> the new total."""
    tally = crafted_load(week)
    mine = tally["chars"].setdefault(key, {})
    mine[item] = max(int(mine.get(item, 0) or 0) + int(n), 0)
    tally["updated_at"] = _now()
    tally["updated_by"] = by
    tmp = CRAFTED_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(tally, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, CRAFTED_PATH)
    return mine[item]
