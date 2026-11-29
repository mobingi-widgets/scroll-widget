# -*- coding: utf-8 -*-
"""orders.py - 게임 내 지시: craft one delivery item up to its quest count (user 2026-11-29, opt-in).

Only with ☰ 게임 내 지시 on (its consent card, game.ORDER_EDITION) and only after the order's
own confirmation card. This part is what the cards show, read for free: what a row offers
(row_offer - no game calls) and the confirmation card's numbers (plan). Carrying an order out
comes next.

What the numbers rest on (measured in the game 2026-11-20..29):
- craftCount is the number of crafts; products = crafts x ProducedPerCraft - a floor (a great
  success adds more).
- get_items cannot see equipment: a character's gear this week is what was crafted
  (weekly_scrolls.crafted_load, shared with scrolls --craft) less what was reported - unless the
  quest shows on the tracker, whose count wins.
- A shared product (catalog "shared") is wanted for every character's remaining quests: the main
  crafts those for all (ledger.demand counts them the same way).

Reads go through `read` (game.call - free reads), passed in so a test can stand in for the game.
"""
from __future__ import annotations

import math

import catalog
import game
import weekly_scrolls as ws
from game import WING, rows

COST = 5                      # 정령의 날개 per execute_crafting call (the game's price)

# ------------------------------------------------------------------ what is left to make

def is_shared(item):
    """Account-storable products (catalog "shared"): the main crafts them for everyone."""
    return item in catalog.shared()


def quests_left(record, key, item, per_week):
    """Board quests this character still has to report for item (as feed.build counts them)."""
    q, _ = ws.quests_per_item(record, per_week)
    rec = ((record.get("chars", {}).get(key) or {}).get("items") or {}).get(item) or {}
    planned = q if q < per_week else max(rec.get("bought", 0), q)
    return max(planned - rec.get("reported", 0), 0)


def goal_of(record, item, quests):
    return ((quests or {}).get(item) or {}).get("goal") or record.get("goals", {}).get(item) or catalog.goal(item)


