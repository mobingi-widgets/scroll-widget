# -*- coding: utf-8 -*-
"""gather - 채집 100 from a material row (user 2026-11-29: the 창고 / 계정 재료 rows' right-click): one execute_gathering -
the character walks to the nearest spot for the item and gathers up to 100 of it (정령의 날개 5 a call) - watched while
it runs, as tools/tasks/gather.py's guarded gather does:
- the wrong spot: an item the catalog says must not come with this one (gather_forbid - e.g. 조개 at a beach spot)
  rising -> stop_action at once, said;
- the bag past BAG_LIMIT of its maximum (88 %) -> stop_action;
- 멈춤 (stop()) -> stop_action;
- a fishing-only item (the call answers result: started - auto fishing never ends by itself) -> stop_action at once;
  the catalog's fishing_only list keeps it off the menu in the first place.
- blocked: as orders.py - kind=continuous_run_limit is the game's hourly AI-run check: wait for the user's own click,
  try every 10 s (a retry refused at once is free), never worked around; loading soon; others 10 s, an hour at most;
  billed and nothing gained: not retried.
The result: what was gained of the item, what came with it (byproducts: 돌멩이 ...), the wings measured before and
after. Reads through `read` (game.call - free), the calls through `act` (game.order), both passed in for tests."""
from __future__ import annotations

import threading
import time

import orders
from game import MMError, WING
from orders import held, bag, wings, fresh, POPUP, LOADING, POPUP_RETRY, LOADING_RETRY, BLOCKED_RETRY, BLOCKED_GIVE_UP

TARGET = 100                  # the game's cap per call
BAG_LIMIT = 0.88              # of the bag's maximum weight: stop past it (and not start)
WATCH_EVERY = 5               # s between looks at the bag and the forbidden items while the call runs
STRAY_TOLERANCE = 3           # a forbidden item this many up = the wrong spot, not noise (tools/tasks/gather.py measured it)
MAX_CALLS = 30                # retries of any kind (blocked ones included) - a guard

STOP_TEXT = {**orders.STOP_TEXT, "stray": "엉뚱한 채집처", "heavy": "가방 무게 %d%% 넘음" % round(BAG_LIMIT * 100),
             "fishing": "낚시 전용이라 멈춤", "tool_missing": "도구 없음", "tool_broken": "도구가 부서짐", "no_route": "갈 수 없는 곳",
             "insufficient_living_skill_level": "생활 스킬 레벨 부족", "not_found": "채집할 수 없는 품목",
             "required_consumable_missing": "필요한 소모품 없음", "interrupted_by_attack": "공격을 받아 멈춤", "timeout": "시간 초과", "calls": "시도 횟수 상한"}


