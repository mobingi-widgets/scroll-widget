#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""feed.py - data behind the weekly delivery overlay. Free reads only - but for 정령의 날개 소모 기능 (crafting).

The Electron window spawns this once and reads one JSON line per update from
stdout. It sends commands back as JSON lines on stdin:

    {"cmd": "refresh"}                               read everything now
    {"cmd": "recipes"}                               re-read the 14 recipes too
    {"cmd": "report", "item": "...", "delta": 1}     board report for the logged-in character
    {"cmd": "rename", "key": "...", "name": "..."}   name a character
    {"cmd": "confirm", "key": "..."}                 an unknown fingerprint really is a new character
    {"cmd": "merge", "src": "...", "dst": "..."}     ...or it is a known one (class change / bag expansion)
    {"cmd": "pause"} / {"cmd": "resume"}            the overlay hides for want of a game window (nogame.js):
                                                     no game reads (they would only fail) until resume -
                                                     then everything at once. The game window is still watched.
    정령의 날개 소모 기능 (user 2026-11-29; consent = the edition agreed to the first time, game.ORDER_EDITION):
    {"cmd": "order-plan", "item": "...", "consent": n, "seq": n}
                                                     the confirmation card's numbers (free reads) -> {"type": "order-plan"}
    {"cmd": "order-run", "item": "...", "crafts": n, "key": "...", "consent": n}
                                                     craft it (orders.Order on a thread) -> {"type": "order"} events
    {"cmd": "order-stop"}                            멈춤 (stop_action, free)
    {"cmd": "crafted-add", "key", "item", "n"}       직접 만든 수: ±n on this week's crafts by hand (no game call)
    {"cmd": "store-bought", "items": [...]}          창고 tab: bought at the auction (AUCTION) - their inputs are not
                                                     asked for (the snapshot's "store", the 재료 tab's netting)
    보고 자동 체크 (autocheck.py, user 2026-11-29): {"type": "auto-report", "item", "id", "char"} - a report
    recorded (+1, ✎ 자동 체크, widget_edits.jsonl); {"type": "auto-ask", "skill", "items"} - two fit, which?;
    {"cmd": "auto-undo", "id": n}                    the overlay's 되돌리기 on one
    {"cmd": "keys", "on": true|false}                 a drag of the overlay: report the left mouse button and Esc
                                                     ({"type": "keys", "lb", "esc"}) every 50 ms on a change, twice a
                                                     second anyway, until off (2026-12-01 - a release over the game,
                                                     run as administrator, never reached the overlay's window)
    {"cmd": "front"}                                 the end of a drag: the game window back in front (the drag's
                                                     catcher took the focus) -> {"type": "front", "ok": ...}
    {"cmd": "zorder", "id": n, "hwnds": [...]}      the overlay's windows and the game's as Windows stacks them now
                                                     (shared/zorder.js, 2026-12-01: only what is out of place is
                                                     raised - no flicker) -> {"type": "zorder", "id", "order": [hwnd |
                                                     "game"] top first, "topmost": [hwnd]}. Reads only.
    One order at a time. The snapshot carries the running one ("order") and, per item, what a
    right-click offers (items[].order); "connector" = ok | off (exit 5) | noexe (the CLI not found) | null (not known yet).

What can be known and what cannot (2026-11-26/27):
- A delivery quest is "<품목> 만들기": hold N of the item, then report at the
  request board. Reporting happens in the game by hand and the connector cannot
  see it; the tracker (get_quests) lists only some quests. So reports are kept
  in <data>/weekly_scrolls.json (weekly_scrolls.py), per character.
- Each of the user's characters on the server buys its own scrolls every week.
  The game gives no character name; weekly_scrolls.py tells them apart by
  bag size + combat class. Scrolls, bags, character storage and 정령의 날개 are
  per character; life skills and their EXP are account-wide.
- Finished equipment does not show in get_items, so a quest's Count is the only
  count of crafted items. Consumable products (캠프파이어 키트, 유탄 부품) do show.
- Materials are judged by the direct ingredients of each item (the user buys
  intermediates such as 합금강괴 at the auction): bag + character storage of the
  logged-in character + account storage. Shared ingredients are totalled across
  items so two items cannot both claim the same stock.

Reads never write run logs (<data>/<date>.jsonl, kept by whatever drives the game) - it records commands someone meant
to run, and a widget refreshing every twenty seconds would bury them.
"""
from __future__ import annotations

import datetime
import json
import math
import os
import queue
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import catalog  # noqa: E402
import game  # noqa: E402   free reads only - game.call refuses anything else
import ledger  # noqa: E402   the materials arithmetic, shared with other tools
import orders  # noqa: E402   게임 내 지시 (opt-in): crafting, through game.order only
import autocheck  # noqa: E402   보고 자동 체크: a report read off the EXP and the stock (free reads)
import timeline  # noqa: E402   who was logged in when (the 기록 tab's names)
import gather  # noqa: E402   채집 100 from a material row (through game.order, its own consent)
import driver  # noqa: E402   the shared 'someone is driving the character' flag (the overlay's orders vs agents' tasks)
import paths  # noqa: E402
import weekly_scrolls as ws  # noqa: E402
from game import MMError, GameError, call, rows, ingredients, WING, PAID_COMMANDS  # noqa: E402

VERSION = "1.4.5"
PRIVATE = paths.data("weekly_scrolls_widget.json")   # this widget's own bookkeeping (EXP per skill)
NOTIFY = paths.data("widget_notify.jsonl")           # widget.py notify (appended queue)
RUNS = paths.data_dir()            # (this widget's own files; other tools' run logs: paths.runs_dir())

# polling, in seconds - kept low on purpose (about 8 game calls a minute): the game is not
# ours to load, and nothing here changes faster than this matters
EVERY = {"fast": 30, "stock": 30, "works": 300, "recipes": 1800}
EXP_EVERY = 10      # 보고 자동 체크: get_my_info alone, only while something could be reported now (autocheck.py)
# Stock shown sooner (user 2026-11-29): the bag's weight is looked at every WEIGHT_EVERY s (get_inventory - the weights
# only, a light read; any get_my_info on the way counts too) and a change reads the stock at once - gathering, crafting,
# storage moves and reports all change it. Not while the overlay is out of sight, the game window hidden or the
# connector closed. Stock reads stay at least STOCK_GAP apart however fast the weight moves.
WEIGHT_EVERY = 5
STOCK_GAP = 5
MIN_WAIT = 1.0      # the loop never waits less than this between rounds

# Game data from catalog.json (the widget's item catalog), as module names; refreshed
# when the file changes. Who makes what: the main gathers for everyone and crafts the
# shared (account-storable) products; the others craft their own equipment from
# account storage only.
CAT = None


def refresh_catalog():
    global CAT, SCROLLS, PER_WEEK, PREFIX, QUEST_SUFFIX, TOWN, ROUTE, TOWN_ORDER, SHARED, NOT_STORABLE, ACCOUNT
    global BYPRODUCT, TOP_LEVEL, DEFAULT_GOAL, CONSUMABLE, ALL_ITEMS, AUCTION
    c = catalog.load()
    if c is CAT:
        return False
    CAT = c
    SCROLLS = catalog.by_skill()
    PER_WEEK = c.get("scrolls_per_week", 3)
    PREFIX = c.get("scroll_prefix", "제작 스크롤: ")
    QUEST_SUFFIX = c.get("quest_suffix", " 만들기")
    TOWN = {n: it.get("town") for n, it in c["items"].items()}
    ROUTE = c.get("route", [])
    # the 품목 rows (tab and 계정 grid): town by town, the suggested level high to low (user 2026-11-29) - the
    # walking route above stays for the towns line
    TOWN_ORDER = c.get("town_order") or ROUTE[::-1]
    SHARED = catalog.shared()
    NOT_STORABLE = c.get("not_storable", {})
    ACCOUNT = c.get("account_location", "account_storage")
    BYPRODUCT = c.get("byproducts", {})
    TOP_LEVEL = c.get("top_level", 40)
    DEFAULT_GOAL = {n: it.get("goal") or c.get("default_goal", 6) for n, it in c["items"].items()}
    # account-storable products are consumables and show in get_items; equipment never
    # does, so its count is unknown off the tracker
    CONSUMABLE = set(SHARED)
    ALL_ITEMS = list(c["items"])
    # intermediates bought at the auction instead of made (창고 · 재료 tabs' switches); 강철괴 cannot be traded
    AUCTION = tuple(c.get("auction") or ("합금강괴", "상급 옷감", "상급 가죽"))
    return True


refresh_catalog()

COMMANDS = queue.Queue()
EMIT_LOCK = threading.Lock()


# ----------------------------------------------------------------------- files

def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return default


def save_json(path, data):
    """Write through a temp file so a reader never sees half a file."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


# ----------------------------------------------------------------------- reads

def read_recipes():
    """One crafting recipe per delivery item. The body filter also matches
    ingredient names, so only the exact DisplayName counts."""
    out = {}
    for item in ALL_ITEMS:
        kind = "craft"
        entry = next((e for e in rows(call("get_craftable_items", item, log=False))
                      if e.get("DisplayName") == item), None)
        if entry is None:
            kind = "alter"
            entry = orders.alter_row(rows(call("get_alterable_items", item, log=False)), item)
        if entry is None:
            out[item] = None
            continue
        out[item] = {
            "kind": kind,                 # 게임 내 지시 crafts only "craft"
            "per": entry.get("ProducedPerCraft") or entry.get("ProducedPerWork") or 1,
            "ingredients": [(r.get("DisplayName"), r.get("Required") or 0)
                            for r in ingredients(entry) if r.get("DisplayName")],
        }
    return out


def read_stock(places=None):
    """Everything consumable in one call: bag + character storage of the
    logged-in character + account storage. Scrolls only ever sit in the bag.
    places (a dict, optional): filled with {Location: {name: n}} - inventory, character_storage,
    account_storage - for the 창고 tab (the same call: no read more)."""
    stock = {}
    scrolls = {}
    account = {}         # account storage only - what every character can craft from
    for row in rows(call("get_items", log=False)):
        name = row.get("DisplayName", "")
        count = row.get("Count", 0) or 0
        stock[name] = stock.get(name, 0) + count
        if places is not None:
            where = places.setdefault(row.get("Location") or "?", {})
            where[name] = where.get(name, 0) + count
        if row.get("Location") == ACCOUNT:
            account[name] = account.get(name, 0) + count
        if name.startswith(PREFIX):
            scrolls[name[len(PREFIX):]] = scrolls.get(name[len(PREFIX):], 0) + count
    return stock, scrolls, account


def read_quests():
    """Visible "<품목> 만들기" quests -> {item: {count, goal, ready}}."""
    out = {}
    for quest in rows(call("get_quests", log=False)):
        title = quest.get("QuestTitle") or ""
        if not title.endswith(QUEST_SUFFIX):
            continue
        objectives = quest.get("Objectives") or []
        if not objectives:
            continue
        first = objectives[0]
        out[title[:-len(QUEST_SUFFIX)]] = {
            "count": first.get("Count", 0),
            "goal": first.get("Goal", 0),
            "ready": bool(first.get("IsCompleted")),
        }
    return out


def read_info(fresh=False):
    """get_my_info; fresh: never an answer the host's broker kept (game.py)."""
    return call("get_my_info", log=False, fresh=fresh)


def bag_weight(x):
    """A current bag weight as read, or None - a loading screen answers 0 or FLT_MAX (3.4e38)."""
    x = x.get("Value") if isinstance(x, dict) else x
    try:
        w = float(x)
    except (TypeError, ValueError):
        return None
    return w if math.isfinite(w) and 0 < w < 1e7 else None


def info_weight(info):
    """The bag's current weight out of a get_my_info body (Vitals.InventoryWeightCurrent)."""
    return bag_weight(((info or {}).get("Vitals") or {}).get("InventoryWeightCurrent")) if isinstance(info, dict) else None


def read_weight():
    """The bag's current weight alone (get_inventory: the weights, nothing else). CurrentInventoryWeight is the one with
    the fraction (591.623 - what get_my_info's Vitals.InventoryWeightCurrent says); ...AsDecimal is cut to a whole number
    (591), despite its name. Compared with get_my_info's, the whole one was always "changed" - a stock read every
    STOCK_GAP instead of every EVERY["stock"] (measured 2026-12-05: 39 calls a minute, about half for nothing)."""
    body = call("get_inventory", log=False)
    if not isinstance(body, dict):
        return None
    w = bag_weight(body.get("CurrentInventoryWeight"))
    return w if w is not None else bag_weight(body.get("CurrentInventoryWeightAsDecimal"))


def read_wings():
    for entry in rows(call("get_currencies", log=False)):
        if entry.get("DisplayName") == WING:
            return entry.get("Amount", 0)
    return None


def recent_runs(limit=40, tl=None, record=None):
    """Paid commands from today's run log - what the crafting session just did - each with the character logged in
    then (timeline.py: key, and its name from the record; None = cannot be told, shown as "?")."""
    label = {"execute_crafting": "제작", "execute_gathering": "채집", "execute_altering": "가공",
             "complete_altering_work": "수령"}
    events = game.read_events(limit=400)
    out = []
    spent = sum(ev.get("cost", 0) or 0 for ev in events if ev.get("cmd") in PAID_COMMANDS)
    chars = (record or {}).get("chars", {})
    for ev in reversed(events):
        if ev.get("cmd") in label:
            key = tl.at(ev.get("t")) if tl else None
            out.append({
                "t": ev.get("t"), "kind": label[ev["cmd"]], "arg": ev.get("arg") or "",
                "ms": ev.get("ms", 0), "ok": ev.get("exit") == 0 and not ev.get("error"),
                "error": ev.get("error") or ev.get("kind") or "", "gained": ev.get("gained"),
                "char": key, "who": (chars.get(key) or {}).get("name") if key else None,
            })
            if len(out) >= limit:
                break
    return out, spent


def same_char(a, b):
    return bool(a and b and a["weight"] == b["weight"] and a["job"] == b["job"])


# --------------------------------------------------------------------- compute

WINGS_PATH = os.path.join(RUNS, "wings_daily.json")


class WingsTracker:
    """정령의 날개 per character per game day (user, 2026-11-27): 'did this character
    earn wings today, so can I spend some on travel speed-ups?'

    Balances are per character and only the logged-in one can be read (every 60 s).
    Between two reads of the same character: a rise is 획득, a fall is spending,
    split into 에이전트 (paid commands in <runs>/<date>.jsonl that finished in that
    window - capped at the real fall, since the nominal 5 per call is not always what
    is charged) and 게임 내 (the rest: travel speed-ups etc.). A change while the
    character was not being watched is 부재 중. A rise and a fall inside one
    interval cancel out, and where wings came from cannot be told.
    The day turns over at the game's daily reset (set in the ☰ menu; unset = 06:00, the game's).
    """

    def __init__(self):
        data = load_json(WINGS_PATH, {})
        data.setdefault("chars", {})
        data.setdefault("reset", None)
        self.data = data
        self.last_key = None          # which character the previous read in this run belonged to

    def day(self, t):
        """The game day of t: from the daily reset, Korean time (the game's - ws.KST, a fixed UTC+9, whatever this
        PC's time zone). Unset = 06:00, the game's own reset (user 2026-11-29; it was midnight before)."""
        reset = self.data.get("reset") or "06:00"
        hh, mm = (int(x) for x in reset.split(":"))
        return (datetime.datetime.fromtimestamp(t, ws.KST) - datetime.timedelta(hours=hh, minutes=mm)).strftime("%Y-%m-%d")

    def set_reset(self, value):
        self.data["reset"] = value
        save_json(WINGS_PATH, self.data)

    def observe(self, key, balance, now):
        c = self.data["chars"].setdefault(key, {"days": {}})
        d = c["days"].setdefault(self.day(now), {"gain": 0, "game": 0, "agent": 0, "away": 0})
        last, last_t = c.get("last"), c.get("last_t")
        if last is not None and balance != last:
            delta = balance - last
            if self.last_key != key:
                d["away"] += delta                    # changed while we were not watching this character
            elif delta > 0:
                d["gain"] += delta
            else:
                spent = -delta
                nominal = 0
                for ev in game.read_events(limit=400):
                    if ev.get("cmd") in PAID_COMMANDS and ev.get("cost"):
                        end = (ev.get("t") or 0) + (ev.get("ms") or 0) / 1000
                        if (last_t or 0) < end <= now + 1:
                            nominal += ev["cost"]
                agent = min(spent, nominal)
                d["agent"] += agent
                d["game"] += spent - agent
        c["last"], c["last_t"] = balance, now
        self.last_key = key
        for old in sorted(c["days"])[:-14]:          # keep two weeks
            del c["days"][old]
        save_json(WINGS_PATH, self.data)

    def summary(self, record, key, now):
        today = self.day(now)
        out = {"reset": self.data.get("reset") or "06:00", "today": today, "chars": []}   # what day() counts by
        for k, c in self.data["chars"].items():
            d = c["days"].get(today, {})
            net = d.get("gain", 0) - d.get("game", 0) - d.get("agent", 0) + d.get("away", 0)
            name = (record["chars"].get(k) or {}).get("name") or k
            out["chars"].append({"key": k, "name": name, "current": k == key, "balance": c.get("last"),
                                 "net": net, **{f: d.get(f, 0) for f in ("gain", "game", "agent", "away")}})
            if k == key:
                days = sorted(c["days"])[-7:]
                out["week"] = [{"day": dd, "net": c["days"][dd].get("gain", 0) - c["days"][dd].get("game", 0)
                                - c["days"][dd].get("agent", 0) + c["days"][dd].get("away", 0)} for dd in days]
        out["current"] = next((c for c in out["chars"] if c["current"]), None)
        return out


class ExpTracker:
    """EXP gained per skill since the widget first saw this week (account-wide).

    get_my_info gives Level / Exp / MaxExp of the current level only, so gains
    are added up poll by poll: same level -> the difference; level up -> what
    was left of the old bar plus the new Exp. MaxExp per level is learned on
    the way (one table for every skill), which covers a multi-level gap.
    """

    def __init__(self, week):
        data = load_json(PRIVATE, {})
        if data.get("week") != week:
            data = {"week": week, "skills": {}, "max_exp": data.get("max_exp", {})}
        self.data = data
        self.dirty = False

    def update(self, skills):
        table = self.data.setdefault("max_exp", {})
        for s in skills.values():
            if "MaxExp" in s and table.get(str(s["Level"])) != s["MaxExp"]:
                table[str(s["Level"])] = s["MaxExp"]
                self.dirty = True
        for name in SCROLLS:
            s = skills.get(name)
            if not s:
                continue
            level, exp = s.get("Level", 0), s.get("Exp")
            rec = self.data["skills"].get(name)
            if rec is None:
                self.data["skills"][name] = {"level": level, "exp": exp, "gain": 0, "levels_up": 0}
                self.dirty = True
                continue
            if level == rec["level"]:
                if exp is not None and rec["exp"] is None:
                    # a top level gives no Exp; the season raised the top (37 -> 40, 2026-12-17): count from here
                    rec["exp"] = exp
                    self.dirty = True
                elif exp is not None and exp != rec["exp"]:
                    rec["gain"] += max(exp - rec["exp"], 0)
                    rec["exp"] = exp
                    self.dirty = True
                continue
            if level > rec["level"]:
                if exp is not None and rec["exp"] is not None:
                    caps = [table.get(str(lv)) for lv in range(rec["level"], level)]
                    if all(caps):
                        rec["gain"] += sum(caps) - rec["exp"] + exp
                rec["levels_up"] += level - rec["level"]
            rec["level"], rec["exp"] = level, exp
            self.dirty = True

    def save(self):
        if self.dirty:
            save_json(PRIVATE, self.data)
            self.dirty = False


def town_stats(its):
    """One character's scrolls by town board, in walking order:
    [{town, total kinds, want, bought, used, done kinds, left [[item, bought]]}]."""
    towns = {}
    for item in ALL_ITEMS:
        rec = its.get(item, {})
        b, u = rec.get("bought", 0), rec.get("used", 0)
        t = towns.setdefault(TOWN.get(item) or "판매처 미기록",
                             {"done": 0, "total": 0, "left": [], "bought": 0, "used": 0, "want": 0})
        t["total"] += 1
        t["want"] += PER_WEEK
        t["bought"] += min(b, PER_WEEK)
        t["used"] += min(u, PER_WEEK)
        if b >= PER_WEEK:
            t["done"] += 1
        else:
            t["left"].append([item, b])
    order = {name: n for n, name in enumerate(ROUTE)}
    return [{"town": k, **v} for k, v in sorted(towns.items(), key=lambda kv: order.get(kv[0], 99))]


def relevant(recipes):
    """Every material that can matter (ledger.materials)."""
    return ledger.materials(recipes)


def read_works():
    """The altering queue as stock on its way: {product: units}. Not started, in
    progress and done-but-not-collected all count; output per work is the catalog's
    per_work (a floor - a great success gives more)."""
    alter = catalog.alter_recipes()
    out = {}
    works = rows(call("get_altering_works", log=False))
    QUEUE.clear()                     # per facility, for a material row's 가공 (its queue's room) - the same read
    QUEUE.update(orders.read_queue(lambda *a, **k: {"works": works}))
    if QUEUE:                         # which queues are full: the game's word (Reason queue_full), not a count
        for f in orders.full_facilities(rows(call("get_alterable_items", log=False, fresh=True))):
            QUEUE.setdefault(f, {"n": 0, "done": 0, "next": None, "works": [], "done_works": []})["full"] = True
    for w in works:
        product = catalog.product_of_work(w.get("DisplayName") or "")
        out[product] = out.get(product, 0) + ((alter.get(product) or {}).get("per_work") or 3)
    return out


def net_ledger(direct_main, direct_alt, own, account, incoming, users, main_known=True):
    """ledger.net - the netting rules live there, shared with other tools."""
    return ledger.net(direct_main, direct_alt, own, account, incoming, users, main_known, bought=STORE["bought"])


def remember_holdings(record, key, stock, account, recipes):
    """Only the logged-in character's bag and storage can be read, so keep the last
    look at each character's own stock of the materials that matter."""
    c = record["chars"].get(key)
    if not c or not recipes:
        return False
    own = {n: stock.get(n, 0) - account.get(n, 0) for n in relevant(recipes)}
    own = {n: v for n, v in own.items() if v > 0}
    if c.get("holdings") == own:
        return False
    c["holdings"] = own
    c["holdings_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
    return True


def mark_cut(rows_out, unbought):
    """What the auction switches took out of a netted ledger (both 재료 tabs): unbought() = the same netting without
    them. Each row gets cut (its need taken away), cut_by (which bought material it sits under), zero (no need left
    because of it - such rows are kept, appended, so the page lists them last, greyed)."""
    for r in rows_out:
        r["cut"], r["cut_by"], r["zero"] = 0, None, False
    if STORE["bought"]:
        under = {}
        for b in sorted(STORE["bought"]):
            for m in ledger.order_down([b])[0]:
                if m != b:
                    under.setdefault(m, b)
        mine_rows = {r["name"]: r for r in rows_out}
        for f in unbought():
            r = mine_rows.get(f["name"])
            if r is None:                              # gone altogether: kept as a zero row
                r = {**f, "need": 0, "need_main": 0, "need_alt": 0, "direct": 0, "from_parents": {}, "short": 0,
                     "move": 0, "alter_runs": 0, "alter_secs": 0, "unsure": False, "bought": False}
                rows_out.append(r)
            r["cut"] = max(f["need"] - r["need"], 0)
            r["cut_by"] = under.get(f["name"]) if r["cut"] else None
    for r in rows_out:
        r["zero"] = r["need"] == 0 and r["cut"] > 0
    return rows_out


def all_materials(record, key, recipes, stock, account, works=None, places=None):
    """Every character's remaining quests, netted top down (ledger.demand + ledger.net).

    The main's own stock and altering queue can be read only while the main is logged
    in; otherwise the last look (holdings / incoming in the record) stands in, and if
    there never was one, shortfalls the main's bag could cover are only "maybe".
    Each row (and pooled product) also gets (user 2026-11-29, the 계정 재료 tab):
      mine    the logged-in character's bag + character storage (places - the read already made)
      cut     how much of its need a material bought at the auction took away (cut_by: which one)
      zero    no need left because of that - kept, listed last (greyed) so what was taken out shows
    """
    if not recipes or not record["chars"]:
        return None
    main = ws.main_key(record)
    mc = record["chars"].get(main, {})
    main_live = key == main
    main_own = ({n: stock.get(n, 0) - account.get(n, 0) for n in relevant(recipes)}
                if main_live else dict(mc.get("holdings") or {}))
    d = ledger.demand(record, recipes, main_own, account, main_key=main, per_week=PER_WEEK, tally=ws.crafted_load(record.get("week")))
    main_known = main_live or bool(mc.get("holdings_at"))
    incoming = (works if main_live and works is not None else dict(mc.get("incoming") or {}))
    rows_out = ledger.net(d["main"], d["alt"], main_own, account, incoming, d["users"], main_known, bought=STORE["bought"])
    mark_cut(rows_out, lambda: ledger.net(d["main"], d["alt"], main_own, account, incoming, d["users"], main_known))
    pl = places or {}
    inv, own = pl.get("inventory") or {}, pl.get("character_storage") or {}
    for r in rows_out:
        r["mine"] = inv.get(r["name"], 0) + own.get(r["name"], 0)
    pooled = [{**p, "mine": inv.get(p["item"], 0) + own.get(p["item"], 0)} for p in d["pooled"]]
    return {"rows": rows_out, "pooled": pooled, "main": mc.get("name") or main, "main_live": main_live,
            "main_known": main_known, "incoming_at": None if main_live else mc.get("incoming_at"),
            "main_seen": mc.get("holdings_at"), "target": d["target"], "unseen": d["unseen"]}


# ------------------------------------------------------------- 창고 tab (user 2026-11-29)

# bought at the auction instead of made (the tab's switches, kept by the overlay - {"cmd": "store-bought"}): its own
# need stays, its inputs are not asked for on its account - here and in the 재료 tab's netting alike
STORE = {"bought": set()}


def week_need(record, recipes, per_week):
    """One whole week's need of every material (user 2026-11-29: a stock is kept for weeks - the 비축율's
    denominator must not shrink as quests are reported): chars_target characters x every quest, nothing held
    (ledger.demand + ledger.net with no stock), so each row is gross, down the altering chain - less what goes
    under a material bought at the auction. Shared products: their own count (characters x quests x goal).
    -> {name: n}"""
    q, _ = ws.quests_per_item(record, per_week)
    target = max(record.get("chars_target") or 1, len(record.get("chars", {})))
    blank = {"chars": {}, "chars_target": target, "goals": record.get("goals", {}),
             "quests_per_item": record.get("quests_per_item")}
    d = ledger.demand(blank, recipes, {}, {}, per_week=per_week)
    out = {r["name"]: r["need"] for r in ledger.net(d["main"], d["alt"], {}, {}, {}, d["users"], bought=STORE["bought"])}
    for item in SHARED:
        out[item] = target * q * (record.get("goals", {}).get(item) or DEFAULT_GOAL.get(item, 6))
    return out


def _uses(name, recipes):
    """{input: amount per one unit of name} - a shared product's craft (recipes) or an altering recipe (catalog)."""
    rc = recipes.get(name)
    if rc and name in SHARED:
        per = rc.get("per") or 1
        return {m: q / per for m, q in rc["ingredients"] if q}
    ar = catalog.alter_recipes().get(name) or {}
    if ar.get("inputs"):
        per = ar.get("per_work") or 3
        return {m: q / per for m, q in ar["inputs"].items() if q}
    return {}


def held_credit(held, recipes, bought=()):
    """What held upper products are worth in each material below them (user 2026-11-29: a full stock of 키트 is a full
    stock of its 나뭇가지 · 돌멩이 · 상급 통나무+). Each held product walks its chain down once, from its own count only
    (never from a credit - no double counting); a material bought at the auction is not opened up, nor passed through.
    -> ({material: units}, {material: {upper: its held count}})"""
    credit, src = {}, {}

    def down(name, q, top, depth):
        if depth > 10:
            return
        for m, a in _uses(name, recipes).items():
            credit[m] = credit.get(m, 0) + q * a
            src.setdefault(m, {})[top] = held[top]
            if m not in bought:
                down(m, q * a, top, depth + 1)
    for u, h in held.items():
        if h > 0 and u not in bought:
            down(u, h, u, 0)
    return credit, src


def store_view(record, key, recipes, stock, account, places):
    """The 창고 tab: every material the delivery items can use (ledger.materials - finished equipment is not
    storable, so not here), where the logged-in character holds it - bag (inventory), character storage, account
    storage - and the 비축율 = all of it / one whole week's need (week_need; over 100 % = more than a week).
    dot: held in the bag or character storage and storable in account storage (catalog not_storable: never) -
    moving it there lets every character craft from it. Other characters: their last seen bag + storage (holdings).
    -> {rows: [{name, level, inv, char, acc, held, need, ratio, storable, note, dot, bought, others, why}], dot, bought,
        auction}  (why: a row with no week's need - below a material bought at auction, or no quest uses it)"""
    if not recipes:
        return None
    need = week_need(record, recipes, PER_WEEK)
    q, _ = ws.quests_per_item(record, PER_WEEK)
    me = (record.get("chars", {}).get(key) or {}).get("items", {})
    names = ledger.materials(recipes)
    order, level = ledger.order_down(names)
    inv_all = (places or {}).get("inventory", {})
    char_all = (places or {}).get("character_storage", {})
    cut = {}                                         # a material below one bought at auction: no need of its own
    for b in sorted(STORE["bought"]):
        for m in ledger.order_down([b])[0]:
            if m != b:
                cut.setdefault(m, b)
    held_all = {n: inv_all.get(n, 0) + char_all.get(n, 0) + account.get(n, 0) for n in order}
    credit, credit_src = held_credit(held_all, recipes, STORE["bought"])
    rows_out = []
    for n in order:
        inv, char, acc = inv_all.get(n, 0), char_all.get(n, 0), account.get(n, 0)
        held = inv + char + acc
        want = need.get(n, 0)
        storable = n not in NOT_STORABLE
        others = []
        for k, c in record.get("chars", {}).items():
            h = (c.get("holdings") or {}).get(n, 0)
            if k != key and h > 0:
                others.append({"name": c.get("name") or k, "n": h, "at": c.get("holdings_at")})
        # the dots go by account storage alone (user 2026-11-29): out of it and short there = red (up to the tab and the
        # mode button); out of it while account storage already holds a week (or nothing needs it) = blue, the row only -
        # a little kept in the bag on purpose (분해된 장비 부품 pay the fee when crafting from storage) is not a to-do
        # a shared product (유탄 부품 · 키트) is itself reported, from the bag: this character's unreported share stays
        # in the bag (count x quests left) - only what is over that is "to move" (운영담당 2026-11-29)
        keep = 0
        if n in SHARED:
            left = max(q - ((me.get(n) or {}).get("reported") or 0), 0)
            keep = min(inv, left * (record.get("goals", {}).get(n) or DEFAULT_GOAL.get(n, 6)))
        out = storable and (inv + char) > 0
        acc_ratio = round(acc / want, 3) if want else None
        red = storable and (inv - keep + char) > 0 and want > 0 and acc < want
        rows_out.append({
            "name": n, "level": 0 if n in SHARED else level.get(n, 0), "inv": inv, "char": char, "acc": acc, "held": held,
            # the 비축율 counts what the products above hold of it (credit; the dots stay with real account storage)
            "credit": int(credit.get(n, 0)), "credit_from": credit_src.get(n, {}),
            "need": want, "ratio": round((held + int(credit.get(n, 0))) / want, 3) if want else None, "acc_ratio": acc_ratio, "storable": storable,
            "note": NOT_STORABLE.get(n) if not storable else None, "dot": red, "blue": out and not red, "keep": keep,
            "bought": n in STORE["bought"], "shared": n in SHARED, "others": others,
            "why": None if want else (f"{cut[n]} 경매 구매로 빠짐" if n in cut else "납품 퀘스트에 직접 안 쓰임"),
        })
    rows_out.sort(key=lambda r: (0 if r["shared"] else 1, r["level"], r["name"]))
    return {"rows": rows_out, "dot": any(r["dot"] for r in rows_out), "bought": sorted(STORE["bought"]),
            "auction": list(AUCTION), "target": max(record.get("chars_target") or 1, len(record.get("chars", {})))}


def loot_summary(record, recipes, stock, Q, target):
    """Per-run yields the user logs by hand (<runs>/loot_<item>.jsonl from a separate loot logger, if any)
    against what this week's delivery quests still need of that item -
    e.g. 협곡의 마나석 for 마법 유탄 부품. Need counts every character up to
    chars_target, less what is already crafted (consumable products are shared)."""
    out = []
    try:
        loot_dir = paths.runs_dir()
        files = sorted(f for f in os.listdir(loot_dir) if f.startswith("loot_") and f.endswith(".jsonl"))
    except OSError:
        return out
    goals = record.get("goals", {})
    for fn in files:
        try:
            with open(os.path.join(loot_dir, fn), encoding="utf-8") as fh:
                runs = [json.loads(line) for line in fh if line.strip()]
        except (OSError, json.JSONDecodeError):
            continue
        gains = [r["gained"] for r in runs if isinstance(r.get("gained"), (int, float))]
        if not gains:
            continue
        item = runs[-1].get("item") or fn[5:-6].replace("_", " ")
        spent = {}
        for r in runs:
            for k, v in (r.get("spent") or {}).items():
                spent.setdefault(k, []).append(v)
        need = 0
        for prod, rc in recipes.items():
            req = dict(rc["ingredients"]).get(item) if rc else None
            if not req:
                continue
            goal = goals.get(prod) or DEFAULT_GOAL.get(prod, 6)
            remaining = sum(max(Q - c.get("items", {}).get(prod, {}).get("reported", 0), 0)
                            for c in record["chars"].values())
            remaining += max(target - len(record["chars"]), 0) * Q
            have_prod = stock.get(prod, 0) if prod in CONSUMABLE else 0
            need += math.ceil(max(remaining * goal - have_prod, 0) / (rc["per"] or 1)) * req
        out.append({"item": item, "runs": len(gains), "avg": round(sum(gains) / len(gains), 2),
                    "min": min(gains), "max": max(gains), "total": sum(gains),
                    "spent_avg": {k: round(sum(v) / len(v), 1) for k, v in spent.items()},
                    "have": stock.get(item, 0), "need": need, "last": runs[-1].get("t_start")})
    return out


def build(record, key, recipes, stock, scrolls, quests, skills, tracker, account=None, tally=None):
    """The snapshot the window draws, for the logged-in character `key`. tally: this week's crafts
    (ws.crafted_load) - what the right-click 제작 offers counts gear by."""
    tally = tally if tally is not None else {"chars": {}}
    char = record["chars"].get(key) if key else None
    goals = record.get("goals", {})
    # Board quests per item per week: one per scroll (3), or the 3 scrolls merge into one (1).
    # Until the user confirms which, plan on 3 and let the page mark the numbers with "?".
    Q, q_ok = ws.quests_per_item(record, PER_WEEK)
    items_out = []
    need_by = {}                   # material -> {need, have, users} (not "ledger": that is the module)
    for skill, items in SCROLLS.items():
        for item in items:
            rec = (char or {}).get("items", {}).get(item, {})
            bought = rec.get("bought", 0)
            reported = rec.get("reported", 0)
            planned = Q if Q < PER_WEEK else max(bought, Q)   # quests this character has to report
            quest = quests.get(item)
            goal = (quest or {}).get("goal") or goals.get(item) or DEFAULT_GOAL.get(item, 6)
            visible = quest is not None
            consumable = item in CONSUMABLE or item in stock
            # what is held: the tracker's count; a consumable's stock; equipment (never in get_items): this week's
            # crafts (scrolls_crafted.json - the overlay's orders, the workspace's scrolls --craft, hand entries) less
            # what was reported - as orders.need counts it (user 2026-11-29: crafted gear read as "재료 부족" again)
            crafted = ws.crafted(tally, key, item) if key else 0
            if visible:
                have_items, have_from = quest["count"], "tracker"
            elif consumable:
                have_items, have_from = stock.get(item, 0), "stock"
            else:
                have_items, have_from = max(crafted - reported * goal, 0), "crafted"
            left_q = max(planned - reported, 0)
            recipe = recipes.get(item)
            need_items = max(left_q * goal - have_items, 0) if left_q else 0
            mats, ratio, possible_q = [], 1.0, None
            if recipe and left_q:
                per = recipe["per"] or 1
                crafts = math.ceil(need_items / per)
                one = math.ceil(goal / per)
                possible = []
                for name, req in recipe["ingredients"]:
                    need = req * crafts
                    have = stock.get(name, 0)
                    mats.append({"name": name, "need": need, "have": have, "per_quest": req * one})
                    if need:
                        ratio = min(ratio, have / need)
                    if req * one:
                        possible.append(have // (req * one))
                    led = need_by.setdefault(name, {"need": 0, "have": have, "users": []})
                    led["need"] += need
                    if need:
                        led["users"].append(item)
                possible_q = min(possible) if possible else None
            if not left_q:
                state = "done"
            elif visible and quest["ready"]:
                state = "report"
            elif visible:
                state = "crafting"
            elif have_from == "crafted" and have_items >= left_q * goal:
                state = "report"            # made this week, not reported yet (the tracker does not show it)
            else:
                state = "unknown"
            items_out.append({
                "skill": skill, "item": item, "town": TOWN.get(item), "goal": goal, "visible": visible,
                "count": have_items if (visible or consumable or crafted) else None,
                "have_from": have_from, "crafted": crafted,
                "bought": bought, "carried": rec.get("carried", 0) or 0, "used": rec.get("used", 0), "reported": reported, "quests": planned, "left": left_q,
                "scrolls_in_bag": scrolls.get(item, 0), "state": state,
                "ratio": round(min(ratio, 1.0), 4) if recipe else None,
                "quests_possible": possible_q, "materials": mats, "recipe_missing": recipe is None,
                "edited": rec.get("edited") or {},
                # 게임 내 지시: what a right-click on the row offers (orders.row_offer; the overlay shows it only when on)
                "order": orders.row_offer(record, key, item, recipe, quests, stock, tally, PER_WEEK, ORDER["limits"].get(item)),
            })

    # The logged-in character's own view, netted top down like the all-characters one:
    # everything it needs is on its side, supplied by its bag + storage + account
    # storage + its altering queue.
    account = account or {}
    direct = {n: v["need"] for n, v in need_by.items() if v["need"] > 0}
    own = {n: stock.get(n, 0) - account.get(n, 0) for n in relevant(recipes)}
    users = {n: set(v["users"]) for n, v in need_by.items()}
    incoming = (char or {}).get("incoming") or {}
    shared_mats = net_ledger(direct, {}, own, account, incoming, users)
    mark_cut(shared_mats, lambda: ledger.net(direct, {}, own, account, incoming, users))     # (as the 계정 재료 tab)
    for m in shared_mats:
        m["have"] = m["main"] + m["account"]   # the old column, for the page's 접속 캐릭 table

    skills_out = []
    for skill in SCROLLS:
        s = skills.get(skill) or {}
        t = tracker.data["skills"].get(skill, {})
        skills_out.append({"name": skill, "level": s.get("Level"), "exp": s.get("Exp"), "max": s.get("MaxExp"),
                           "top": TOP_LEVEL, "gain": t.get("gain", 0), "levels_up": t.get("levels_up", 0)})

    # Weekly completion (weekly_scrolls.completion, shared with widget.py status)
    comp = ws.completion(record, ALL_ITEMS, PER_WEEK)

    chars_out = []
    for k, c in record["chars"].items():
        its = c.get("items", {})
        bought = sum(min(ws.have_scrolls(its.get(i, {})), PER_WEEK) for i in ALL_ITEMS)   # (carried over counts: usable this week)
        chars_out.append({
            "key": k, "name": c.get("name") or k, "current": k == key, "job": c["fp"].get("job"),
            "weight": c["fp"].get("weight"), "combat": c["fp"].get("combat"),
            "provisional": c.get("provisional", False), "named": c.get("named", True),
            "candidates": [{"key": x, "name": record["chars"][x].get("name") or x}
                           for x in ws.order_candidates(record, c["fp"], c.get("candidates", []))],
            "bought": bought, "want": PER_WEEK * len(ALL_ITEMS), "report_want": Q * len(ALL_ITEMS),
            "reported": sum(min(its.get(i, {}).get("reported", 0), Q) for i in ALL_ITEMS),
            "used": sum(min(its.get(i, {}).get("used", 0), PER_WEEK) for i in ALL_ITEMS),
            # the account mode's 품목 grid (user 2026-11-29): per item [bought, used, reported]
            "per": {i: [its.get(i, {}).get("bought", 0), its.get(i, {}).get("used", 0), its.get(i, {}).get("reported", 0)] for i in ALL_ITEMS},
            "missing": [[i, ws.have_scrolls(its.get(i, {})), TOWN.get(i)] for i in ALL_ITEMS
                        if ws.have_scrolls(its.get(i, {})) < PER_WEEK],
            "last_seen": c.get("last_seen"), "first_seen": c.get("first_seen"), "towns": town_stats(its),
            "steps": comp["chars"][k]["done"], "steps_total": comp["chars"][k]["total"],
            "edits": sum(len(its.get(i, {}).get("edited", {})) for i in ALL_ITEMS),
        })
    target = comp["target"]
    overall = {
        "done": comp["done"], "total": comp["total"], "target": target, "seen": comp["seen"],
        "bought": sum(c["bought"] for c in chars_out), "used": sum(c["used"] for c in chars_out),
        "reported": sum(c["reported"] for c in chars_out), "want": target * PER_WEEK * len(ALL_ITEMS),
        "report_want": target * Q * len(ALL_ITEMS), "quests_per_item": Q, "quests_confirmed": q_ok,
    }

    # town by town (TOWN_ORDER), catalog order inside a town; an item with no town last
    rank = {t: n for n, t in enumerate(TOWN_ORDER)}
    items_out.sort(key=lambda i: rank.get(i["town"], len(rank)))

    # the characters in a fixed order - first seen first (user 2026-11-29: the one logged in is not lifted to the top;
    # the band shows it, the ◆ marks it) - the 캐릭 tab and the 계정 grid's columns
    chars_out.sort(key=lambda c: (c["first_seen"] is None, c["first_seen"] or ""))

    towns_out = town_stats((char or {}).get("items", {}))

    strays = {k: v for k, v in scrolls.items() if k not in ALL_ITEMS}
    done_q = sum(min(i["reported"], i["quests"]) for i in items_out)
    all_q = sum(i["quests"] for i in items_out)
    return {
        "type": "snapshot", "t": time.time(), "week": record.get("week"), "shared_note": record.get("note"),
        "record_updated": record.get("updated_at"), "record_by": record.get("updated_by"),
        "char": next((c for c in chars_out if c["current"]), None), "chars": chars_out,
        "progress": {"reported": done_q, "total": all_q,
                     "bought": sum(min(i["bought"] + i["carried"], PER_WEEK) for i in items_out),
                     "used": sum(min(i["used"], PER_WEEK) for i in items_out),
                     "want": PER_WEEK * len(items_out),
                     "report_ready": sum(1 for i in items_out if i["state"] == "report")},
        "towns": towns_out, "overall": overall, "loot": loot_summary(record, recipes, stock, Q, target),
        "catalog": {"skills": CAT.get("skills", {}), "towns": CAT.get("towns", {}), "per_week": PER_WEEK},
        "version": VERSION,
        "skills": skills_out, "items": items_out, "shared_materials": shared_mats, "stray_scrolls": strays,
    }


# ------------------------------------------------------------------------ loop

def emit(obj):
    try:
        with EMIT_LOCK:      # the game-window watcher writes from its own thread
            sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    except (OSError, ValueError):
        os._exit(0)          # the window closed its end of the pipe


GAME_TITLE = "마비노기 모바일"
GAME = {"found": None, "minimized": False}     # the game window as watch_game_window last saw it (None: not known yet)


KEYS_WATCH = threading.Event()     # set while the overlay drags something (stdin {"cmd": "keys", "on": true})
GAME_HWND = [None]                 # the game's window as watch_game_window last found it (for {"cmd": "front"})


def game_to_front():
    """The game window in front again (the end of a drag - the overlay's catcher had the focus). Windows lets a
    process the foreground program started do it."""
    ok = False
    try:
        import ctypes
        h = GAME_HWND[0]
        ok = bool(h) and bool(ctypes.windll.user32.SetForegroundWindow(h))
    except (OSError, AttributeError):
        ok = False
    emit({"type": "front", "ok": ok})


def zorder(cmd):
    """{"cmd": "zorder"}: those windows and the game's, top first (EnumWindows goes down the z-order), and which of
    them are always-on-top (WS_EX_TOPMOST)."""
    order, top = [], []
    try:
        import ctypes
        import ctypes.wintypes as wt
        user32 = ctypes.windll.user32
        want = {int(h) for h in cmd.get("hwnds") or [] if str(h).isdigit()}
        game_h = GAME_HWND[0] or 0
        get_ex = getattr(user32, "GetWindowLongPtrW", user32.GetWindowLongW)
        get_ex.restype = ctypes.c_ssize_t
        get_ex.argtypes = [wt.HWND, ctypes.c_int]

        @ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
        def each(h, _l):
            v = h or 0
            if v in want:
                order.append(str(v))
                if get_ex(h, -20) & 0x8:
                    top.append(str(v))
            elif game_h and v == game_h:
                order.append("game")
            return True

        user32.EnumWindows(each, 0)
    except (OSError, AttributeError, ValueError):
        pass
    emit({"type": "zorder", "id": cmd.get("id"), "order": order, "topmost": top})


def watch_game_window(owner_pid, period=0.25):
    """Report where the game's client area is and whether it is in front, so
    the overlay can sit on it. Physical pixels (per-monitor DPI aware);
    Electron converts to DIPs. Read-only window queries."""
    import ctypes
    import ctypes.wintypes as wt
    user32 = ctypes.windll.user32
    try:
        user32.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    except (AttributeError, OSError):
        pass
    enum_proto = ctypes.WINFUNCTYPE(ctypes.c_bool, wt.HWND, wt.LPARAM)
    hwnd = [None]

    def find():
        found = []

        def cb(h, _):
            n = user32.GetWindowTextLengthW(h)
            if n == len(GAME_TITLE) and user32.IsWindowVisible(h):
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(h, buf, n + 1)
                if buf.value == GAME_TITLE:
                    found.append(h)
                    return False
            return True
        user32.EnumWindows(enum_proto(cb), 0)
        return found[0] if found else None

    user32.GetAsyncKeyState.restype = ctypes.c_short
    keys_last = [None]
    keys_tick = [0]
    last = None
    while True:
        watching = KEYS_WATCH.is_set()
        if watching:
            # a drag: the left button and Esc as Windows has them (no window messages), 50 ms apart, then the window
            for _ in range(5):
                k = {"type": "keys", "lb": bool(user32.GetAsyncKeyState(0x01) & 0x8000),
                     "esc": bool(user32.GetAsyncKeyState(0x1B) & 0x8000)}
                if k != keys_last[0] or keys_tick[0] % 10 == 0:
                    emit(k)
                    keys_last[0] = k
                keys_tick[0] += 1
                time.sleep(0.05)
        else:
            keys_last[0] = None
            keys_tick[0] = 0
        if not hwnd[0] or not user32.IsWindow(hwnd[0]):
            hwnd[0] = find()
        h = hwnd[0]
        GAME_HWND[0] = h
        if h:
            rc = wt.RECT()
            user32.GetClientRect(h, ctypes.byref(rc))
            pt = wt.POINT(0, 0)
            user32.ClientToScreen(h, ctypes.byref(pt))
            fg = user32.GetForegroundWindow()
            pid = wt.DWORD()
            user32.GetWindowThreadProcessId(fg, ctypes.byref(pid))
            front = "game" if fg == h else ("self" if owner_pid and pid.value == owner_pid else "other")
            state = {"type": "gamewin", "found": True, "rect": [pt.x, pt.y, rc.right, rc.bottom],
                     "minimized": bool(user32.IsIconic(h)), "front": front}
        else:
            state = {"type": "gamewin", "found": False}
        GAME.update(found=state["found"], minimized=bool(state.get("minimized")))   # the bag-weight watch looks here
        if state != last:
            emit(state)
            last = state
        if not watching:
            time.sleep(period if h else 2.0)


def watch_files(period=0.5):
    """widget.py writes the record or a notice while an agent works with the
    user; show either within a second instead of at the next game poll."""
    def mtime(p):
        try:
            return os.stat(p).st_mtime_ns
        except OSError:
            return None
    def size(p):
        try:
            return os.stat(p).st_size
        except OSError:
            return 0
    watched = (ws.PATH, catalog.PATH)       # the record, and the item catalog (widget.py catalog)
    last = {p: mtime(p) for p in watched}
    offset = size(NOTIFY)          # notices from before the overlay started are not replayed
    while True:
        time.sleep(period)
        for p in watched:
            m = mtime(p)
            if m != last[p]:
                last[p] = m
                COMMANDS.put({"cmd": "redraw"})
        n = size(NOTIFY)
        if n < offset:             # the queue file was cleared
            offset = 0
        if n > offset:
            try:
                with open(NOTIFY, "rb") as fh:
                    fh.seek(offset)
                    chunk = fh.read(n - offset)
            except OSError:
                continue
            end = chunk.rfind(b"\n") + 1          # only whole lines; the rest next time
            offset += end
            for line in chunk[:end].decode("utf-8", "replace").splitlines():
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(msg, dict) and msg.get("text"):
                    # straight out, not through the main loop - that may be busy in a game read
                    emit({"type": "notify", "text": msg["text"], "level": msg.get("level", "info"),
                          "sec": msg.get("sec"), "by": msg.get("by")})


def stdin_reader():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(cmd, dict) and cmd.get("cmd") == "keys":     # at once, not behind a game call in the queue
            (KEYS_WATCH.set if cmd.get("on") else KEYS_WATCH.clear)()
            continue
        if isinstance(cmd, dict) and cmd.get("cmd") == "front":    # (the same: at once)
            game_to_front()
            continue
        if isinstance(cmd, dict) and cmd.get("cmd") == "zorder":   # (the same: at once - the 2 s raise waits on it)
            zorder(cmd)
            continue
        if isinstance(cmd, dict) and cmd.get("cmd") == "cli":      # ☰ → 커넥터 위치 지정… (None = none)
            game.pick(cmd.get("path") or None)
            cmd = {"cmd": "refresh"}
        elif isinstance(cmd, dict) and cmd.get("cmd") == "cli-forget":   # the game window appeared: look again now
            game.forget()
            continue
        COMMANDS.put(cmd)
    COMMANDS.put({"cmd": "quit"})   # the window went away


RECORD_CMDS = ("report", "rename", "confirm", "merge", "auto-undo", "crafted-add")


def record_cmd(cmd, key):
    """report / rename / confirm / merge / auto-undo (되돌리기 on an automatic check) on the record, and
    crafted-add (직접 만든 수: equipment made in the game's own UI, +n / −n on this week's crafts - no wings, no
    game call, any character) - no game reads. -> the key after it (a merge may move it)."""
    kind = cmd.get("cmd")
    record = ws.load()
    if kind == "crafted-add":
        try:
            n = int(cmd.get("n"))
        except (TypeError, ValueError):
            return key
        if n and cmd.get("key") in record["chars"] and cmd.get("item") in ALL_ITEMS:
            ws.crafted_add(record.get("week"), cmd["key"], cmd["item"], n, "손 입력")
        return key
    if kind == "report":
        if not (key and cmd.get("item") in ALL_ITEMS):
            return key
        ws.record_report(record, key, cmd["item"], int(cmd.get("delta", 1)))
    elif kind == "auto-undo":
        try:
            eid = int(cmd.get("id"))
        except (TypeError, ValueError):
            return key
        if not autocheck.undo(record, eid):
            return key
    elif kind == "rename":
        ws.rename(record, cmd.get("key"), cmd.get("name") or "")
    elif kind == "confirm":
        ws.confirm(record, cmd.get("key"))
    elif kind == "merge":
        ws.merge(record, cmd.get("src"), cmd.get("dst"))
        if key == cmd.get("src"):
            key = cmd.get("dst")
    else:
        return key
    ws.save(record, "widget")
    return key


# ------------------------------------------------------------- the game's week

def roll_week(record, now=None):
    """The game's week turned over (Monday 06:00 KST - ws.roll_week_if_due, the rule the workspace's tools use too):
    the record starts it (counts to 0, saved at once, logged as a hand fix by "주 자동 넘김" - widget.py undo takes it
    back) and a toast says so. Off meanwhile: caught up once at the next look. -> the new week, or None.
    Quests started (a scroll used) and not reported go with the old week - the game drops them (user 2026-11-29):
    kept as "lost" in the log entry, and said. Scrolls left in the bag carry over (ws.new_week: carried)."""
    before = ws.snapshot(record)
    lost = ws.unreported_used(record)
    week = ws.roll_week_if_due(record, now)
    if not week:
        return None
    ws.save(record, "주 자동 넘김")
    names = {k: (record["chars"].get(k) or {}).get("name") or k for k, _ in lost}
    ws.log_edit(before, record, "주 자동 넘김", "new-week", week=week, previous=before.get("week"),
                lost=[[names[k], item] for k, item in lost])
    carried = sum(1 for c in record["chars"].values() for r in (c.get("items") or {}).values() if r.get("carried"))
    text = "새 주 시작 (%s) — 구매·사용·보고를 0으로" % week[5:]
    if lost:
        text += " · 지난주 미보고 %d건은 사라짐" % len(lost)
    if carried:
        text += " · 남은 스크롤은 이월"
    emit({"type": "notify", "text": text, "level": "warn" if lost else "info", "by": "위젯"})
    return week


def at_risk(record, key, now=None):
    """In the hours before the weekly reset: quests started and not reported, which the game will drop - per
    character, and the logged-in one's (the overlay's line and its one toast). None when the reset is not near."""
    if not ws.reset_soon(now):
        return None
    t = time.time() if now is None else now
    items = {}
    for k, item in ws.unreported_used(record):
        items.setdefault(k, []).append(item)
    if not items:
        return None
    nxt = ws.week_start(t + 6 * 3600)
    return {"reset": nxt, "hours": round((datetime.datetime.strptime(nxt + " 06:00", "%Y-%m-%d %H:%M").replace(tzinfo=ws.KST).timestamp() - t) / 3600, 1),
            "chars": items, "mine": items.get(key, []), "count": sum(len(v) for v in items.values())}


# ------------------------------------------------------------- 게임 내 지시

QUEUE = {}            # the altering queue per facility (read_works -> orders.read_queue)
ORDER = {"order": None, "busy": False, "last": None, "limits": {}}    # the order being carried out (one at a time); limits: what the facilities took, per item (this run)
ORDER_CMDS = ("order-plan", "order-run", "order-stop")


def order_cmd(cmd, key, recipes):
    """order-plan / order-run / order-stop. The game is worked on threads of their own - a craft blocks
    for minutes - and their events go out as they come. Nothing acts without the consent edition:
    game.order checks it again on every call."""
    kind = cmd.get("cmd")
    if kind == "order-stop":
        o = ORDER["order"]
        if o is not None:
            threading.Thread(target=o.stop, daemon=True).start()
        elif ORDER["busy"]:
            ORDER["stop_asked"] = True         # still reading its plan: it does not start
        return
    item, consent = cmd.get("item"), cmd.get("consent")
    # what: "item" (a delivery item's row - its quests) | "alter" (가공 on a material row) | "mat-craft" (a shared
    # product's craft on a material row); want: "one" | "max" for the material rows (user 2026-11-29)
    what = cmd.get("what") or "item"
    want = cmd.get("want") if cmd.get("want") in ("one", "max") else "one"
    okind = {"alter": "alter", "gather": "gather"}.get(what, "craft")
    if type(consent) is int:
        consent = {"craft": consent}
    consent = consent if isinstance(consent, dict) else {}
    label = {"alter": "가공", "gather": "채집"}.get(what, "제작")
    other = driver.holder()
    other = other if other and other.get("by") != DRIVER_ME else None
    refuse = None
    if type(consent.get(okind)) is not int or consent.get(okind) != game.EDITIONS[okind]:
        refuse = "정령의 날개 소모 기능에 동의하지 않았습니다"
    elif what == "item" and item not in ALL_ITEMS:
        refuse = "목록에 없는 품목"
    elif what == "alter" and item not in catalog.alter_recipes():
        refuse = "가공 레시피를 모르는 재료"
    elif what == "mat-craft" and item not in SHARED:
        refuse = "재료 목록에서 만들 수 있는 공용 품목이 아님"
    elif what not in ("item", "alter", "mat-craft", "gather"):
        refuse = "모르는 지시"
    elif ORDER["busy"]:
        refuse = "다른 작업이 진행 중입니다"
    elif other:
        refuse = "다른 작업 진행 중 — %s" % (other.get("what") or other.get("by"))
    elif not key:
        refuse = "접속 캐릭터를 확인하는 중입니다"
    elif kind == "order-run" and cmd.get("key") != key:
        refuse = "접속 캐릭터가 바뀌었습니다"
    if refuse:
        if kind == "order-plan":
            emit({"type": "order-plan", "seq": cmd.get("seq"), "plan": {"ok": False, "item": item, "why": refuse}})
        else:
            emit({"type": "order", "phase": "done", "item": item, "runs": 0, "of": 0, "ok": False, "stop": "refused",
                  "reason": refuse, "text": "%s 안 함 · %s" % (label, refuse)})
        return

    def fresh_plan():
        try:
            if what == "gather":
                return gather.plan(item, key, call, catalog.load())
            if what == "alter":
                return orders.plan_alter(item, key, ws.load(), want)
            if what == "mat-craft":
                return orders.plan_mat_craft(item, key, ws.load(), want, limit=ORDER["limits"].get(item))
            return orders.plan(item, key, ws.load(), recipes, read_quests, PER_WEEK, limit=ORDER["limits"].get(item))
        except MMError as exc:
            return {"ok": False, "item": item, "why": "게임 설정에서 AI 커넥터를 켜 주세요" if exc.closed() else "게임과의 연결이 끊겼습니다"}
        except GameError as exc:
            return {"ok": False, "item": item, "why": "게임이 조회를 거절함 — %s" % exc}

    def plan_job():
        emit({"type": "order-plan", "seq": cmd.get("seq"), "plan": fresh_plan()})

    def run_job():
        stop_beat = threading.Event()          # the flag's heartbeat while the order runs (driver.BEAT)
        try:
            p = fresh_plan()                   # what the card said may have changed since: read again
            count = int(cmd.get("crafts") or 0)
            n_key = "n" if what in ("alter", "gather") else "crafts"
            if p.get("ok") and count > 0:
                p[n_key] = min(p[n_key], count)
            if ORDER.pop("stop_asked", False):
                p = {"ok": False, "why": "멈춤을 누름"}
            if not p.get("ok") or count <= 0 or not p.get(n_key):
                why = p.get("why") or "%s할 것이 없음" % label
                emit({"type": "order", "phase": "done", "item": item, "runs": 0, "of": 0, "ok": False,
                      "stop": "refused", "reason": why, "text": "%s 안 함 · %s" % (label, why)})
                return
            # only this kind's (crafting's as the bare edition, as before): game.order checks it on every call
            act_consent = consent[okind] if okind == "craft" else {okind: consent[okind]}
            # the shared flag first: an agent's task that took the character meanwhile wins, this one does not start
            ok, holder = driver.acquire(DRIVER_ME, "위젯 %s · %s" % (label, item), kind=okind, item=item)
            if not ok:
                why = "다른 작업 진행 중 — %s" % ((holder or {}).get("what") or (holder or {}).get("by") or "?")
                emit({"type": "order", "phase": "done", "item": item, "runs": 0, "of": 0, "ok": False,
                      "stop": "refused", "reason": why, "text": "%s 안 함 · %s" % (label, why)})
                return
            threading.Thread(target=lambda: [driver.beat(DRIVER_ME) for _ in iter(lambda: stop_beat.wait(driver.BEAT), True)],
                             daemon=True).start()
            if what == "gather":
                o = gather.GatherOrder(p, act_consent, emit=emit)
            elif what == "alter":
                o = orders.AlterOrder(p, act_consent, emit=emit, week=ws.load().get("week"))
            else:
                o = orders.Order(p, act_consent, emit=emit, week=ws.load().get("week"))
            ORDER["order"] = o
            ORDER["last"] = o.run()
            known = ORDER["limits"].setdefault(item, {})     # the menu's −5 / −10 / −5~ from now on
            if o.learned.get("max"):
                known["max"] = o.learned["max"]
            if o.learned.get("ok"):
                known["ok"] = max(known.get("ok", 0), o.learned["ok"])
        finally:
            ORDER["order"] = None
            ORDER["busy"] = False
            stop_beat.set()
            driver.release(DRIVER_ME)           # (only ours - nothing if it was never taken)
            COMMANDS.put({"cmd": "reread"})    # the bag, the stock and the wings now

    if kind == "order-run":
        ORDER["busy"] = True
        ORDER.pop("stop_asked", None)
        threading.Thread(target=run_job, daemon=True).start()
    else:
        threading.Thread(target=plan_job, daemon=True).start()


DRIVER_ME = "widget"       # the overlay's name on the shared flag (driver.py)


def gather_offers(snap, gatherable, bag_now, connector, busy):
    """채집 100 on the material rows (gather.offer): into snap["mat_orders"][name]["gather"] for every name the 창고 /
    계정 재료 tabs show - a gatherable one, or a byproduct-only one (greyed, where it comes from)."""
    names = {r["name"] for r in ((snap.get("store") or {}).get("rows") or [])}
    am = snap.get("all_materials") or {}
    names |= {r["name"] for r in am.get("rows") or []}
    cat = catalog.load()
    mo = snap.setdefault("mat_orders", {})
    for n in sorted(names):
        g = gather.offer(n, gatherable, cat, bag_now, connector, busy)
        if g:
            mo.setdefault(n, {})["gather"] = g


def mat_orders(snap, recipes, stock):
    """A material row's right-click (창고 · 계정 재료 tabs): {name: {"alter": orders.alter_offer, "craft": orders.craft_offer}}
    for every name those tabs show - from what is already read (stock = bag + storages; the queue from read_works)."""
    names = {r["name"] for r in ((snap.get("store") or {}).get("rows") or [])}
    am = snap.get("all_materials") or {}
    names |= {r["name"] for r in am.get("rows") or []} | {p["item"] for p in am.get("pooled") or []}
    out = {}
    for n in sorted(names):
        a = orders.alter_offer(n, stock or {}, QUEUE)
        c = orders.craft_offer(n, (recipes or {}).get(n), stock or {}, ORDER["limits"].get(n)) if n in SHARED else None
        if a or c:
            out[n] = {"alter": a, "craft": c}
    return out


def order_state():
    """The running order for the snapshot (the row's badge, the ☰ line) - None when none."""
    o = ORDER["order"]
    return dict(o.state) if o is not None else None


def adopt():
    """1.14.0, once (user 2026-12-01): the records into the app's own data - from where 1.13 and before kept them (the
    folder data-dir.txt pointed at, or the program's data/). main.js passes the candidates (MOBINGI_WIDGET_OLD: {sources,
    pointer}) only for an installed copy; told to the app log."""
    try:
        old = json.loads(os.environ.get("MOBINGI_WIDGET_OLD") or "null")
    except ValueError:
        old = None
    if not isinstance(old, dict):
        return
    sources = [s for s in old.get("sources") or [] if isinstance(s, str)]
    pointer = old.get("pointer") if isinstance(old.get("pointer"), str) else None
    if pointer:
        try:
            with open(pointer, encoding="utf-8-sig") as fh:
                sources.insert(0, fh.readline().strip())
        except OSError:
            pointer = None
    try:
        r = paths.adopt_old(paths.data_dir(), sources, pointer=pointer)
    except OSError as e:
        emit({"type": "adopted", "ok": False, "why": str(e)})
        return
    if r:
        emit({"type": "adopted", "ok": True, "from": r["from"], "to": r["to"], "files": r["files"], "kept": r["kept"], "pointer": r["pointer"]})


def main():
    game.use_utf8_stdout()
    adopt()                              # (before the record is read)
    threading.Thread(target=stdin_reader, daemon=True).start()
    owner = int(sys.argv[sys.argv.index("--owner-pid") + 1]) if "--owner-pid" in sys.argv else 0
    if os.name == "nt":
        threading.Thread(target=watch_game_window, args=(owner,), daemon=True).start()
    threading.Thread(target=watch_files, daemon=True).start()

    due = {k: 0 for k in EVERY}
    cache = {"recipes": {}, "stock": {}, "scrolls": {}, "account": {}, "quests": {}, "skills": {}, "wings": None, "works": None}
    record = ws.load()
    if not os.path.exists(ws.PATH):
        ws.save(record, "widget (첫 실행)")
    tracker = ExpTracker(record.get("week"))
    wings = WingsTracker()
    tl = timeline.Timeline()       # char_timeline.jsonl: the logged-in character over time (the 기록 tab)
    key = record.get("current")
    fp = None
    pending_fp = None              # an unknown fingerprint seen once, waiting for a second identical read
    seen_ready = set()
    failures = 0
    last_saved = 0.0
    paused = False                 # {"cmd": "pause"}: hidden for want of a game window - no game reads
    connector = None               # ok | off (exit 5) - from the reads made anyway, never asked for on its own
    autoc = autocheck.AutoCheck()  # 보고 자동 체크: the baseline between looks
    warned = {}                    # the week the "사라지는 퀘스트" toast was given (once a week, this run)
    armed = False                  # something is ready to report: look every EXP_EVERY s
    due["exp"] = 0
    cache["stock_at"] = None
    cache["places"] = {}           # {Location: {name: n}} of the last stock read (the 창고 tab)
    # the bag-weight watch (WEIGHT_EVERY): the last weight seen and whose; quiet = the overlay is out of sight
    due["weight"] = 0
    bag = {"w": None, "key": None, "stock_at": 0.0}
    quiet = False

    def watching():
        """Look at the bag's weight now and then? Only with the overlay in sight, the game window up and the connector
        open, for a known character (a weight before then is nobody's)."""
        return (not quiet and connector == "ok" and bool(key and fp)
                and GAME["found"] is not False and not GAME["minimized"])

    def saw_weight(w, now, baseline=False):
        """A bag weight read (get_inventory, or any get_my_info on the way - one read serves both). Changed since the
        last one of this character: the stock is read now, STOCK_GAP after the last stock read at the soonest."""
        if w is None:
            return
        due["weight"] = now + WEIGHT_EVERY
        if not baseline and bag["w"] is not None and bag["key"] == key and abs(w - bag["w"]) > 1e-6:
            due["stock"] = min(due["stock"], max(now, bag["stock_at"] + STOCK_GAP))
        bag["w"], bag["key"] = w, key

    def look(skills):
        """보고 자동 체크 on a reading of the logged-in character's skills (autocheck.py). -> the record changed?
        Only while the connector is open, for a confirmed character, with a stock read of the same chain."""
        if not (key and fp and connector == "ok" and not record["chars"].get(key, {}).get("provisional")):
            autoc.reset("not now")
            return False
        read = {}

        def stock_now():
            pl = {}
            s, sc, acc = read_stock(pl)
            read.update(s=s, sc=sc, acc=acc, pl=pl)
            return s
        events, _ = autoc.look(time.time(), wings.day(time.time()), key, skills, record, cache["quests"],
                               ws.crafted_load(record.get("week")), cache["recipes"], PER_WEEK,
                               cache["stock"], cache["stock_at"], stock_now)
        if read:
            cache["stock"], cache["scrolls"], cache["account"], cache["stock_at"] = read["s"], read["sc"], read["acc"], time.time()
            cache["places"] = read["pl"]
        if autoc.started():
            due["stock"] = 0           # a new chain: its own stock to compare with, now
        changed = False
        for ev in events:
            if ev["type"] == "auto-report":
                ev["id"] = autocheck.record_report(record, key, ev["item"], ev["rise"])
                ev["char"] = record["chars"][key].get("name") or key
                changed = True
            emit(ev)
        return changed

    while True:
        if paused:
            # Nothing to read: wait for a command. refresh / recipes / redraw wait for resume, which reads
            # everything at once; what needs no game (a toast, the record, the wings day) is done now.
            cmd = COMMANDS.get()
            kind = cmd.get("cmd")
            if kind == "quit":
                tl.mark(None)
                return 0
            if kind == "resume":
                paused = False
                autoc.reset("paused")        # nothing was looked at meanwhile
                for k in ("fast", "stock", "works"):
                    due[k] = 0
            elif kind == "notify":
                emit({"type": "notify", "text": cmd.get("text"), "level": cmd.get("level", "info"),
                      "sec": cmd.get("sec"), "by": cmd.get("by")})
            elif kind == "store-bought":
                STORE["bought"] = {i for i in (cmd.get("items") or []) if i in AUCTION}
            elif kind == "wings_reset":
                wings.set_reset(cmd.get("value"))
            elif kind == "quiet":
                quiet = bool(cmd.get("on"))
            elif kind in RECORD_CMDS:
                key = record_cmd(cmd, key)
            elif kind in ORDER_CMDS:
                order_cmd(cmd, key, cache["recipes"])
            continue
        now = time.time()
        status, message = "ok", ""
        dirty = False
        record = ws.load()        # the crafting session writes this file too
        if roll_week(record):     # Monday 06:00 KST passed (or passed while nothing ran): a new week
            autoc.reset("week")   # (an order running keeps the week it began in - Order.week)
            seen_ready = set()
        try:
            if refresh_catalog():           # items changed: read their recipes again
                due["recipes"] = 0
        except (OSError, ValueError) as exc:
            emit({"type": "status", "status": "offline", "message": "catalog.json: %s" % exc})
        try:
            if now >= due["recipes"]:
                emit({"type": "status", "status": "loading", "message": "레시피 읽는 중"})
                cache["recipes"] = read_recipes()
                cache["gatherable"] = gather.gatherable(call)     # {name: ToolOk} - the 채집 100 menu lines (free)
                due["recipes"] = now + EVERY["recipes"]
            if now >= due["fast"]:
                info = read_info()
                new_fp = ws.fingerprint(info)
                if new_fp:                    # None while a character switch is loading
                    if not same_char(new_fp, fp):
                        due["stock"] = 0    # another character: its bag and wings now
                        seen_ready = set()
                    # A known character is taken at once. An unknown fingerprint has to be read
                    # the same twice in a row (one poll apart) before it becomes a character -
                    # one odd read while loading made a phantom (2026-11-27). Until then nothing
                    # is recorded for anyone: key = None.
                    known = ws.match(record, new_fp)
                    if known is not None or same_char(new_fp, pending_fp):
                        pending_fp = None
                        fp = new_fp
                        new_key = ws.identify(record, fp)
                    else:
                        pending_fp = new_fp
                        fp, new_key = None, None
                    if new_key != key:
                        if new_key:
                            emit({"type": "char", "key": new_key})
                        dirty = True
                    key = new_key
                    tl.mark(key, now)                      # (None: a character still to be confirmed)
                    saw_weight(info_weight(info), now)      # (this read's bag weight: no get_inventory for a while)
                cache["skills"] = {s.get("DisplayName"): s for s in info.get("LivingSkills", []) or []}
                cache["quests"] = read_quests()
                # tracker evidence of a bought+used scroll: not for a character still to be confirmed
                if key and fp and not record["chars"].get(key, {}).get("provisional"):
                    if ws.observe(record, key, None, [i for i in cache["quests"] if i in ALL_ITEMS]):
                        dirty = True
                if new_fp and same_char(new_fp, fp):       # (a loading frame's skills are not a reading)
                    if look(cache["skills"]):
                        dirty = True
                else:
                    autoc.reset("loading")
                due["fast"] = now + (10 if pending_fp else EVERY["fast"])   # an unconfirmed character: look again soon
                due["exp"] = now + EXP_EVERY
            elif armed and now >= due["exp"]:
                # 보고 자동 체크: something is ready - look at the skills between the usual reads (get_my_info only)
                info = read_info()
                new_fp = ws.fingerprint(info)
                if new_fp and same_char(new_fp, fp):
                    saw_weight(info_weight(info), now)
                    if look({s.get("DisplayName"): s for s in info.get("LivingSkills", []) or []}):
                        dirty = True
                else:
                    autoc.reset("char")
                due["exp"] = now + EXP_EVERY
            if watching() and now >= due["weight"] and now < due["stock"]:
                # the bag's weight alone (a stock read due anyway reads it too): changed -> the stock now
                saw_weight(read_weight(), now)
            if now >= due["stock"]:
                # Bag + storages and the wings balance, between two fingerprint reads:
                # both are per character, so they count only if one character was on
                # throughout. One bracket for both keeps the calls per minute down.
                bag["stock_at"] = now
                info_b = read_info()
                before = ws.fingerprint(info_b)
                places = {}
                stock, scrolls, account = read_stock(places)
                balance = read_wings()
                works = read_works() if now >= due["works"] else None   # the altering queue, every 5 min
                info_a = read_info(fresh=True)     # (a new one: a character switched meanwhile shows)
                after = ws.fingerprint(info_a)
                if same_char(before, after):
                    cache["stock"], cache["scrolls"], cache["account"] = stock, scrolls, account
                    cache["stock_at"] = time.time()
                    cache["places"] = places          # the 창고 tab: bag · character storage · account storage
                    if key and same_char(after, fp):
                        if ws.observe(record, key, scrolls):
                            dirty = True
                        if remember_holdings(record, key, stock, account, cache["recipes"]):
                            dirty = True
                        if balance is not None:
                            cache["wings"] = balance
                            wings.observe(key, balance, time.time())
                        if works is not None:
                            cache["works"] = works
                            c = record["chars"].get(key)
                            if c is not None and c.get("incoming") != works:
                                c["incoming"] = works        # what this character's altering will bring
                                c["incoming_at"] = time.strftime("%Y-%m-%d %H:%M:%S")
                                dirty = True
                            due["works"] = now + EVERY["works"]
                    due["stock"] = now + EVERY["stock"]
                    if key and same_char(after, fp):
                        saw_weight(info_weight(info_b), now, baseline=True)   # the weight this stock goes with
                        saw_weight(info_weight(info_a), now)                  # moved while it was read: again soon
                else:
                    due["stock"] = now + 5    # switching right now - read again shortly
            failures = 0
            connector = "ok"
        except (MMError, GameError) as exc:
            if isinstance(exc, MMError) and exc.closed():
                connector = "off"     # exit 5: the AI connector is closed (off in the game's settings - it turns itself off after a week unused - or no game)
                autoc.reset("connector")     # reopened later: what happened meanwhile is not judged
            elif isinstance(exc, MMError) and exc.missing():
                connector = "noexe"   # MabinogiMobile_CLI.exe not found anywhere (☰ → 커넥터 위치 지정…)
                autoc.reset("connector")
            failures += 1
            status = "offline" if failures > 1 else "retry"   # one blip right after a report is normal
            message = str(exc)[:160]
            for k in ("fast", "stock"):
                due[k] = min(due[k], time.time() + 10)

        learned = {k: q["goal"] for k, q in cache["quests"].items()
                   if k in ALL_ITEMS and q["goal"] and record["goals"].get(k) != q["goal"]}
        if learned:          # the tracker is the only place a quest's Goal can be read
            record["goals"].update(learned)
            dirty = True
        if dirty or time.time() - last_saved > 300:     # last_seen refresh at most every 5 min
            ws.save(record, "widget")
            last_saved = time.time()

        if record.get("week") != tracker.data.get("week"):
            tracker = ExpTracker(record.get("week"))
        if cache["skills"]:
            tracker.update(cache["skills"])
            tracker.save()

        ready_now = {k for k, q in cache["quests"].items() if q["ready"]}
        for item in seen_ready - set(cache["quests"]):
            emit({"type": "maybe_report", "item": item})    # was ready, now gone from the tracker
        seen_ready = ready_now

        snap = build(record, key, cache["recipes"], cache["stock"], cache["scrolls"],
                     cache["quests"], cache["skills"], tracker, cache["account"], ws.crafted_load(record.get("week")))
        snap["all_materials"] = all_materials(record, key, cache["recipes"], cache["stock"], cache["account"], cache["works"],
                                              cache.get("places"))
        snap["store"] = store_view(record, key, cache["recipes"], cache["stock"], cache["account"], cache["places"])
        snap["mat_orders"] = mat_orders(snap, cache["recipes"], cache["stock"])
        # the shared flag: someone else (an agent's task) driving the character - every order menu greys
        held_by = driver.holder()
        snap["driver"] = ({k: held_by.get(k) for k in ("by", "what", "since")}
                          if held_by and held_by.get("by") != DRIVER_ME else None)
        busy = ("%s %s" % (ORDER["order"].state.get("item", ""), "진행 중") if ORDER.get("order") else None) \
            or (snap["driver"] or {}).get("what")
        gather_offers(snap, cache.get("gatherable") or {}, (bag["w"] or 0, (fp or {}).get("weight") or 0), connector, busy)
        snap["wings"] = cache["wings"]
        snap["wings_daily"] = wings.summary(record, key, time.time())
        snap["runs"], snap["wings_spent_today"] = recent_runs(tl=tl, record=record)
        snap["status"], snap["message"] = status, message
        snap["connector"] = connector
        snap["order"] = order_state()
        # before the weekly reset: started, unreported quests the game will drop - one toast a week (this run)
        snap["at_risk"] = at_risk(record, key)
        if snap["at_risk"] and warned.get("week") != record.get("week"):
            warned["week"] = record.get("week")
            r = snap["at_risk"]
            mine = "" if not r["mine"] else " — " + ", ".join(r["mine"][:3]) + (" 외" if len(r["mine"]) > 3 else "")
            emit({"type": "notify", "level": "warn", "by": "위젯",
                  "text": "월 06:00에 사라지는 퀘스트 %d건 (보고 전)%s" % (r["count"], mine)})
        emit(snap)

        # 보고 자동 체크: look more often only while this character has something it could report now
        armed = bool(key and fp and connector == "ok" and autocheck.ready_items(
            record, key, cache["quests"], cache["stock"], ws.crafted_load(record.get("week")), PER_WEEK))
        wait = max(MIN_WAIT, min(due["fast"], due["stock"], due["exp"] if armed else float("inf"),
                            due["weight"] if watching() else float("inf")) - time.time())
        try:
            cmd = COMMANDS.get(timeout=wait)
        except queue.Empty:
            continue
        kind = cmd.get("cmd")
        if kind == "quit":
            tl.mark(None)
            return 0
        if kind == "pause":
            paused = True
            tl.mark(None)                     # not looking: nobody known from here
            continue
        if kind in ("redraw", "resume"):      # the record changed on disk: redraw from it, no game reads
            continue
        if kind == "notify":
            emit({"type": "notify", "text": cmd.get("text"), "level": cmd.get("level", "info"),
                  "sec": cmd.get("sec"), "by": cmd.get("by")})
            continue
        if kind == "store-bought":            # 창고 tab: bought at the auction (the overlay keeps the choice)
            STORE["bought"] = {i for i in (cmd.get("items") or []) if i in AUCTION}
            continue
        if kind == "wings_reset":             # ☰: the game's daily reset time ("06:00"; None = midnight)
            wings.set_reset(cmd.get("value"))
            continue
        if kind == "quiet":                   # the overlay out of sight (or back): no bag-weight watch meanwhile
            quiet = bool(cmd.get("on"))
            continue
        if kind == "stock":                   # the panel opened, 창고 / 재료 tab: the stock now (STOCK_GAP kept)
            due["stock"] = min(due["stock"], max(time.time(), bag["stock_at"] + STOCK_GAP))
            continue
        if kind in ("refresh", "recipes", "reread"):
            if kind == "refresh":             # ☰ 지금 새로고침: the snapshot after this answers it
                emit({"type": "refresh-start"})
            for k in ("fast", "stock", "works"):
                due[k] = 0                    # (reread: an order ended - the bag, stock and wings now)
            if kind == "recipes":
                due["recipes"] = 0
            continue
        if kind in RECORD_CMDS:
            key = record_cmd(cmd, key)
        elif kind in ORDER_CMDS:
            order_cmd(cmd, key, cache["recipes"])


if __name__ == "__main__":
    sys.exit(main())
