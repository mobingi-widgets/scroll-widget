# -*- coding: utf-8 -*-
"""autocheck.py - 보고 자동 체크 (user 2026-11-29): a board report the game does not tell, read off what it leaves.

Reporting at the board takes the quest's items and gives the item's life skill a lump of EXP (measured
2026-11-26/29: about 940~1,410 a report - it varies; catalog.json "report_exp" {item: [low, high]}).
Crafting gives EXP too - 6 S-grade crafts about 850~1,460 - but it uses materials; reporting does not.
So between two looks at the logged-in character (feed.py: every 10 s while something is ready, else with
its usual reads - free reads only):

- a consumable (shows in get_items - 마법 유탄 부품, 전문 캠프파이어 키트; account storage holds every
  character's): it was at least the quest's count, it fell by that count (count <= fall < 2 x count),
  and its skill's EXP rose by at least 80% of the item's lowest report -> reported +1
- equipment (never shows in get_items): "ready" = the quest's count is there - the tracker's count, or this
  week's crafts (weekly_scrolls.crafted_load) less what was reported; its skill's EXP rose so, and no
  material of that skill's ready items fell in the same look -> reported +1
- only when one item of the skill fits; two that fit -> the overlay asks which (the rewards are too close
  and too unsteady to tell them apart)
- a rise far above one report (more than 1.25 x the highest - two at once) is not judged
- never across a gap: another character, a new day, the AI connector closed (exit 5) or reopened, the
  overlay paused, more than 3 minutes between looks - the baseline starts again from the next look (a
  report in between is the user's to check by hand)

Every automatic check is written like a hand fix: the record's count (✎ by "자동 체크") and an entry in
<data>/widget_edits.jsonl - widget.py undo, or the overlay's 되돌리기, takes it back.
"""
from __future__ import annotations

import copy
import itertools
import json
import time

import catalog
import orders
import paths
import weekly_scrolls as ws

BY = "자동 체크"
MAX_GAP = 180              # s between two looks that may still be compared
LOW = 0.8                  # a rise of at least this x the item's lowest report
HIGH = 1.25                # ...and at most this x its highest (more = two reports at once: not judged)
EDITS = paths.data("widget_edits.jsonl")
MISSING = "__missing__"    # widget.py's mark for "not there" in an edit's changes


def skill_rise(old, new):
    """EXP gained between two LivingSkills readings {Level, Exp, MaxExp}, or None when it cannot be told
    (more than one level, a level down, a missing field)."""
    try:
        lo, eo, mo = int(old["Level"]), float(old["Exp"]), float(old["MaxExp"])
        ln, en = int(new["Level"]), float(new["Exp"])
    except (KeyError, TypeError, ValueError):
        return None
    if ln == lo:
        return en - eo
    if ln == lo + 1:
        return (mo - eo) + en
    return None


def ready_items(record, key, quests, stock, tally, per_week):
    """{item: "consumable" | "gear"} this character could report now (it still has the quest, its count is there)."""
    out = {}
    if not key or key not in record.get("chars", {}):
        return out
    for item in catalog.items():
        if not catalog.report_exp(item) or not orders.quests_left(record, key, item, per_week):
            continue
        goal = orders.goal_of(record, item, quests)
        if orders.is_shared(item) or (stock.get(item) and item not in (quests or {})):
            if stock.get(item, 0) >= goal:
                out[item] = "consumable"
            continue
        if item in (quests or {}):
            have = quests[item].get("count", 0) or 0
        else:
            reported = ((record["chars"][key].get("items") or {}).get(item) or {}).get("reported", 0)
            have = max(ws.crafted(tally, key, item) - reported * goal, 0)
        if have >= goal:
            out[item] = "gear"
    return out


