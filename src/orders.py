# -*- coding: utf-8 -*-
"""orders.py - 정령의 날개 소모 기능: craft one delivery item up to its quest count (user 2026-11-29).

Only with crafting's consent (asked the first time it is used, game.ORDER_EDITION) and only after
the order's own confirmation card. One order at a time: feed.py runs it on a thread of its own and passes
its events on to the overlay. Only crafting: game.order() refuses everything else.

What the game does (measured 2026-11-20..29), and what this does about it:
- craftCount is the number of crafts; products = crafts x ProducedPerCraft - a floor (a great
  success adds more).
- A facility takes so many crafts per call. More is refused as invalid_count with maxCount,
  before anything starts and free: the order goes on in calls of that size.
- not_enough_ingredient is refused before starting, free.
- get_items cannot see equipment: what was made is counted from the materials used,
  (before - after) // Required - so a gear count is "n 이상" (great-success extras are not seen).
- A craft that tips the bag over finishes and then answers overweight, billed: counted by the
  materials like any other. A bag already full is looked at (get_inventory) before every call,
  and that call is not made.
- blocked is not a cancel - the game may go on crafting. Counted by the materials; the rest is
  asked for again after a wait (a retry refused at once is free). kind=continuous_run_limit is
  the game's hourly "AI 연속 실행" check: it waits for the user's own click, never worked around -
  the overlay asks for it, and the call is tried every 10 s. kind=loading (leaving a house): soon.
  A blocked call that was billed and moved no material is not retried.
- result stopped_by_user: the user ended it in the game. canceled: another command replaced it.
- Wings are measured before and after: calls x 5 is not always the bill.
- The connector closed (exit 5: off in the game's settings - it turns itself off after a week unused -
  or no game): the order stops
  quietly, with what the materials said last.

Reads go through `read` (game.call - free reads) and the order through `act` (game.order), both
passed in so a test can stand in for the game.
"""
from __future__ import annotations

import math
import threading
import time

import catalog
import game
import weekly_scrolls as ws
from game import MMError, WING, rows

COST = 5                      # 정령의 날개 per execute_crafting call (the game's price)
POPUP_RETRY = 10              # s between tries while the game's AI-run check is up
LOADING_RETRY = 3             # s while leaving a house
BLOCKED_RETRY = 10            # s while something else blocks
BLOCKED_GIVE_UP = 3600        # blocked this long without a craft: stop
MAX_TRIES = 2000              # calls of any kind (refusals included) - a guard, not a plan
POPUP = "continuous_run_limit"
LOADING = "loading"

STOP_TEXT = {
    None: "", "stopped": "멈춤을 누름", "stopped_by_user": "게임에서 멈춤", "canceled": "다른 명령이 대신함",
    "bag_full": "가방이 가득 참", "overweight": "가방 무게 초과", "not_enough_ingredient": "재료 부족",
    "not_enough_currency": "정령의 날개 부족", "cost_payment_failed": "날개 결제 실패", "connector": "게임 설정에서 AI 커넥터를 켜 주세요",
    "error": "게임과의 연결이 끊겼습니다",
    "blocked_billed": "막힌 호출에 날개가 나가 더 시도하지 않음", "blocked_long": "한 시간째 막힘",
    "char": "캐릭터가 바뀜", "tries": "시도 횟수 상한", "not_in_field": "필드가 아님", "facility_not_found": "제작 시설을 못 찾음",
    "no_progress": "제작이 진행되지 않음",
    # altering (가공) and a material row's craft
    "queue_full": "가공 대기열이 가득 참", "requires_user_interaction": "게임에서 직접 시작해야 하는 가공",
    "insufficient_facility_level": "시설 레벨 부족", "insufficient_transfer_cost": "수수료 재화(분해된 장비 부품) 부족",
    "ingredient_locked": "재료가 잠김", "not_available": "지금 할 수 없는 가공", "not_found": "레시피를 못 찾음",
}
# A facility's queue holds 2-8 works by its level (the game's sheets, 2026-12-17), so whether it is full is the game's
# word - Reason "queue_full" in get_alterable_items - never a count. This is only the most 최대 가공 asks for at once:
# the order looks before each work and ends where the queue fills up.
QUEUE_TOP = 8
REASON_TEXT = {               # get_alterable_items / get_craftable_items Reason -> what the menu says
    "insufficient_facility_level": "시설 레벨 부족", "not_enough_ingredient": "재료 부족", "ingredient_locked": "재료가 잠김",
    "insufficient_transfer_cost": "수수료 재화(분해된 장비 부품) 부족 — 가방에 조금 두세요",
}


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