def need(record, key, item, recipe, quests, stock, tally, per_week):
    """How many of item to make now, and how many crafts the stock allows.

    have = the tracker's count of the quest when it shows; a consumable's stock (it shows in
    get_items - bag + storages); equipment: this week's crafts (scrolls_crafted.json) less what was
    reported. A shared product is wanted for every character's remaining quests (the main crafts
    those for all; ledger.demand counts them the same way). -> {left, goal, have, have_from, want,
    per, crafts, possible, short (the first material that bounds it), shared, chars}"""
    goal = goal_of(record, item, quests)
    shared = is_shared(item)
    chars = record.get("chars", {})
    if shared:
        q, _ = ws.quests_per_item(record, per_week)
        unseen = max((record.get("chars_target") or 1) - len(chars), 0)
        left = sum(quests_left(record, k, item, per_week) for k in chars) + unseen * q
    else:
        left = quests_left(record, key, item, per_week)
    reported = (((chars.get(key) or {}).get("items") or {}).get(item) or {}).get("reported", 0)
    if not shared and item in (quests or {}):
        have, src = quests[item].get("count", 0) or 0, "tracker"
    elif shared or stock.get(item):
        have, src = stock.get(item, 0), "stock"
    else:
        have, src = max(ws.crafted(tally, key, item) - reported * goal, 0), "crafted"
    want = max(left * goal - have, 0) if left else 0
    per = max((recipe or {}).get("per") or 1, 1)
    crafts = math.ceil(want / per)
    possible, short = 0, None
    ings = [(n, q) for n, q in ((recipe or {}).get("ingredients") or []) if q]
    if ings:
        possible = min(stock.get(n, 0) // q for n, q in ings)
        n, q = min(ings, key=lambda nq: stock.get(nq[0], 0) // nq[1])
        short = {"name": n, "have": stock.get(n, 0), "per_craft": q}
    return {"left": left, "goal": goal, "have": have, "have_from": src, "want": want, "per": per,
            "crafts": crafts, "possible": possible, "short": short, "shared": shared,
            "chars": (len(chars) + max((record.get("chars_target") or 1) - len(chars), 0)) if shared else 1}


def row_offer(record, key, item, recipe, quests, stock, tally, per_week):
    """What the overlay's right-click offers on an item row (no game calls): {want, crafts, possible,
    per, why} - why = the reason it is greyed (None: it can be ordered)."""
    n = need(record, key, item, recipe, quests, stock, tally, per_week)
    out = {"want": n["want"], "crafts": min(n["crafts"], n["possible"]), "need_crafts": n["crafts"],
           "possible": n["possible"], "per": n["per"], "goal": n["goal"], "have": n["have"],
           "have_from": n["have_from"], "shared": n["shared"], "why": None}
    c = (record.get("chars", {}).get(key) or {}) if key else {}
    if not key or not c:
        out["why"] = "접속 캐릭터를 확인하는 중"
    elif c.get("provisional"):
        out["why"] = "새 캐릭터인지 먼저 확인해 주세요 (캐릭 탭)"
    elif not n["left"]:
        out["why"] = "이번 주 보고 끝"
    elif not recipe or recipe.get("kind") == "alter":
        out["why"] = "제작 레시피가 안 보임"
    elif not n["want"]:
        out["why"] = "이미 충분 — 보유 %d · 필요 %d" % (n["have"], n["left"] * n["goal"])
    elif not n["possible"]:
        s = n["short"] or {}
        out["why"] = "재료가 1회분도 안 됨 — %s %d/%d" % (s.get("name", "?"), s.get("have", 0), s.get("per_craft", 0))
    return out


# ------------------------------------------------------------------------- reads

def held(read, names=None):
    """{name: count} over every location (bag + character storage + account storage) - one get_items."""
    out = {}
    for r in rows(read("get_items")):
        n = r.get("DisplayName", "")
        if names is None or n in names:
            out[n] = out.get(n, 0) + (r.get("Count", 0) or 0)
    return out


def bag(read):
    inv = read("get_inventory") or {}
    return inv.get("CurrentInventoryWeight") or 0, inv.get("MaxInventoryWeight") or 0


def wings(read):
    for e in rows(read("get_currencies")):
        if e.get("DisplayName") == WING:
            return e.get("Amount", 0)
    return None


def crafting_entry(read, item):
    """The exact crafting recipe (the body filter also matches ingredient names) or None."""
    return next((e for e in rows(read("get_craftable_items", item)) if e.get("DisplayName") == item), None)


# -------------------------------------------------------------------------- plan

def plan(item, key, record, recipes, read_quests, per_week, read=None):
    """The confirmation card's numbers, read fresh (free reads only - nothing is sent that acts).
    -> {ok, why?, item, key, char, crafts, need_crafts, per, goal, have, have_from, want, made_min,
        ingredients [(name, per craft)], uses [{name, per_craft, use, held}], wings, wings_est,
        bag {cur, max, pct}, warn [lines], shared, chars, visible}"""
    read = read or game.call
    out = {"ok": False, "item": item, "key": key}
    info = read("get_my_info")
    fp = ws.fingerprint(info)
    if not fp or ws.match(record, fp) != key:
        out["why"] = "접속 캐릭터가 바뀌었습니다 — 다시 우클릭해 주세요"
        return out
    out["char"] = (record["chars"].get(key) or {}).get("name") or key
    entry = crafting_entry(read, item)
    if entry is None:
        out["why"] = "제작 레시피가 안 보입니다 (레벨·해금 확인)"
        return out
    ings = [(r.get("DisplayName"), r.get("Required") or 0) for r in game.ingredients(entry) if r.get("DisplayName")]
    recipe = {"per": entry.get("ProducedPerCraft") or 1, "ingredients": ings}
    quests = read_quests()
    stock = held(read)
    tally = ws.crafted_load(record.get("week"))
    n = need(record, key, item, recipe, quests, stock, tally, per_week)
    crafts = min(n["crafts"], n["possible"])
    cur, cap = bag(read)
    balance = wings(read)
    out.update({
        "crafts": crafts, "need_crafts": n["crafts"], "per": n["per"], "goal": n["goal"], "have": n["have"],
        "have_from": n["have_from"], "want": n["want"], "left": n["left"], "made_min": crafts * n["per"],
        "ingredients": ings, "shared": n["shared"], "chars": n["chars"],
        "visible": n["shared"] or bool(stock.get(item)),
        "uses": [{"name": nm, "per_craft": q, "use": q * crafts, "held": stock.get(nm, 0)} for nm, q in ings if q],
        "wings": balance, "wings_est": COST if crafts else 0,
        "bag": {"cur": round(cur), "max": round(cap), "pct": round(100.0 * cur / cap, 1) if cap else None},
    })
    if not n["left"]:
        out["why"] = "이번 주 보고가 끝난 품목입니다"
    elif not n["want"]:
        out["why"] = "이미 충분합니다 — 보유 %d · 필요 %d" % (n["have"], n["left"] * n["goal"])
    elif not crafts:
        s = n["short"] or {}
        out["why"] = "재료가 1회분도 안 됩니다 — %s %d/%d" % (s.get("name", "?"), s.get("have", 0), s.get("per_craft", 0))
    elif cap and cur >= cap:
        out["why"] = "가방이 가득 찼습니다 — 정리한 뒤 다시"
    elif balance is not None and balance < COST:
        out["why"] = "정령의 날개가 모자랍니다"
    else:
        out["ok"] = True
    out["warn"] = shared_warnings(record, key, item, ings, crafts, recipes, quests, stock, tally, per_week)
    return out


def shared_warnings(record, key, item, ings, crafts, recipes, quests, stock, tally, per_week):
    """A line per material this order takes that the character's other unfinished items need too,
    where what is left after it does not cover them: "강철괴 — 이 제작 뒤 20 · 다른 품목에 30 (론 엣지소드S 외 1)"."""
    lines = []
    for name, q in ings:
        use = q * crafts
        if not use:
            continue
        others, total = [], 0
        for other, rc in (recipes or {}).items():
            if other == item or not rc:
                continue
            req = dict(rc.get("ingredients") or []).get(name)
            if not req:
                continue
            o = need(record, key, other, rc, quests, stock, tally, per_week)
            if o["crafts"]:
                others.append(other)
                total += req * o["crafts"]
        after = stock.get(name, 0) - use
        if others and after < total:
            lines.append("%s — 이 제작 뒤 %s · 다른 품목에 %s (%s)" % (
                name, format(after, ","), format(total, ","),
                others[0] + (" 외 %d" % (len(others) - 1) if len(others) > 1 else "")))
    return lines