class AutoCheck:
    """The baseline between looks and the judging. look() -> events for the overlay:
    {"type": "auto-report", "item", "skill", "rise"} (the feed records it) | {"type": "auto-ask", "skill", "items"}."""

    def __init__(self):
        self.base = None           # {"key", "day", "t", "skills": {name: LivingSkills row}}
        self.since = None          # when this chain of looks began (a stock read before it is from before the gap)
        self.last_reset = None

    def reset(self, why=""):
        self.base = None
        self.since = None
        self.last_reset = why

    def started(self):
        """A chain of looks began (or began again) at the last look: the feed reads the stock now."""
        return self.base is not None and self.since == self.base["t"]

    def look(self, t, day, key, skills, record, quests, tally, recipes, per_week, stock_before, stock_at, read_stock):
        """One look: skills = {name: LivingSkills row} now; stock_before = the last stock read (bag + storages, the
        same character), made at stock_at; read_stock() reads it now (only when a rise is worth judging).
        -> (events, the stock read now or None)
        The stock judged against is the one known at the look before - the same moment as the EXP baseline - not the
        feed's latest: the feed reads the stock again as soon as a report lightens the bag (5 s weight watch), so its
        latest is already after the report, and a consumable's fall would read 0 (2026-11-29: 유탄 부품 missed while two
        pieces of gear handed in with it were caught)."""
        base, self.base = self.base, {"key": key, "day": day, "t": t, "skills": copy.deepcopy(skills),
                                      "stock": copy.deepcopy(stock_before), "stock_at": stock_at}
        if not key or base is None or base["key"] != key or base["day"] != day or t - base["t"] > MAX_GAP:
            self.since = t
            return [], None
        if base.get("stock") is not None and base.get("stock_at") is not None and self.since is not None \
                and base["stock_at"] >= self.since:
            stock_before, stock_at = base["stock"], base["stock_at"]
        if stock_at is None or self.since is None or stock_at < self.since:
            return [], None        # the stock to compare with is from before this chain: not judged
        ready = ready_items(record, key, quests, stock_before, tally, per_week)
        if not ready:
            return [], None
        events, now = [], None
        for name, row in skills.items():
            rise = skill_rise(base["skills"].get(name) or {}, row)
            if not rise or rise <= 0:
                continue
            # what could have been reported at once on this skill (user 2026-11-29: 키트 + 유탄 부품 handed in together,
            # both 핸디크래프트 - the rise is the two rewards added): every ready item of the skill
            cands = [i for i in ready if catalog.skill(i) == name]
            if not cands:
                continue
            ranges = {i: catalog.report_exp(i) for i in cands}
            if rise < LOW * min(lo for lo, _ in ranges.values()) or rise > HIGH * sum(hi for _, hi in ranges.values()):
                continue                    # below the smallest reward, or above all of them together: not judged
            if now is None:
                now = read_stock()
            gear_mats = set()
            for item in cands:
                if ready[item] == "gear":
                    gear_mats |= {n for n, q in ((recipes.get(item) or {}).get("ingredients") or []) if q}
            gear_ok = all(now.get(m, 0) >= stock_before.get(m, 0) for m in gear_mats)   # EXP without materials going: not a craft
            proved, possible, maybe = [], [], []
            for item in cands:
                goal = orders.goal_of(record, item, quests)
                if ready[item] == "consumable":
                    fall = stock_before.get(item, 0) - now.get(item, 0)
                    if stock_before.get(item, 0) >= goal and goal <= fall < 2 * goal:
                        proved.append(item)             # its count went: handed in
                    elif fall >= 0:
                        maybe.append(item)              # not seen to go (nor to grow - not crafted): only with others, asked
                elif gear_ok:
                    possible.append(item)
            # the sets the rise fits: every consumable seen to go is in it, the rewards add up to the rise; a set of
            # maybes alone is no evidence at all (nothing)
            pool = proved + possible + maybe
            fits = []
            for k in range(1, len(pool) + 1):
                for sub in itertools.combinations(pool, k):
                    if not set(proved) <= set(sub) or all(i in maybe for i in sub):
                        continue
                    lo = sum(ranges[i][0] for i in sub)
                    hi = sum(ranges[i][1] for i in sub)
                    if LOW * lo <= rise <= HIGH * hi:
                        fits.append(list(sub))
            if len(fits) == 1 and not any(i in maybe for i in fits[0]):
                for item in fits[0]:             # one way it adds up: each is its own report (each its own 되돌리기)
                    events.append({"type": "auto-report", "item": item, "kind": ready[item], "skill": name, "rise": round(rise),
                                   "with": [x for x in fits[0] if x != item]})
            elif fits:                           # more than one way, or a maybe in it: asked
                items = [i for i in pool if any(i in f for f in fits)]
                events.append({"type": "auto-ask", "skill": name, "items": items, "sets": fits, "rise": round(rise)})
        if now is not None:                                  # the next look's baseline: this read (after what was judged)
            self.base["stock"], self.base["stock_at"] = copy.deepcopy(now), t
        return events, now


# ------------------------------------------------------------------------ the record

def _diff(old, new, path=()):
    """Leaf changes [[path, old, new]] - widget.py's format, so its undo reads them."""
    if isinstance(old, dict) and isinstance(new, dict):
        out = []
        for k in sorted(set(old) | set(new), key=str):
            out += _diff(old.get(k, MISSING), new.get(k, MISSING), path + (k,))
        return out
    return [] if old == new else [[list(path), old, new]]


def _put(data, path, value):
    node = data
    for k in path[:-1]:
        node = node.setdefault(k, {})
    if value == MISSING:
        node.pop(path[-1], None)
    else:
        node[path[-1]] = value


def _append(entry):
    with open(EDITS, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")


def record_report(record, key, item, rise):
    """+1 report on the record (in place - the feed saves it), marked ✎ by 자동 체크, and its edit entry. -> the entry id."""
    before = copy.deepcopy(record["chars"][key])
    old = ws.item(record, key, item)["reported"]
    new = ws.record_report(record, key, item, 1)
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    ws.item(record, key, item).setdefault("edited", {})["reported"] = {"by": BY, "t": stamp, "old": old, "new": new}
    changes = [[["chars", key] + p, o, n] for p, o, n in _diff(before, record["chars"][key])]
    eid = int(time.time() * 1000)
    _append({"id": eid, "t": stamp, "by": BY, "cmd": "auto-report", "item": item, "rise": rise, "changes": changes})
    return eid


def undo(record, eid, by="위젯 (되돌리기)"):
    """Take an automatic check back (the overlay's 되돌리기), as widget.py undo would. -> True if it was there to undo."""
    try:
        with open(EDITS, encoding="utf-8") as fh:
            edits = [json.loads(x) for x in fh if x.strip()]
    except (OSError, ValueError):
        return False
    undone = {i for e in edits if e.get("cmd") == "undo" for i in e.get("undoes", [])}
    entry = next((e for e in edits if e.get("id") == eid and e.get("cmd") == "auto-report"), None)
    if entry is None or eid in undone:
        return False
    before = copy.deepcopy(record)
    for path, old, _new in reversed(entry.get("changes", [])):
        _put(record, path, old)
    _append({"id": int(time.time() * 1000), "t": time.strftime("%Y-%m-%d %H:%M:%S"), "by": by, "cmd": "undo",
             "undoes": [eid], "changes": _diff(before, record)})
    return True