def calls_for(crafts, limit=None):
    """(calls, known): how many calls a number of crafts takes at its facility, from what is known of the
    facility's ceiling - limit = {"max": n} (refused above n: invalid_count) and/or {"ok": n} (took n in one
    call), or None. Not known: one call, and maybe more (the menu says −5~)."""
    if crafts <= 1:
        return (1 if crafts else 0), True
    limit = limit or {}
    if limit.get("max"):
        return math.ceil(crafts / limit["max"]), True
    if limit.get("ok") and crafts <= limit["ok"]:
        return 1, True
    return 1, False


def row_offer(record, key, item, recipe, quests, stock, tally, per_week, limit=None):
    """What the overlay's right-click offers on an item row (no game calls): {want, crafts, possible,
    per, calls, calls_known, why} - why = the reason it is greyed (None: it can be ordered)."""
    n = need(record, key, item, recipe, quests, stock, tally, per_week)
    crafts = min(n["crafts"], n["possible"])
    calls, known = calls_for(crafts, limit)
    out = {"want": n["want"], "crafts": crafts, "need_crafts": n["crafts"],
           "possible": n["possible"], "per": n["per"], "goal": n["goal"], "have": n["have"],
           "have_from": n["have_from"], "shared": n["shared"], "calls": calls, "calls_known": known, "why": None}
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


def fresh(read):
    """read, but never an answer the host's broker kept (game.py): the character check and the wings around an order.
    game.call only - a test's stand-in stays as it is."""
    return (lambda command, body=None: game.call(command, body, fresh=True)) if read is game.call else read


def wings(read):
    for e in rows(read("get_currencies")):
        if e.get("DisplayName") == WING:
            return e.get("Amount", 0)
    return None


def crafting_entry(read, item):
    """The exact crafting recipe (the body filter also matches ingredient names) or None."""
    return next((e for e in rows(read("get_craftable_items", item)) if e.get("DisplayName") == item), None)