class GatherOrder:
    """p: {item, key, forbid: [names]}. run() blocks (feed.py gives it a thread); stop() may come from another one.
    emit(event) gets {"type": "order", "kind": "gather", "phase": start | progress | wait | done, ...}."""

    def __init__(self, p, consent, emit, read=None, act=None, wait=None, watch_every=WATCH_EVERY):
        import game
        self.p, self.consent, self.emit = p, consent, emit
        self.read, self.act = read or game.call, act or game.order
        self.stopping = threading.Event()
        self.wait = wait or self.stopping.wait
        self.watch_every = watch_every
        self.state = {"kind": "gather", "item": p["item"], "phase": "start", "gained": 0, "of": TARGET, "text": ""}
        self.learned = {}            # (feed.run_job reads it for crafting's facility ceilings: nothing here)

    def stop(self):
        self.stopping.set()
        return self._halt()

    def _halt(self):
        try:
            return self.act("stop_action", None, consent=self.consent)
        except (MMError, PermissionError) as exc:
            return {"error": "unsent", "message": str(exc)}

    def _say(self, phase, **kw):
        self.state.update(phase=phase, **kw)
        ev = {"type": "order", **self.state}
        self.emit(ev)
        return ev

    def _call(self, item, forbid):
        """One execute_gathering, watched -> (body, why it was stopped from here or None)."""
        box = {}

        def work():
            try:
                box["body"] = self.act("execute_gathering", {"displayName": item}, consent=self.consent)
            except MMError as exc:
                box["error"] = exc
        base = held(self.read, set(forbid)) if forbid else {}
        worker = threading.Thread(target=work, daemon=True)
        worker.start()
        why = None
        while True:
            worker.join(self.watch_every)
            if not worker.is_alive():
                break
            if self.stopping.is_set():
                why = "stopped"
            elif forbid:
                now = held(self.read, set(forbid))
                if any(now.get(n, 0) - base.get(n, 0) >= STRAY_TOLERANCE for n in forbid):
                    why = "stray"
            if not why:
                cur, cap = bag(self.read)
                if cap and cur >= cap * BAG_LIMIT:
                    why = "heavy"
            if why:
                self._halt()
                worker.join(60)
                break
        if "error" in box:
            raise box["error"]
        return box.get("body") or {}, why

    def run(self):
        item, forbid = self.p["item"], [n for n in (self.p.get("forbid") or []) if n and n != self.p["item"]]
        self._say("start", text="%s 채집 %d" % (item, TARGET))
        stop, gained, calls, since = None, 0, 0, None
        start = opening = None
        try:
            opening = wings(fresh(self.read))
            start = held(self.read)
            cur, cap = bag(self.read)
            if cap and cur >= cap * BAG_LIMIT:
                stop = "heavy"
            while not stop and gained < TARGET:
                if self.stopping.is_set():
                    stop = "stopped"
                    break
                if calls >= MAX_CALLS:
                    stop = "calls"
                    break
                calls += 1
                before_w = wings(fresh(self.read))
                body, why = self._call(item, forbid)
                got = body.get("gained") or 0
                gained += got
                if got:
                    since = None
                    self._say("progress", gained=gained, text="%s %d/%d" % (item, gained, TARGET))
                if why:
                    stop = why
                    break
                if self.stopping.is_set():
                    stop = "stopped"                           # our 멈춤 - whatever the answer calls it (canceled)
                    break
                if body.get("result") == "started":           # auto fishing: it never ends by itself
                    self._halt()
                    stop = "fishing"
                    break
                err, kind = body.get("error"), body.get("kind")
                if err == "blocked":
                    stop = self._blocked(kind, before_w, got > 0, since)
                    if stop:
                        break
                    since = since or time.time()
                    continue
                if err:
                    stop = err
                    break
                if body.get("result") in ("completed", "stopped") or got:
                    break                                      # one call's worth: done (a stopped one says why below)
                stop = "no_progress"
                break
        except MMError as exc:
            stop = "connector" if exc.closed() else "error"
            self.state["error"] = str(exc)[:160]
        made, extras, spent = gained, {}, None
        try:
            if stop != "connector" and start is not None:
                end = held(self.read)
                diff = {n: end.get(n, 0) - start.get(n, 0) for n in end}
                made = max(gained, diff.get(item, 0))
                extras = {n: d for n, d in sorted(diff.items(), key=lambda kv: -kv[1]) if d > 0 and n != item}
                if opening is not None:
                    w = wings(fresh(self.read))
                    spent = (opening - w) if w is not None else None
        except MMError as exc:
            if exc.closed():
                stop = stop or "connector"
        reason = STOP_TEXT.get(stop, stop or "")
        text = "%s %s개" % (item, format(made, ","))
        if extras:
            text += " · 함께 " + ", ".join("%s %s" % (n, format(d, ",")) for n, d in list(extras.items())[:3])
        if spent is not None:
            text += " · %s %s" % (WING, format(spent, ","))
        ok = stop in (None, "stopped") and made > 0
        text = ("채집 완료 · " if stop is None else "채집 멈춤 · ") + text + ((" · " + reason) if reason else "")
        return self._say("done", gained=made, extras=extras, spent=spent, stop=stop, ok=ok, reason=reason, text=text)

    def _blocked(self, kind, before_w, moved, since):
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


def gatherable(read, item=None):
    """{DisplayName: ToolOk} from get_gatherable_items (a free read; the body filters by name)."""
    from game import rows
    return {r.get("DisplayName"): bool(r.get("ToolOk")) for r in rows(read("get_gatherable_items", item or ""))
            if r.get("DisplayName")}


def plan(item, key, read, catalog_data):
    """The confirm card's facts, read fresh -> {ok, item, key, n: 1, forbid, wings, wings_est, bag, tool_ok, why}."""
    g = gatherable(read, item)
    cur, cap = bag(read)
    p = {"ok": False, "item": item, "key": key, "n": 1, "kind": "gather",
         "forbid": list((catalog_data.get("gather_forbid") or {}).get(item) or []),
         "wings": wings(read), "wings_est": orders.COST,
         "bag": {"cur": round(cur), "max": round(cap), "pct": round(100.0 * cur / cap, 1) if cap else None, "limit": round(BAG_LIMIT * 100)}}
    o = offer(item, g, catalog_data, (cur, cap), "ok", None)
    if o is None:
        p["why"] = "채집할 수 없는 재료 (생활 스킬 레벨 · 채집 목록에 없음)"
    elif o["disabled"]:
        p["why"] = o["why"]
    elif p["wings"] is not None and p["wings"] < orders.COST:
        p["why"] = "정령의 날개 부족"
    else:
        p["ok"] = True
    return p


def offer(item, gatherable, catalog_data, bag_now, connector, busy):
    """What a material row's right-click offers for gathering -> {"label", "disabled", "why"} or None (not gatherable at
    all). gatherable = {DisplayName: ToolOk} from get_gatherable_items; bag_now = (cur, cap); busy = "<what>" or None."""
    fishing = set(catalog_data.get("fishing_only") or [])
    by = (catalog_data.get("byproducts") or {}).get(item)
    if by:
        return {"label": "채집 100", "disabled": True, "why": "%s — 따로 채집할 수 없음" % by}
    if item not in gatherable:
        return None
    why = None
    if item in fishing:
        why = "낚시 전용 — 지시하지 않음 (스스로 멈추지 않음)"
    elif not gatherable[item]:
        why = "도구 없음 (또는 내구도 0)"
    elif connector != "ok":
        why = "게임 설정에서 AI 커넥터를 켜 주세요"
    elif busy:
        why = "다른 작업 진행 중 — %s" % busy
    else:
        cur, cap = bag_now or (0, 0)
        if cap and cur >= cap * BAG_LIMIT:
            why = "가방이 %d%% 넘음" % round(BAG_LIMIT * 100)
    return {"label": "채집 100", "disabled": bool(why), "why": why}