def runs_by_materials(start, now, ings):
    """Crafts the materials used account for: the largest (before - after) // per craft - every
    material says the same unless something else took some, and a count too high only stops early."""
    best = 0
    for n, q in ings:
        if q:
            best = max(best, (start.get(n, 0) - now.get(n, 0)) // q)
    return max(best, 0)


# -------------------------------------------------------------------------- plan

def plan(item, key, record, recipes, read_quests, per_week, read=None, limit=None):
    """The confirmation card's numbers, read fresh (free reads only - nothing is sent that acts).
    limit: what is known of the facility's ceiling for this item (calls_for).
    -> {ok, why?, item, key, char, crafts, need_crafts, per, goal, have, have_from, want, made_min,
        ingredients [(name, per craft)], uses [{name, per_craft, use, held}], wings, wings_est, calls,
        calls_known, limit, bag {cur, max, pct}, warn [lines], shared, chars, visible}"""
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
    calls, known = calls_for(crafts, limit)
    cur, cap = bag(read)
    balance = wings(read)
    out.update({
        "calls": calls, "calls_known": known, "limit": (limit or {}).get("max"),
        "crafts": crafts, "need_crafts": n["crafts"], "per": n["per"], "goal": n["goal"], "have": n["have"],
        "have_from": n["have_from"], "want": n["want"], "left": n["left"], "made_min": crafts * n["per"],
        "ingredients": ings, "shared": n["shared"], "chars": n["chars"],
        "visible": n["shared"] or bool(stock.get(item)),
        "uses": [{"name": nm, "per_craft": q, "use": q * crafts, "held": stock.get(nm, 0)} for nm, q in ings if q],
        "wings": balance, "wings_est": COST * calls,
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


# --------------------------------------------------------------------------- run

class Order:
    """One order being carried out. run() blocks (feed.py gives it a thread); stop() may come from
    another thread. emit(event) gets {"type": "order", "phase": start | progress | wait | done, ...}."""

    def __init__(self, p, consent, emit, read=None, act=None, wait=None, week=None, by="위젯 주문"):
        self.p, self.consent, self.emit = p, consent, emit
        self.read, self.act = read or game.call, act or game.order
        self.stopping = threading.Event()
        self.wait = wait or self.stopping.wait          # -> True when stopped meanwhile
        self.week, self.by = week, by
        self.state = {"item": p["item"], "phase": "start", "runs": 0, "of": p.get("crafts", p.get("n")), "text": ""}
        self.learned = {}        # the facility's ceiling as this order found it: {"max": n} refused above, {"ok": n} took n

    def stop(self):
        """멈춤: the run stops at the next step; stop_action (free) goes to the game now."""
        self.stopping.set()
        try:
            return self.act("stop_action", None, consent=self.consent)
        except (MMError, PermissionError) as exc:
            return {"error": "unsent", "message": str(exc)}

    def _say(self, phase, **kw):
        self.state.update(phase=phase, **kw)
        ev = {"type": "order", **self.state}
        self.emit(ev)
        return ev

    def run(self):
        p = self.p
        item, target, per = p["item"], p["crafts"], max(p.get("per") or 1, 1)
        ings = [(n, q) for n, q in p["ingredients"] if q]
        names = {n for n, _ in ings} | {item}
        visible = bool(p.get("visible"))
        key = p["key"]
        runs = said = recorded = tries = 0
        batch = min(target, p.get("limit") or target)      # a known ceiling: no refusal to learn it again
        blocked_since = None
        stop = None
        start = now = {}
        opening = None
        self._say("start", text="%s 제작 %d회" % (item, target))
        try:
            opening = wings(fresh(self.read))
            start = now = held(self.read, names)
            while runs < target:
                if self.stopping.is_set():
                    stop = "stopped"
                    break
                if tries >= MAX_TRIES:
                    stop = "tries"
                    break
                fp = ws.fingerprint(fresh(self.read)("get_my_info"))      # None while loading (leaving a house): go on
                if fp and ws.match(ws.load(), fp) != key:
                    stop = "char"
                    break
                cur, cap = bag(self.read)
                if cap and cur >= cap:
                    stop = "bag_full"
                    break
                this = min(batch, target - runs)
                before_w = wings(fresh(self.read))
                tries += 1
                body = self.act("execute_crafting", {"displayName": item, "craftCount": this}, consent=self.consent)
                err, kind = body.get("error"), body.get("kind")
                if err == "invalid_count" and (body.get("maxCount") or this) < this:
                    batch = max(int(body["maxCount"]), 1)      # a free refusal that names the ceiling
                    self.learned["max"] = batch
                    continue
                if err == "not_enough_ingredient":
                    stop = err                                 # refused before starting, free
                    break
                before = runs
                now = held(self.read, names)
                if not err and body.get("result") != "stopped_by_user":
                    said += body.get("craftCount") or this
                    self.learned["ok"] = max(self.learned.get("ok", 0), this)
                runs = max(runs, runs_by_materials(start, now, ings), min(said, target))
                recorded = self._record(visible, key, item, runs, per, recorded)
                if runs != before:
                    blocked_since = None
                    self._say("progress", runs=runs, text="%s %d/%d회" % (item, runs, target))
                if self.stopping.is_set():
                    stop = "stopped"                           # our 멈춤 - whatever the answer calls it
                    break
                if body.get("result") == "stopped_by_user":
                    stop = "stopped_by_user"
                    break
                if err == "blocked":
                    stop = self._blocked(kind, before_w, runs != before, blocked_since)
                    if stop:
                        break
                    blocked_since = blocked_since or time.time()
                    continue
                if err:
                    stop = err
                    break
                if runs == before:
                    stop = "no_progress"                       # a "completed" that moved nothing: do not loop on it
                    break
        except MMError as exc:
            stop = "connector" if exc.closed() else "error"
            self.state["error"] = str(exc)[:160]
        made, spent = runs * per, None
        try:
            if stop != "connector":
                end = held(self.read, names)
                runs = max(runs, runs_by_materials(start, end, ings))
                recorded = self._record(visible, key, item, runs, per, recorded)
                # a consumable: what the stock gained (great-success extras included); gear: crafts x per
                made = (end.get(item, 0) - start.get(item, 0)) if visible else runs * per
                if opening is not None:
                    w = wings(fresh(self.read))
                    spent = (opening - w) if w is not None else None
        except MMError as exc:
            if exc.closed():
                stop = stop or "connector"
        reason = STOP_TEXT.get(stop, stop or "")
        text = "%s %s개%s (%d회)" % (item, format(made, ","), "" if visible else " 이상", runs)
        if spent is not None:
            text += " · %s %s" % (WING, format(spent, ","))
        if runs < target:
            text = "제작 멈춤 · " + text + " / %d회%s" % (target, (" · " + reason) if reason else "")
        else:                          # (done, though the last answer may say more: overweight on the last craft)
            text = "제작 완료 · " + text + ((" · " + reason) if reason and stop != "stopped" else "")
        return self._say("done", runs=runs, made=made, floor=not visible, spent=spent, stop=stop,
                         ok=runs >= target, reason=reason, text=text)

    def _record(self, visible, key, item, runs, per, recorded):
        """Equipment: what the materials say was made goes into this week's tally as it is known
        (a quit midway keeps it). Consumables show in get_items - nothing to keep."""
        if visible or runs <= recorded:
            return recorded
        try:
            ws.crafted_add(self.week, key, item, (runs - recorded) * per, self.by)
        except OSError:
            return recorded
        return runs

    def _blocked(self, kind, before_w, moved, since):
        """A blocked answer: wait and go on, or the reason to stop. The wait shows on the row."""
        if kind == POPUP:
            self._say("wait", wait="popup", kind=kind, text="게임의 확인 창 버튼을 눌러 주세요 (AI 연속 실행 확인)")
            return "stopped" if self.wait(POPUP_RETRY) else None
        if not moved and before_w is not None:
            w = wings(fresh(self.read))
            if w is not None and w < before_w:
                return "blocked_billed"
        if since and time.time() - since > BLOCKED_GIVE_UP:
            return "blocked_long"
        if kind == LOADING:
            self._say("wait", wait="loading", kind=kind, text="집을 나가는 중")
            return "stopped" if self.wait(LOADING_RETRY) else None
        self._say("wait", wait="blocked", kind=kind, text="게임 화면의 창을 닫아 주세요 (%s)" % (kind or "막힘"))
        return "stopped" if self.wait(BLOCKED_RETRY) else None


# ------------------------------------------------- a material row's right-click (user 2026-11-29)
# The 창고 and 계정 재료 tabs: 가공 1회 / 최대 N회 on an intermediate with an altering recipe, 제작 1회 / 최대 N on a
# shared product. What it offers is worked out from what the feed already read (no game calls); the card reads fresh.

def read_queue(read):
    """The altering queue per facility: {facility: {"n": works there, "done": completed, "next": s until the next is
    done, "works": [display names]}} - one get_altering_works (free)."""
    out = {}
    for w in rows(read("get_altering_works")):
        f = w.get("FacilityName") or "?"
        q = out.setdefault(f, {"n": 0, "done": 0, "next": None, "works": [], "done_works": []})
        q["n"] += 1
        q["works"].append(w.get("DisplayName"))
        if w.get("IsCompleted") or w.get("State") == "Completed":
            q["done"] += 1
            q["done_works"].append(w.get("DisplayName"))
        else:
            s = w.get("RemainingSeconds")
            if s is not None and (q["next"] is None or s < q["next"]):
                q["next"] = s
    return out


def full_facilities(entries, alter=None):
    """The facilities whose queue the game calls full: {facility} - by the catalog's recipes (a row names no facility)."""
    alter = catalog.alter_recipes() if alter is None else alter
    out = set()
    for name, r in alter.items():
        e = alter_row(entries, r.get("work") or name)
        if e is not None and e.get("Reason") == "queue_full" and r.get("facility"):
            out.add(r["facility"])
    return out


def queue_state(queue, facility):
    """(most works to ask for, full, next s) at a facility. The game counts what is done too, and the order collects
    that first - so a full queue with something done is not full for an order."""
    q = (queue or {}).get(facility) or {}
    done = q.get("done", 0)
    return max(QUEUE_TOP - (q.get("n", 0) - done), 1), bool(q.get("full")) and not done, q.get("next")


def full_text(nxt):
    return "대기열 가득 — %s" % ("%d초 뒤 빔" % nxt if nxt is not None else "수령하면 빔")


def alter_row(entries, name):
    """The row execute_altering goes by: the first of that name. Season 3 (2026-12-17) lists a bulk work (강철괴 x3, then
    x50) or a second recipe (최상급 목재+) under the same DisplayName; with the first short of inputs and the second fine
    the game refused (not_enough_ingredient, 2026-12-17) - it does not go on to the next."""
    return next((e for e in entries if e.get("DisplayName") == name), None)


def queue_full_now(read, work):
    """Is the queue of this work's facility full? The game's own word, read now (free)."""
    return (alter_row(rows(fresh(read)("get_alterable_items", work)), work) or {}).get("Reason") == "queue_full"


def alter_offer(name, held, queue=None, alter=None):
    """What 가공 offers on a material row (None: no altering recipe known). held = bag + character storage + account
    storage (altering takes from the storages itself). -> {kind, facility, per_work, inputs, known, next, n,
    short, why} - n = works 최대 가공 asks for (None: inputs not measured - the game says yes or no, 1회 only)."""
    alter = catalog.alter_recipes() if alter is None else alter
    r = alter.get(name)
    if not r:
        return None
    fac = r.get("facility")
    most, full, nxt = queue_state(queue, fac)
    ins = {m: k for m, k in (r.get("inputs") or {}).items() if k}
    out = {"kind": "alter", "facility": fac, "per_work": r.get("per_work") or 3, "inputs": ins, "known": bool(ins),
           "next": nxt, "n": None, "short": None, "why": None, "work": r.get("work") or name}
    if ins:
        n_mat = min(held.get(m, 0) // k for m, k in ins.items())
        m, k = min(ins.items(), key=lambda mk: held.get(mk[0], 0) // mk[1])
        out["short"] = {"name": m, "have": held.get(m, 0), "per": k}
        out["n"] = 0 if full else min(n_mat, most)
        if not n_mat:
            out["why"] = "가공 불가 — 재료 부족 (%s %s/%s)" % (m, format(held.get(m, 0), ","), format(k, ","))
    if not out["why"] and full:
        out["why"] = full_text(nxt)
    return out


def craft_offer(name, recipe, held, limit=None):
    """What 제작 offers on a shared product's row (None: no crafting recipe). -> {kind, per, possible, made, calls,
    calls_known, short, why} - possible = crafts the direct materials allow (made = possible x per, a floor)."""
    ings = [(m, q) for m, q in ((recipe or {}).get("ingredients") or []) if q]
    if not ings or (recipe or {}).get("kind") == "alter":
        return None
    per = max((recipe or {}).get("per") or 1, 1)
    possible = min(held.get(m, 0) // q for m, q in ings)
    m, q = min(ings, key=lambda mq: held.get(mq[0], 0) // mq[1])
    calls, known = calls_for(possible, limit)
    out = {"kind": "craft", "per": per, "possible": possible, "made": possible * per, "calls": calls, "calls_known": known,
           "short": {"name": m, "have": held.get(m, 0), "per": q}, "why": None}
    if not possible:
        out["why"] = "제작 불가 — 재료 부족 (%s %s/%s)" % (m, format(held.get(m, 0), ","), format(q, ","))
    return out


def _same_char(read, record, key, out):
    fp = ws.fingerprint(read("get_my_info"))
    if not fp or ws.match(record, fp) != key:
        out["why"] = "접속 캐릭터가 바뀌었습니다 — 다시 우클릭해 주세요"
        return False
    out["char"] = (record["chars"].get(key) or {}).get("name") or key
    return True


def plan_alter(item, key, record, want="one", read=None):
    """The 가공 card's numbers, read fresh (free reads). want: "one" | "max". -> {ok, why?, kind, item, work, key, char,
    n, per_work, made_min, facility, queued, done, next, seconds, uses [...], known, wings, wings_est, bag, warn}"""
    read = read or game.call
    out = {"ok": False, "kind": "alter", "item": item, "key": key, "want": want}
    if not _same_char(read, record, key, out):
        return out
    r = catalog.alter_recipes().get(item) or {}
    work = r.get("work") or item
    entry = alter_row(rows(fresh(read)("get_alterable_items", work)), work)     # (queue_full must be now's)
    if entry is None:
        out["why"] = "가공 레시피가 안 보입니다 (시설·해금 확인)"
        return out
    stock = held(read)
    queue = read_queue(read)
    fac = r.get("facility") or next((f for f, q in queue.items() if work in q["works"]), None)
    if fac in queue:
        queue[fac]["full"] = entry.get("Reason") == "queue_full"
    most, full, nxt = queue_state(queue, fac)
    full = full or (entry.get("Reason") == "queue_full" and fac not in queue)
    ins = {m: k for m, k in (r.get("inputs") or {}).items() if k}
    if ins:
        n_mat = min(stock.get(m, 0) // k for m, k in ins.items())
    else:
        n_mat = 1 if entry.get("Alterable") else 0          # not measured: the game's yes / no, one work
    n = 0 if full else min(1 if want == "one" else n_mat, n_mat, most)
    per_work = entry.get("ProducedPerWork") or r.get("per_work") or 3
    cur, cap = bag(read)
    balance = wings(read)
    q = queue.get(fac) or {}
    out.update({
        "work": work, "n": n, "per_work": per_work, "made_min": n * per_work, "facility": fac,
        "queued": q.get("n", 0) - q.get("done", 0), "done": q.get("done", 0), "next": nxt, "seconds": r.get("seconds"),
        "known": bool(ins), "uses": [{"name": m, "per_craft": k, "use": k * n, "held": stock.get(m, 0)} for m, k in ins.items()],
        "wings": balance, "wings_est": COST * n, "calls": n, "calls_known": True,
        "bag": {"cur": round(cur), "max": round(cap), "pct": round(100.0 * cur / cap, 1) if cap else None}, "warn": [],
    })
    reason = entry.get("Reason")
    if not entry.get("Alterable") and reason and reason not in ("not_enough_ingredient", "queue_full"):
        out["why"] = "가공 불가 — %s" % REASON_TEXT.get(reason, reason)       # the game's own reason first
    elif not n_mat:
        miss = [m for m in game.ingredients(entry) if m.get("DisplayName")]
        if ins:
            m, k = min(ins.items(), key=lambda mk: stock.get(mk[0], 0) // mk[1])
            out["why"] = "가공 불가 — 재료 부족 (%s %s/%s)" % (m, format(stock.get(m, 0), ","), format(k, ","))
        elif miss:
            out["why"] = "가공 불가 — 재료 부족 (%s)" % ", ".join("%s %s/%s" % (x["DisplayName"], x.get("Owned", 0), x.get("Required", 0)) for x in miss)
        else:
            out["why"] = "가공 불가 — 재료 부족"
    elif full:
        out["why"] = full_text(nxt)
    elif cap and cur >= cap:
        out["why"] = "가방이 가득 찼습니다 — 정리한 뒤 다시"
    elif balance is not None and balance < COST * max(n, 1):
        out["why"] = "정령의 날개가 모자랍니다"
    else:
        out["ok"] = True
    if out["ok"] and not ins:
        out["warn"].append("투입 재료를 아직 재지 않은 레시피 — 게임이 된다고 한 1회만")
    return out


def plan_mat_craft(item, key, record, want="one", read=None, limit=None):
    """A shared product's craft from a material row: 1회 or as many as the direct materials allow - the item
    order's card (Order), not bound to the quests. -> plan()'s keys (crafts, per, ingredients, uses, ...)."""
    read = read or game.call
    out = {"ok": False, "kind": "craft", "what": "mat-craft", "item": item, "key": key, "want": want}
    if not _same_char(read, record, key, out):
        return out
    entry = crafting_entry(read, item)
    if entry is None:
        out["why"] = "제작 레시피가 안 보입니다 (레벨·해금 확인)"
        return out
    ings = [(r.get("DisplayName"), r.get("Required") or 0) for r in game.ingredients(entry) if r.get("DisplayName")]
    per = entry.get("ProducedPerCraft") or 1
    stock = held(read)
    possible = min((stock.get(n, 0) // q for n, q in ings if q), default=0)
    crafts = min(1 if want == "one" else possible, possible)
    calls, known = calls_for(crafts, limit)
    cur, cap = bag(read)
    balance = wings(read)
    out.update({
        "crafts": crafts, "need_crafts": crafts, "possible": possible, "per": per, "made_min": crafts * per,
        "ingredients": ings, "visible": True, "shared": True, "mat": True, "calls": calls, "calls_known": known,
        "limit": (limit or {}).get("max"), "uses": [{"name": n, "per_craft": q, "use": q * crafts, "held": stock.get(n, 0)} for n, q in ings if q],
        "have": stock.get(item, 0), "wings": balance, "wings_est": COST * calls, "warn": [],
        "bag": {"cur": round(cur), "max": round(cap), "pct": round(100.0 * cur / cap, 1) if cap else None},
    })
    reason = entry.get("Reason")
    if entry.get("Craftable") is False and reason and reason != "not_enough_ingredient":
        out["why"] = "제작 불가 — %s" % REASON_TEXT.get(reason, reason)
    elif not possible:
        n, q = min(((n, q) for n, q in ings if q), key=lambda nq: stock.get(nq[0], 0) // nq[1])
        out["why"] = "제작 불가 — 재료 부족 (%s %s/%s)" % (n, format(stock.get(n, 0), ","), format(q, ","))
    elif cap and cur >= cap:
        out["why"] = "가방이 가득 찼습니다 — 정리한 뒤 다시"
    elif balance is not None and balance < COST:
        out["why"] = "정령의 날개가 모자랍니다"
    else:
        out["ok"] = True
    return out


class AlterOrder(Order):
    """가공 N works: what is done at the facility is collected first (free - it frees the queue), then one
    execute_altering per work (each walks there and queues one; 5 wings each). Counted by the works the game said
    started, or by the inputs that went (a blocked answer may still have queued one) - whichever says more."""

    def run(self):
        p = self.p
        item, work, target, fac = p["item"], p.get("work") or p["item"], p["n"], p.get("facility")
        ins = [(m, u["per_craft"]) for u in p.get("uses") or [] for m in [u["name"]]]
        names = {m for m, _ in ins} | {item}
        started = tries = collected = 0
        blocked_since = None
        stop = None
        start = now = {}
        opening = None
        self.state.update(of=target, kind="alter")
        self._say("start", text="%s 가공 %d회" % (item, target))
        try:
            opening = wings(fresh(self.read))
            start = now = held(self.read, names)
            q = read_queue(self.read).get(fac) or {}
            if q.get("done_works"):
                body = self.act("complete_altering_work", {"displayName": q["done_works"][0]}, consent=self.consent)
                if not body.get("error"):
                    collected = q.get("done", 0)
            while started < target:
                if self.stopping.is_set():
                    stop = "stopped"
                    break
                if tries >= MAX_TRIES:
                    stop = "tries"
                    break
                fp = ws.fingerprint(fresh(self.read)("get_my_info"))
                if fp and ws.match(ws.load(), fp) != p["key"]:
                    stop = "char"
                    break
                cur, cap = bag(self.read)
                if cap and cur >= cap:
                    stop = "bag_full"
                    break
                if queue_full_now(self.read, work):
                    stop = "queue_full"                        # (asked before each work: a refused call may cost wings)
                    break
                before_w = wings(fresh(self.read))
                tries += 1
                body = self.act("execute_altering", {"displayName": work}, consent=self.consent)
                err, kind = body.get("error"), body.get("kind")
                before = started
                if not err and body.get("result") == "started":
                    started += 1
                now = held(self.read, names)
                started = max(started, min(runs_by_materials(start, now, ins), target) if ins else 0)
                if started != before:
                    blocked_since = None
                    self._say("progress", runs=started, text="%s 가공 %d/%d회" % (item, started, target))
                if self.stopping.is_set():
                    stop = "stopped"
                    break
                if body.get("result") == "stopped_by_user":
                    stop = "stopped_by_user"
                    break
                if err == "blocked":
                    if queue_full_now(self.read, work):
                        stop = "queue_full"                    # the queue's own ceiling - not a window to close
                        break
                    stop = self._blocked(kind, before_w, started != before, blocked_since)
                    if stop:
                        break
                    blocked_since = blocked_since or time.time()
                    continue
                if err:
                    stop = err
                    break
                if started == before:
                    stop = "no_progress"
                    break
        except MMError as exc:
            stop = "connector" if exc.closed() else "error"
            self.state["error"] = str(exc)[:160]
        spent = None
        try:
            if stop != "connector":
                end = held(self.read, names)
                if ins:
                    started = max(started, min(runs_by_materials(start, end, ins), target))
                if opening is not None:
                    w = wings(fresh(self.read))
                    spent = (opening - w) if w is not None else None
        except MMError as exc:
            if exc.closed():
                stop = stop or "connector"
        reason = STOP_TEXT.get(stop, stop or "")
        text = "%s %d회 등록 (%s개 이상)" % (item, started, format(started * (p.get("per_work") or 3), ","))
        if collected:
            text += " · 완료 %d건 수령" % collected
        if spent is not None:
            text += " · %s %s" % (WING, format(spent, ","))
        filled = p.get("want") == "max" and stop == "queue_full" and started > 0     # 최대: as many as the queue took
        if filled:
            text = "가공 등록 · " + text + " · " + reason
        elif started < target:
            text = "가공 멈춤 · " + text + " / %d회%s" % (target, (" · " + reason) if reason else "")
        else:
            text = "가공 등록 · " + text
        return self._say("done", runs=started, made=started * (p.get("per_work") or 3), floor=True, spent=spent, stop=stop,
                         ok=started >= target or filled, reason=reason, collected=collected, text=text)
