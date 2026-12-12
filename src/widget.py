#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""widget.py - the agents' window into the weekly delivery overlay. Data only.

    python widget.py capabilities             # every command as JSON - the contract, read this first
    python widget.py commands                 # one line per command
    python widget.py doc <command>            # arguments, output and notes for ONE command
    python widget.py status [--json]          # what the overlay shows, as a few lines (or one JSON object)
    python widget.py set 캐릭 론 bought 3 --by 에이전트이름
    python widget.py delete <캐릭터>          # shows what would change; with --yes (the user agreed) it is done

(In the mobingi workspace: python tools/widget.py ..., same thing.)

Like a game CLI is to the game, this is to the overlay: it fixes or fills in what
the overlay's own tracking missed while an agent works with the user, sends
notices, and edits the item catalog. It never calls the game - so it costs
nothing and works with the overlay closed. Every record change goes through
weekly_scrolls.py into <data>/weekly_scrolls.json and is appended to
<data>/widget_edits.jsonl (who, what, old -> new); `undo` puts it back. A running
overlay picks a change up within a second and marks hand-edited counts with ✎.
<data> is described in paths.py.

Selectors: a character is its name, its key ("<가방>|<직업>"), a unique part of
the name, or "." for the one logged in last. An item is its name or a unique
part of it ("론" -> 론 엣지소드S). Fields: bought|used|reported (구매|사용|보고).

The contract (1.5.0), after the game CLI's CAPABILITIES.json - SPEC below is the
one definition that capabilities, commands and doc are all made from:
  --json        one JSON object on stdout; an error is {"error": code, "message": ..., more fields}
  exit codes    as the game CLI: 0 done · 2 bad arguments, or a request that cannot be done (nothing
                changed) · 4 unknown command · 5 not delivered (a notice queued while no overlay is
                running, or a file that cannot be written)
  --yes         requiresConfirm commands only show what they would change, until --yes: ask the user first
"""
from __future__ import annotations

import copy
import ctypes
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import catalog  # noqa: E402
import paths  # noqa: E402
import weekly_scrolls as ws  # noqa: E402

VERSION = "1.5.0"
EDITS = paths.data("widget_edits.jsonl")
NOTIFY = paths.data("widget_notify.jsonl")   # queue: the overlay reads lines added after it started
LEVELS = ("info", "warn", "action")
PER_WEEK = catalog.load().get("scrolls_per_week", 3)
ITEMS = catalog.items()
FIELDS = {"bought": "bought", "used": "used", "reported": "reported",
          "구매": "bought", "사용": "used", "보고": "reported", "구": "bought", "사": "used", "보": "reported"}
MISSING = "__missing__"

EXIT_CODES = {
    "0": "성공. --yes 없이 바꿀 내용만 보여 준 것, 바뀐 것이 없는 것도 0",
    "2": "인자·형식 오류 또는 할 수 없는 요청 — 아무것도 바뀌지 않음. error 코드와 message를 볼 것",
    "4": "모르는 명령 — commands로 목록",
    "5": "전달 불가 — 알림을 대기열에 넣었지만 오버레이가 떠 있지 않음(시작 뒤 추가된 줄만 읽으니 나중에도 안 보임), 또는 파일을 못 씀",
}

# code: (exit code, when, what to do) - the messages themselves say what to ask the user
ERRORS = {
    "usage": (2, "인자가 모자라거나 형식이 다름", "doc <명령>의 Usage대로 다시"),
    "unknown_command": (4, "없는 명령", "commands / capabilities로 목록을 보고 다시"),
    "unknown_character": (2, "기록에 없는 캐릭터 (candidates = 기록된 캐릭터)", "사용자에게 어느 캐릭터인지 물음. 새 캐릭터는 위젯이 게임에서 읽어야 생김"),
    "ambiguous_character": (2, "여러 캐릭터에 맞음 (candidates)", "사용자에게 어느 쪽인지 묻거나 이름 전체·키로 다시"),
    "no_current_character": (2, "'.'인데 위젯이 아직 접속 캐릭터를 못 봄", "캐릭터 이름으로 다시, 또는 사용자에게 위젯을 켠 채 게임에 접속해 달라고"),
    "unknown_item": (2, "카탈로그에 없는 품목 (candidates = 전체 품목)", "사용자에게 어느 품목인지 물음. 새 품목이면 catalog item으로 추가"),
    "ambiguous_item": (2, "여러 품목에 맞음 (candidates)", "이름을 더 길게 다시"),
    "bad_field": (2, "칸 이름이 아님", "bought · used · reported (구매 · 사용 · 보고) 중 하나"),
    "bad_value": (2, "값이 틀림 — 숫자 아님, 0 미만, 날짜 형식, --level 값, 같은 캐릭터끼리 합치기 등", "message대로 고쳐 다시"),
    "nothing_to_undo": (2, "되돌릴 손 보정이 없음", "log로 기록을 확인. 카탈로그 변경은 undo 대상이 아님"),
    "overlay_not_running": (5, "알림은 대기열에 들어갔지만 오버레이가 떠 있지 않음", "사용자에게 대화로 직접 전하거나, 위젯을 켜 달라고 한 뒤 다시"),
    "cannot_write": (5, "기록·카탈로그·대기열 파일을 못 씀 (다른 프로그램이 잡고 있음 등)", "잠시 뒤 한 번 다시. 또 실패하면 사용자에게 알림"),
}

OPTIONS = {
    "--by <누가>": "기록에 남는 이름 (기본 agent) — 에이전트·세션 이름을 넣을 것",
    "--json": "결과를 JSON 하나로 (capabilities는 늘 JSON)",
    "--yes": "requiresConfirm 명령을 실제로 실행 — 사용자 승인을 받은 뒤에만",
}

FIELD_DOC = {
    "writes": "부르면 무언가 바뀜(기록·카탈로그·알림). false인 명령은 마음껏 불러도 됨",
    "undoable": "undo로 되돌릴 수 있음",
    "requiresConfirm": "사용자 승인 후 --yes로 실행. --yes 없이는 바꿀 내용만 보여 주고 0으로 끝남",
}

_CHANGE = '"changes":[{"path":["chars","1800|검술사","items","론 엣지소드S","bought"],"old":0,"new":3}]'
_SAVED = '{"ok":true,"applied":true,"cmd":"...",' + _CHANGE + '} (path가 새로 생기면 old 없음, 지워지면 new 없음)'
_PREVIEW = ('--yes 없이: {"ok":true,"applied":false,"needsConfirm":true,"cmd":"...","changes":[...],"rerun":"... --yes"} · '
            '--yes: {"ok":true,"applied":true,"cmd":"...","changes":[...]}')
_CHAR_ERR = ["unknown_character", "ambiguous_character", "no_current_character"]


def _c(command, description, usage="", example="", output="", note="", errors=(), writes=False, undoable=False, confirm=False):
    return {"Command": command, "Description": description, "Usage": usage, "ArgsExample": example,
            "OutputExample": output, "Note": note, "Errors": list(errors),
            "writes": writes, "undoable": undoable, "requiresConfirm": confirm}


# the one definition: capabilities prints it, commands and doc are made from it
SPEC = [
    _c("capabilities", "모든 명령의 정의를 JSON으로 — 에이전트는 이것부터", example="capabilities",
       output='{"version":"1.5.0","exitCodes":{...},"errors":{...},"options":{...},"fields":{...},"commands":[{"Command":"status",...}]}',
       note="--json이 없어도 JSON. commands · doc과 같은 정의에서 나옴."),
    _c("commands", "명령 목록 (한 줄씩)", example="commands", output='--json: [{"Command":"status","Description":"..."}]'),
    _c("doc", "한 명령의 인자·출력·주의사항", "<명령>", "doc set", '--json: capabilities의 그 명령 하나', errors=["usage", "unknown_command"]),
    _c("status", "위젯 요약 — 주간 완료율, 캐릭터별 구매·사용·보고, 손 보정 수", example="status --json",
       output=('--json: {"week":"2026-11-23","percent":40,"done":12,"total":30,"seen":2,"target":2,"questsPerItem":1,'
               '"questsPerItemConfirmed":true,"current":"<key>","main":"<key>","note":null,"edits":3,"overlayRunning":true,'
               '"chars":[{"key":"1800|검술사","name":"론","current":true,"percent":40,"bought":15,"used":12,"reported":6,'
               '"reportWant":15,"scrollWant":45,"leftToBuy":["..."],"leftToReport":["..."],"provisional":false,"candidates":[],"edited":2}]}'),
       note="에이전트가 토큰을 적게 쓰도록 한 캐릭터 한 줄. 게임은 부르지 않으므로 '접속 캐릭터'(current)는 위젯이 마지막으로 본 캐릭터. "
            "overlayRunning = 오버레이가 떠 있는지(notify가 보일지)."),
    _c("show", "한 캐릭터의 품목별 구매/사용/보고 (✎ = 손 보정)", "[<캐릭터>]", "show 론",
       '--json: {"key":"1800|검술사","name":"론","perWeek":3,"questsPerItem":1,"items":[{"item":"론 엣지소드S","bought":3,"used":3,"reported":1,"bag":0,"edited":["bought"]}]}',
       "캐릭터를 빼면 접속 캐릭터(.).", _CHAR_ERR),
    _c("set", "품목 칸 하나를 n으로", "<캐릭터> <품목> <bought|used|reported> <n>", "set 론 엣지 bought 3 --by 에이전트",
       '--json: {"ok":true,"applied":true,"char":"1800|검술사","name":"론","item":"론 엣지소드S","field":"bought","old":0,"new":3,"changes":[...]}',
       "자동 추적은 가방 스크롤 증감을 계속 더하므로, 놓친 만큼을 맞추는 용도. 0 이상 정수.",
       ["usage"] + _CHAR_ERR + ["unknown_item", "ambiguous_item", "bad_field", "bad_value", "cannot_write"], True, True),
    _c("add", "품목 칸 하나에 더하기/빼기 (0 미만은 0)", "<캐릭터> <품목> <bought|used|reported> <±n>", "add . 엣지 reported 1",
       '--json: set과 같은 모양', "",
       ["usage"] + _CHAR_ERR + ["unknown_item", "ambiguous_item", "bad_field", "bad_value", "cannot_write"], True, True),
    _c("rename", "캐릭터 이름", "<캐릭터> <새 이름>", "rename \"검술사 (가방 1,800)\" 론", _SAVED, "24자까지.",
       ["usage"] + _CHAR_ERR + ["cannot_write"], True, True),
    _c("merge", "같은 캐릭터로 합치기 (직업 변경·가방 확장으로 지문이 바뀐 경우)", "<옮길 캐릭터> <합칠 캐릭터>",
       "merge \"수도사 (가방 1,900)\" 론 --yes", _PREVIEW,
       "앞 캐릭터의 기록을 뒤 캐릭터에 더하고 앞 캐릭터는 지움. 사용자에게 같은 캐릭터가 맞는지 물은 뒤 --yes. undo로 되돌릴 수 있음.",
       ["usage"] + _CHAR_ERR + ["bad_value", "cannot_write"], True, True, True),
    _c("confirm", "처음 보는 지문을 새 캐릭터로 확정 (위젯의 '확인 필요'를 끔)", "[<캐릭터>]", "confirm . --yes", _PREVIEW,
       "기존 캐릭터의 직업 변경·가방 확장이면 confirm이 아니라 merge — 어느 쪽인지는 사용자만 앎. 사용자에게 물은 뒤 --yes. undo 가능.",
       _CHAR_ERR + ["cannot_write"], True, True, True),
    _c("delete", "있어선 안 될 캐릭터 항목 지우기 (로딩 중 잘못 읽힌 유령 등)", "<캐릭터>", "delete \"? (가방 100)\" --yes", _PREVIEW,
       "기록째 지움 — merge와 달리 다른 캐릭터에 더하지 않음. 사용자 승인 후 --yes. undo로 되돌릴 수 있음.",
       ["usage"] + _CHAR_ERR + ["cannot_write"], True, True, True),
    _c("note", "위젯 띠 아래 메모 한 줄 (인자 없으면 지움)", "[\"메모\"]", "note \"이번 주는 론만\"", _SAVED, "80자까지.",
       ["cannot_write"], True, True),
    _c("goal", "품목 퀘스트 요구 개수 (트래커에 보이면 위젯이 자동으로 읽음)", "<품목> <n>", "goal 엣지 6", _SAVED, "",
       ["usage", "unknown_item", "ambiguous_item", "bad_value", "cannot_write"], True, True),
    _c("quests-per-item", "캐릭터·품목당 주간 퀘스트 수를 이 기록에서만 바꾸기", "<1|3|off>", "quests-per-item 1", _SAVED,
       "기본은 catalog.json의 값(게임 규칙: 같은 스크롤 3장 = 퀘스트 1건 → 1). off = 카탈로그 값 사용.",
       ["usage", "cannot_write"], True, True),
    _c("chars-target", "매주 스크롤을 하는 캐릭터 수 (완료율 분모, 기본 1)", "<n>", "chars-target 2", _SAVED, "",
       ["usage", "bad_value", "cannot_write"], True, True),
    _c("main", "본캐 지정 — 전원 몫 채집·공유 품목 제작 담당 (기본: 가방이 가장 큰 캐릭터)", "[<캐릭터>]", "main 론", _SAVED,
       "위젯 재료 탭 '전체'의 '본캐 보유'와 '계정 창고로 옮길 것'이 이 캐릭터 기준.", _CHAR_ERR + ["cannot_write"], True, True),
    _c("catalog", "품목 카탈로그(catalog.json) 보기·고치기 — 게임 데이터, 개인 정보 없음",
       "[item <품목> [--skill S] [--town T] [--goal N] [--shared on|off] | remove <품목> | "
       "not-storable <재료> [메모|off] | town-abbr <마을> <약칭> | "
       "recipe <품목> --input 재료:n ... [--per-work 3] [--seconds N] [--facility F] [--work 작업명] | recipe <품목> off]",
       "catalog recipe 강철괴 --input 철괴:3 --seconds 60 --facility \"금속 가공 시설\"",
       '인자 없이 --json: catalog.json 그대로 · 고치면 {"ok":true,"applied":true,"cmd":"catalog ...","file":"catalog","changes":[...]}',
       "인자 없으면 목록. 새 품목은 item에 --skill·--town 필수. recipe = 가공 레시피 실측값(게임은 부족분만 보여 줘서 "
       "손으로 재야 함; 위젯의 재료 순소요량 전개가 씀; --work는 가공 목록의 이름이 품목과 다를 때). "
       "바꾼 내용은 widget_edits.jsonl에 남지만 undo 대상은 아님(카탈로그는 프로그램 데이터) — 그래서 remove는 사용자 승인 후 --yes "
       "(없으면 바꿀 내용만). 위젯은 1초 안에 반영.",
       ["usage", "unknown_item", "ambiguous_item", "bad_value", "cannot_write"], True, False),
    _c("version", "프로그램 버전과 데이터 위치", example="version --json",
       output='--json: {"version":"1.5.0","recordFormat":2,"catalogFormat":2,"program":"...","data":"...","overlayRunning":true}'),
    _c("where", "위젯 기록이 있는 폴더 — 에이전트가 기록 파일을 직접 볼 때", example="where --json",
       output=('--json: {"data":"C:\\...\\addon-data\\scroll-widget\\data","runs":"...","found":true,"app":"addon",'
               '"appVersion":"1.14.0","at":"2026-12-01T09:00:00.000Z","registry":"...\\mobingi\\scroll-widget.json"}'),
       note=("data = 위젯이 쓰는 기록(weekly_scrolls.json 등 — 앱 데이터 안, 앱 데이터를 지우면 같이 지워짐). runs = 위젯이 읽기만 하는 "
             "다른 도구의 실행 기록(<날짜>.jsonl, loot_*.jsonl). 위젯이 켜질 때 %LOCALAPPDATA%\\mobingi\\scroll-widget.json에 자기 "
             "자리를 적어 두므로 꺼져 있어도 마지막 위치가 나옴. found=false = 등록된 자리가 없어 작업 공간 runs\\(또는 프로그램 data\\)를 "
             "쓰는 중 — 위젯을 한 번 켜면 등록됨. 기록을 고칠 땐 파일을 직접 쓰지 말고 이 도구의 명령으로.")),
    _c("new-week", "새 주 시작 — 모든 캐릭터의 구매·사용·보고를 0으로", "<YYYY-MM-DD>", "new-week 2026-11-30 --yes", _PREVIEW,
       "가방 스크롤 수는 기준으로 남겨 지난주 남은 스크롤을 구매로 세지 않음. 사용자 승인 후 --yes. undo 가능.",
       ["usage", "bad_value", "cannot_write"], True, True, True),
    _c("notify", "게임 창 위에 토스트 알림 (위젯 공간을 안 씀)", "\"문장\" [--level info|warn|action] [--sec N]",
       "notify \"연속 실행 확인 창\" --level action",
       '--json: {"ok":true,"queued":true,"shown":true,"id":1764400000000,"text":"...","level":"info","sec":null} · '
       '오버레이가 꺼져 있으면 종료 코드 5와 {"error":"overlay_not_running","message":"...","queued":true,...}',
       "info 4초 · warn 6초 · action = 사용자가 닫을 때까지(사용자 행동 필요). --sec로 시간 지정. 120자까지. "
       "같은 문장이 이어지면 ×n으로 합침. 게임 창이 최소화돼 있으면 모아 뒀다가 다시 보일 때 요약. 기록은 바꾸지 않음. "
       "오버레이가 떠 있는지는 이 사본의 설정 폴더(%APPDATA%\\mobingi-scroll-widget, MOBINGI_WIDGET_USER_DATA)의 단일 실행 잠금으로 봄.",
       ["usage", "bad_value", "overlay_not_running", "cannot_write"], True, False),
    _c("log", "최근 손 보정 n건 (기본 10)", "[n]", "log 5",
       '--json: [{"id":1764400000000,"t":"2026-11-29 20:00:00","by":"agent","cmd":"set 론 엣지 bought 3","changes":1,"undone":false}]',
       "undo된 항목은 undone:true. 카탈로그 변경은 file:\"catalog\".", ["bad_value"]),
    _c("undo", "최근 손 보정 n건 되돌리기 (기본 1)", "[n]", "undo",
       '--json: {"ok":true,"applied":true,"undone":[{"id":...,"t":"...","by":"...","cmd":"..."}],"changes":[...]}',
       "되돌린 것도 기록에 남음. 이미 되돌린 건·카탈로그 변경은 건너뜀. undo 자체는 되돌릴 수 없음.",
       ["bad_value", "nothing_to_undo", "cannot_write"], True, False),
]
SPECS = {c["Command"]: c for c in SPEC}


class Fail(Exception):
    """An error for the agent: a code (ERRORS), a message that says what to ask the user, extra JSON fields."""
    def __init__(self, code, message, **extra):
        super().__init__(message)
        self.code, self.message, self.extra = code, message, extra
        self.exit = ERRORS[code][0]


def usage(cmd):
    return Fail("usage", "인자가 맞지 않음 — 쓰는 법: widget.py %s %s" % (cmd, SPECS[cmd]["Usage"]), usage=SPECS[cmd]["Usage"])


def now():
    return time.strftime("%Y-%m-%d %H:%M:%S")


# ------------------------------------------------------------------ selectors

def _who(chars, keys):
    return [{"key": k, "name": chars[k].get("name")} for k in keys]


def find_char(data, sel):
    chars = data["chars"]
    if sel in (".", "current", "현재"):
        if data.get("current") in chars:
            return data["current"]
        raise Fail("no_current_character", "위젯이 아직 접속 캐릭터를 못 봤습니다 — 캐릭터 이름으로 다시 하거나, "
                   "사용자에게 위젯을 켠 채 게임에 접속해 달라고 하세요", candidates=_who(chars, chars))
    if sel in chars:
        return sel
    exact = [k for k, c in chars.items() if c.get("name") == sel]
    if len(exact) == 1:
        return exact[0]
    part = exact or [k for k, c in chars.items() if sel in (c.get("name") or "") or sel in k]
    if len(part) == 1:
        return part[0]
    names = ", ".join("%s(%s)" % (c.get("name"), k) for k, c in chars.items())
    if part:
        raise Fail("ambiguous_character", "'%s'에 맞는 캐릭터가 여럿입니다: %s — 사용자에게 어느 쪽인지 묻거나 이름 전체·키로 다시"
                   % (sel, ", ".join("%s(%s)" % (chars[k].get("name"), k) for k in part)), candidates=_who(chars, part))
    if not chars:
        raise Fail("unknown_character", "기록에 캐릭터가 없습니다 — 위젯이 게임에서 캐릭터를 읽어야 생깁니다. "
                   "사용자에게 위젯을 켠 채 게임에 접속해 달라고 하세요", candidates=[])
    raise Fail("unknown_character", "캐릭터 '%s'가 기록에 없습니다 (기록: %s) — 사용자에게 어느 캐릭터인지 물어보세요. "
               "처음 보는 캐릭터는 위젯이 게임에서 읽어야 생깁니다" % (sel, names), candidates=_who(chars, chars))


def find_item(sel):
    if sel in ITEMS:
        return sel
    part = [i for i in ITEMS if sel in i]
    if len(part) == 1:
        return part[0]
    if part:
        raise Fail("ambiguous_item", "'%s'에 맞는 품목이 여럿입니다: %s — 이름을 더 길게 다시" % (sel, ", ".join(part)), candidates=part)
    raise Fail("unknown_item", "품목 '%s'가 카탈로그에 없습니다 — 사용자에게 어느 품목인지 물어보세요 (품목: %s). "
               "새 품목이면 catalog item으로 추가" % (sel, ", ".join(ITEMS)), candidates=list(ITEMS))


def field(sel):
    if sel not in FIELDS:
        raise Fail("bad_field", "'%s'는 칸 이름이 아닙니다 — bought · used · reported (구매 · 사용 · 보고) 중 하나" % sel,
                   allowed=["bought", "used", "reported"])
    return FIELDS[sel]


def number(text, signed=False):
    try:
        n = int(text)
    except (TypeError, ValueError):
        raise Fail("bad_value", "숫자가 아닙니다: %s" % text, arg=text)
    if not signed and n < 0:
        raise Fail("bad_value", "0 이상이어야 합니다: %s" % text, arg=text)
    return n


# ------------------------------------------------------------- diff / audit

def diff(old, new, path=()):
    """Leaf changes between two record snapshots: [[path, old, new]]."""
    if isinstance(old, dict) and isinstance(new, dict):
        out = []
        for k in sorted(set(old) | set(new), key=str):
            if not path and k in ("updated_at", "updated_by"):
                continue
            out += diff(old.get(k, MISSING), new.get(k, MISSING), path + (k,))
        return out
    return [] if old == new else [[list(path), old, new]]


def put(data, path, value):
    node = data
    for k in path[:-1]:
        node = node.setdefault(k, {})
    if value == MISSING:
        node.pop(path[-1], None)
    else:
        node[path[-1]] = value


def append_line(path, entry):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError as exc:
        raise Fail("cannot_write", "%s에 못 씀 (%s) — 잠시 뒤 한 번 다시, 또 실패하면 사용자에게 알리세요"
                   % (os.path.basename(path), exc.strerror or exc), file=os.path.basename(path))


def append_edit(entry):
    append_line(EDITS, entry)


def read_edits():
    try:
        with open(EDITS, encoding="utf-8") as fh:
            return [json.loads(line) for line in fh if line.strip()]
    except (OSError, json.JSONDecodeError):
        return []


def mark(data, key, item, fld, old, new, by):
    """✎ on a hand-edited count, for the overlay's tooltip."""
    rec = ws.item(data, key, item)
    rec.setdefault("edited", {})[fld] = {"by": by, "t": now(), "old": old, "new": new}


def shown(changes):
    """The changes worth showing: not the ✎ bookkeeping."""
    return [c for c in changes if not (c[0][-1] == "edited" or (len(c[0]) > 1 and c[0][-2] == "edited"))]


def as_json(changes):
    out = []
    for path, old, new in shown(changes):
        c = {"path": path}
        if old != MISSING:
            c["old"] = old
        if new != MISSING:
            c["new"] = new
        out.append(c)
    return out


def _v(x):
    if x == MISSING:
        return "없음"
    if isinstance(x, (dict, list)):
        s = json.dumps(x, ensure_ascii=False)
        return s if len(s) <= 120 else s[:117] + "…"
    return x


def change_lines(changes, prefix=""):
    return ["  %s%s: %s → %s" % (prefix, "/".join(map(str, p)), _v(o), _v(n)) for p, o, n in shown(changes)]


def save_record(data, by):
    try:
        ws.save(data, by)
    except OSError as exc:
        raise Fail("cannot_write", "기록 파일(weekly_scrolls.json)을 못 씀 (%s) — 잠시 뒤 한 번 다시, 또 실패하면 사용자에게 알리세요"
                   % (exc.strerror or exc), file="weekly_scrolls.json")


def preview(out, label, changes, prefix=""):
    """A requiresConfirm command without --yes: what it would change, nothing written."""
    out.obj.update({"ok": True, "applied": False, "needsConfirm": True, "cmd": label, "changes": as_json(changes),
                    "rerun": "widget.py %s --yes" % label})
    out.say("아직 안 바꿈 — 사용자 승인 후 --yes를 붙여 다시 (widget.py %s --yes):" % label)
    out.lines += change_lines(changes, prefix)
    return 0


def commit(out, before, data, by, cmd, yes=True):
    changes = diff(before, data)
    if not changes:
        out.obj.update({"ok": True, "applied": False, "cmd": cmd, "changes": []})
        out.say("바뀐 것 없음")
        return 0
    if not yes:
        return preview(out, cmd, changes)
    save_record(data, by)
    append_edit({"id": int(time.time() * 1000), "t": now(), "by": by, "cmd": cmd, "changes": changes})
    out.obj.update({"ok": True, "applied": True, "cmd": cmd, "changes": as_json(changes)})
    out.lines += change_lines(changes)
    return 0


# ------------------------------------------------------------- the overlay

def overlay_running():
    """Is an overlay up for this copy's settings folder? True / False, None where it cannot be told.
    Read only: Electron's single-instance lock (requestSingleInstanceLock) keeps a message-only window,
    class Chrome_MessageWindow, titled with the userData folder, for as long as the app runs - every
    version of the widget has one, the installed copy too, and looking at it changes nothing."""
    if os.name != "nt":
        return None
    want = os.environ.get("MOBINGI_WIDGET_USER_DATA") or os.path.join(os.environ.get("APPDATA", ""), "mobingi-scroll-widget")
    norm = lambda p: os.path.normcase(os.path.normpath(p.rstrip("\\/")))   # noqa: E731
    want = norm(want)
    try:
        from ctypes import wintypes
        user32 = ctypes.WinDLL("user32")
        user32.FindWindowExW.restype = wintypes.HWND
        user32.FindWindowExW.argtypes = [wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR]
        user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        buf = ctypes.create_unicode_buffer(1024)
        h = None
        for _ in range(10000):
            h = user32.FindWindowExW(wintypes.HWND(-3), h, "Chrome_MessageWindow", None)    # HWND_MESSAGE
            if not h:
                return False
            user32.GetWindowTextW(h, buf, len(buf))
            if buf.value and norm(buf.value) == want:
                return True
    except (OSError, AttributeError, ValueError):
        return None
    return False


# ------------------------------------------------------------------ catalog

def opt(rest, name):
    if name in rest:
        i = rest.index(name)
        if i + 1 >= len(rest):
            raise Fail("usage", "%s 뒤에 값이 필요합니다" % name, usage=SPECS["catalog"]["Usage"])
        value = rest[i + 1]
        del rest[i:i + 2]
        return value
    return None


def catalog_cmd(out, rest, by, yes):
    """Show or change catalog.json (game data). Logged, not undoable - so remove asks for --yes."""
    cat = copy.deepcopy(catalog.load())
    before = copy.deepcopy(cat)
    if not rest:
        out.obj = cat
        out.say("품목 %d종 · 스크롤 %d장/주 · 퀘스트 %d건/품목 · 마을 순서 %s" % (
            len(cat["items"]), cat.get("scrolls_per_week", 3), cat.get("quests_per_item", 1), " → ".join(cat.get("route", []))))
        for skill, names in catalog.by_skill().items():
            out.say("  %s: %s" % (skill, ", ".join("%s(%s·%d%s)" % (
                n, cat["items"][n].get("town") or "?", cat["items"][n].get("goal") or cat.get("default_goal", 6),
                "·공유" if cat["items"][n].get("shared") else "") for n in names)))
        if cat.get("not_storable"):
            out.say("  계정 창고 불가: " + ", ".join(cat["not_storable"]))
        for prod, r in cat.get("alter_recipes", {}).items():
            ins = " · ".join("%s %d" % kv for kv in (r.get("inputs") or {}).items()) or "투입 미측정"
            out.say("  가공 %s ×%d: %s / %s초 / %s" % (prod, r.get("per_work", 3), ins, r.get("seconds") or "?", r.get("facility") or "?"))
        return 0
    sub, rest = rest[0], rest[1:]
    label = "catalog " + " ".join([sub] + rest)
    if sub == "item":
        skill, town, goal, shared = opt(rest, "--skill"), opt(rest, "--town"), opt(rest, "--goal"), opt(rest, "--shared")
        if not rest:
            raise Fail("usage", "catalog item <품목> [--skill S] [--town T] [--goal N] [--shared on|off]", usage=SPECS["catalog"]["Usage"])
        name = " ".join(rest)
        it = cat["items"].get(name)
        if it is None:
            if not skill or not town:
                raise Fail("usage", "새 품목 '%s'에는 --skill과 --town이 필요합니다 — 모르면 사용자에게 물어보세요" % name,
                           usage=SPECS["catalog"]["Usage"])
            it = cat["items"][name] = {"skill": skill, "town": town, "goal": cat.get("default_goal", 6), "shared": False}
        if skill:
            it["skill"] = skill
            cat["skills"].setdefault(skill, {"abbr": skill[:2], "icon": None})
        if town:
            it["town"] = town
            if town not in cat.get("route", []):
                cat.setdefault("route", []).append(town)
            cat.setdefault("towns", {}).setdefault(town, town[:2])
        if goal:
            it["goal"] = number(goal)
        if shared:
            if shared not in ("on", "off"):
                raise Fail("bad_value", "--shared는 on 또는 off", arg=shared)
            it["shared"] = shared == "on"
    elif sub == "remove":
        if not rest:
            raise Fail("usage", "catalog remove <품목>", usage=SPECS["catalog"]["Usage"])
        name = find_item(" ".join(rest))
        label = "catalog remove " + name
        del cat["items"][name]
    elif sub == "not-storable":
        if not rest:
            raise Fail("usage", "catalog not-storable <재료> [메모|off]", usage=SPECS["catalog"]["Usage"])
        name, note = rest[0], " ".join(rest[1:])
        if note == "off":
            cat.get("not_storable", {}).pop(name, None)
        else:
            cat.setdefault("not_storable", {})[name] = note or "계정 창고 불가"
    elif sub == "town-abbr":
        if len(rest) != 2:
            raise Fail("usage", "catalog town-abbr <마을> <약칭>", usage=SPECS["catalog"]["Usage"])
        cat.setdefault("towns", {})[rest[0]] = rest[1]
    elif sub == "recipe":
        # catalog recipe <품목> --input 재료:n [--input ...] [--per-work 3] [--seconds N] [--facility F] [--work 작업명]
        # catalog recipe <품목> off
        inputs = []
        while "--input" in rest:
            inputs.append(opt(rest, "--input"))
        per, secs, fac, work = opt(rest, "--per-work"), opt(rest, "--seconds"), opt(rest, "--facility"), opt(rest, "--work")
        if not rest:
            raise Fail("usage", "catalog recipe <품목> --input 재료:n ... [--per-work 3] [--seconds N] [--facility F] [--work 작업명] | <품목> off",
                       usage=SPECS["catalog"]["Usage"])
        recipes = cat.setdefault("alter_recipes", {})
        if rest[-1] == "off":
            recipes.pop(" ".join(rest[:-1]), None)
        else:
            name = " ".join(rest)
            r = recipes.setdefault(name, {"per_work": 3, "inputs": None, "seconds": None, "facility": None})
            if inputs:
                parsed = {}
                for text in inputs:
                    mat, sep, n = text.rpartition(":")
                    if not sep or not mat:
                        raise Fail("bad_value", "--input은 재료:개수 (예: --input 강철괴:3)", arg=text)
                    parsed[mat.strip()] = number(n)
                r["inputs"] = parsed
            if per:
                r["per_work"] = max(1, number(per))
            if secs:
                r["seconds"] = number(secs)
            if fac:
                r["facility"] = fac
            if work:
                r["work"] = work
    else:
        raise Fail("usage", "catalog [item|remove|not-storable|town-abbr|recipe] — '%s'는 없음" % sub, usage=SPECS["catalog"]["Usage"])
    changes = diff(before, cat)
    if not changes:
        out.obj.update({"ok": True, "applied": False, "cmd": label, "file": "catalog", "changes": []})
        out.say("바뀐 것 없음")
        return 0
    if sub == "remove" and not yes:
        preview(out, label, changes, "catalog/")
        out.obj["file"] = "catalog"
        out.say("  (카탈로그 변경은 undo로 되돌릴 수 없음)")
        return 0
    try:
        catalog.save(cat)
    except OSError as exc:
        raise Fail("cannot_write", "catalog.json을 못 씀 (%s) — 잠시 뒤 한 번 다시, 또 실패하면 사용자에게 알리세요"
                   % (exc.strerror or exc), file="catalog.json")
    append_edit({"id": int(time.time() * 1000), "t": now(), "by": by, "cmd": label, "file": "catalog", "changes": changes})
    out.obj.update({"ok": True, "applied": True, "cmd": label, "file": "catalog", "changes": as_json(changes)})
    out.lines += change_lines(changes, "catalog/")
    return 0


# ------------------------------------------------------------------ commands

def summary_lines(data):
    comp = ws.completion(data, ITEMS, PER_WEEK)
    pc = 100 * comp["done"] // comp["total"] if comp["total"] else 0
    q, ok = ws.quests_per_item(data, PER_WEEK)
    lines = ["주간 %s · 전체 %d%% (%d/%d칸) · 캐릭터 %d/%d명 · 퀘스트 품목당 %d건%s" % (
        data.get("week"), pc, comp["done"], comp["total"], comp["seen"], comp["target"], q,
        "" if ok else "(미확인)")]
    rows = []
    for key, c in data["chars"].items():
        v = comp["chars"][key]
        its = c.get("items", {})
        left_buy = [i for i in ITEMS if its.get(i, {}).get("bought", 0) < PER_WEEK]
        left_rep = [i for i in ITEMS if its.get(i, {}).get("reported", 0) < q]
        edits = sum(len(its.get(i, {}).get("edited", {})) for i in ITEMS)
        line = "%s %s [%s] %d%% 구%d 사%d 보%d/%d" % (
            "◆" if key == data.get("current") else " ", c.get("name"), key,
            100 * v["done"] // v["total"], v["bought"], v["used"], v["reported"], v["report_want"])
        if left_buy:
            line += " · 덜 산 %d종" % len(left_buy)
        if left_rep and len(left_rep) <= 3:
            line += " · 남은 보고: " + ", ".join(left_rep)
        elif left_rep:
            line += " · 남은 보고 %d종" % len(left_rep)
        if c.get("provisional"):
            line += " · ⚠ 확인 필요"
        if edits:
            line += " · ✎%d" % edits
        lines.append(line)
        rows.append({"key": key, "name": c.get("name"), "current": key == data.get("current"),
                     "percent": 100 * v["done"] // v["total"] if v["total"] else 0, "bought": v["bought"], "used": v["used"],
                     "reported": v["reported"], "reportWant": v["report_want"], "scrollWant": v["scroll_want"],
                     "leftToBuy": left_buy, "leftToReport": left_rep, "provisional": bool(c.get("provisional")),
                     "candidates": ws.order_candidates(data, c["fp"], c.get("candidates") or []), "edited": edits})
    if data.get("note"):
        lines.append("메모: " + data["note"])
    obj = {"week": data.get("week"), "percent": pc, "done": comp["done"], "total": comp["total"], "seen": comp["seen"],
           "target": comp["target"], "questsPerItem": q, "questsPerItemConfirmed": ok, "current": data.get("current"),
           "main": ws.main_key(data), "note": data.get("note"), "chars": rows}
    return lines, obj


class Out:
    """What a command says: lines for people, one object for --json."""
    def __init__(self):
        self.lines, self.obj = [], {}

    def say(self, line):
        self.lines.append(line)


def take(args, name, has_value=True):
    """Pull a global option out of args: its value (or True), None when absent."""
    if name not in args:
        return None
    i = args.index(name)
    if not has_value:
        del args[i]
        return True
    value = args[i + 1] if i + 1 < len(args) else None
    del args[i:i + 2]
    return value


def capabilities():
    return {"version": VERSION, "program": "주간 납품 위젯 · 에이전트 창구 (widget.py)",
            "about": "위젯의 기록·카탈로그·알림만 다룸. 게임은 부르지 않음 — 비용 없음, 오버레이가 꺼져 있어도 됨(notify 빼고).",
            "exitCodes": EXIT_CODES,
            "errors": {k: {"exit": v[0], "when": v[1], "do": v[2]} for k, v in ERRORS.items()},
            "options": OPTIONS, "fields": FIELD_DOC, "commands": SPEC}


def doc_lines(c):
    lines = ["widget.py %s%s" % (c["Command"], (" " + c["Usage"]) if c["Usage"] else ""), "  " + c["Description"]]
    if c["Note"]:
        lines.append("  " + c["Note"])
    if c["ArgsExample"]:
        lines.append("  예: widget.py " + c["ArgsExample"])
    if c["OutputExample"]:
        lines.append("  출력: " + c["OutputExample"])
    if c["requiresConfirm"]:
        lines.append("  ⚠ 사용자 승인 후 --yes — 없으면 바꿀 내용만 보여 주고 아무것도 안 바꿈")
    lines.append("  %s%s" % ("바꿈" if c["writes"] else "읽기만", (" · undo 가능" if c["undoable"] else " · undo 안 됨") if c["writes"] else ""))
    if c["Errors"]:
        lines.append("  오류: " + ", ".join(c["Errors"]))
    lines.append("  공통: --by <누가> (기록에 남는 이름, 기본 agent) · --json")
    return lines


def run(args, out):
    """One command. Fills out; returns the exit code (or raises Fail)."""
    by = take(args, "--by") or "agent"
    sec = take(args, "--sec")
    sec = number(sec) if sec is not None else None
    level = take(args, "--level") or "info"
    yes = bool(take(args, "--yes", False))
    if level not in LEVELS:
        raise Fail("bad_value", "--level은 info · warn · action 중 하나", arg=level)
    if not args or args[0] in ("-h", "--help"):
        out.lines = __doc__.strip().splitlines()
        out.obj = capabilities()
        return 0
    cmd, rest = args[0], args[1:]
    if cmd not in SPECS:
        raise Fail("unknown_command", "모르는 명령: %s — commands(또는 capabilities)로 목록을 보세요" % cmd, command=cmd)

    if cmd == "capabilities":
        out.obj = capabilities()
        out.lines = None          # always JSON
        return 0
    if cmd == "commands":
        out.obj = [{"Command": c["Command"], "Description": c["Description"]} for c in SPEC]
        out.lines = ["%-16s %s" % (c["Command"], c["Description"]) for c in SPEC]
        return 0
    if cmd == "doc":
        if not rest:
            raise usage("doc")
        if rest[0] not in SPECS:
            raise Fail("unknown_command", "모르는 명령: %s — commands로 목록을 보세요" % rest[0], command=rest[0])
        out.obj = SPECS[rest[0]]
        out.lines = doc_lines(SPECS[rest[0]])
        return 0
    if cmd == "version":
        up = overlay_running()
        out.obj = {"version": VERSION, "recordFormat": ws.VERSION, "catalogFormat": catalog.FORMAT,
                   "program": paths.PROGRAM, "data": paths.data_dir(), "overlayRunning": up}
        out.say("주간 납품 위젯 %s · 기록 형식 v%d · 카탈로그 형식 %d\n프로그램 %s\n데이터 %s" % (
            VERSION, ws.VERSION, catalog.FORMAT, paths.PROGRAM, paths.data_dir()))
        return 0
    if cmd == "where":
        reg = paths.where()
        a = reg and reg["apps"].get(reg.get("current")) or {}
        found = bool(os.environ.get("MOBINGI_WIDGET_DATA") or paths.registered_dir())
        out.obj = {"data": paths.data_dir(), "runs": paths.runs_dir(), "found": found, "app": reg and reg.get("current"),
                   "appVersion": a.get("version"), "at": a.get("at"), "registry": paths.WHERE}
        out.say("기록 %s%s\n실행 기록(읽기만) %s" % (out.obj["data"], "" if found else "  (등록된 자리 없음 — 위젯을 한 번 켜면 등록)", out.obj["runs"]))
        return 0
    if cmd == "catalog":
        return catalog_cmd(out, rest, by, yes)

    if cmd == "notify":
        if not rest:
            raise usage("notify")
        msg = {"id": int(time.time() * 1000), "t": now(), "text": " ".join(rest)[:120], "level": level,
               "sec": sec, "by": by}
        append_line(NOTIFY, msg)
        up = overlay_running()
        info = {"queued": True, "shown": up, "id": msg["id"], "text": msg["text"], "level": level, "sec": sec}
        if up is False:
            raise Fail("overlay_not_running", "알림을 대기열에 넣었지만 주간 납품 위젯이 떠 있지 않아 보이지 않습니다 (나중에 켜도 이 알림은 안 뜸) — "
                       "사용자에게 대화로 직접 전하거나, 위젯을 켜 달라고 한 뒤 다시 보내세요", **info)
        out.obj = {"ok": True, **info}
        out.say("알림 보냄 (%s%s): %s" % (level, " %d초" % sec if sec else "", msg["text"]))
        return 0

    data = ws.load()
    before = copy.deepcopy(data)
    label = " ".join([cmd] + rest)

    if cmd == "status":
        lines, obj = summary_lines(data)
        n = len([e for e in read_edits() if e.get("cmd") != "undo"])
        if n:
            lines.append("손 보정 기록 %d건 — widget.py log" % n)
        out.lines, out.obj = lines, {**obj, "edits": n, "overlayRunning": overlay_running()}
        return 0
    if cmd == "show":
        key = find_char(data, rest[0] if rest else ".")
        c = data["chars"][key]
        q, _ = ws.quests_per_item(data, PER_WEEK)
        out.say("%s [%s] — 구매 사용 보고" % (c.get("name"), key))
        rows = []
        for i in ITEMS:
            r = c.get("items", {}).get(i, {})
            ed = r.get("edited", {})
            out.say("  %-14s %s%d/%d %s%d/%d %s%d/%d" % (
                i, "✎" if "bought" in ed else " ", r.get("bought", 0), PER_WEEK,
                "✎" if "used" in ed else " ", r.get("used", 0), PER_WEEK,
                "✎" if "reported" in ed else " ", r.get("reported", 0), q))
            rows.append({"item": i, "bought": r.get("bought", 0), "used": r.get("used", 0), "reported": r.get("reported", 0),
                         "bag": r.get("bag"), "edited": sorted(ed)})
        out.obj = {"key": key, "name": c.get("name"), "perWeek": PER_WEEK, "questsPerItem": q, "items": rows}
        return 0
    if cmd == "log":
        n = number(rest[0]) if rest else 10
        edits = read_edits()
        undone = {i for e in edits if e.get("cmd") == "undo" for i in e.get("undoes", [])}
        tail = edits[-n:] if n else []
        out.obj = []
        for e in tail:
            out.say("%s %s %s (%d칸)" % (e.get("t"), e.get("by"), e.get("cmd"), len(e.get("changes", []))))
            row = {"id": e.get("id"), "t": e.get("t"), "by": e.get("by"), "cmd": e.get("cmd"),
                   "changes": len(e.get("changes", [])), "undone": e.get("id") in undone}
            if e.get("file"):
                row["file"] = e["file"]
            out.obj.append(row)
        return 0
    if cmd == "undo":
        n = number(rest[0]) if rest else 1
        edits = read_edits()
        undone = {i for e in edits if e.get("cmd") == "undo" for i in e.get("undoes", [])}
        todo = [e for e in edits if e.get("cmd") != "undo" and e.get("file") != "catalog" and e.get("id") not in undone][-n:] if n else []
        if not todo:
            raise Fail("nothing_to_undo", "되돌릴 손 보정이 없습니다 (이미 되돌렸거나, 카탈로그 변경은 undo 대상이 아님) — log로 확인하세요")
        for e in reversed(todo):
            for path, old, _new in reversed(e.get("changes", [])):
                put(data, path, old)
        changes = diff(before, data)
        save_record(data, by)
        append_edit({"id": int(time.time() * 1000), "t": now(), "by": by, "cmd": "undo",
                     "undoes": [e["id"] for e in todo], "changes": changes})
        for e in todo:
            out.say("되돌림: %s %s %s" % (e.get("t"), e.get("by"), e.get("cmd")))
        out.obj = {"ok": True, "applied": True, "undone": [{k: e.get(k) for k in ("id", "t", "by", "cmd")} for e in todo],
                   "changes": as_json(changes)}
        return 0

    if cmd in ("set", "add"):
        if len(rest) != 4:
            raise usage(cmd)
        key, item, fld = find_char(data, rest[0]), find_item(rest[1]), field(rest[2])
        ws.item(before, key, item)          # a first count for an item: the change is that count, not a new item entry
        rec = ws.item(data, key, item)
        old = rec[fld]
        new = number(rest[3]) if cmd == "set" else max(0, old + number(rest[3], signed=True))
        rec[fld] = new
        if new != old:
            mark(data, key, item, fld, old, new, by)
        out.say("%s · %s · %s %d → %d" % (data["chars"][key].get("name"), item, fld, old, new))
        out.obj = {"char": key, "name": data["chars"][key].get("name"), "item": item, "field": fld, "old": old, "new": new}
        return commit(out, before, data, by, label)
    if cmd == "rename":
        if len(rest) < 2:
            raise usage("rename")
        ws.rename(data, find_char(data, rest[0]), " ".join(rest[1:]))
    elif cmd == "merge":
        if len(rest) != 2:
            raise usage("merge")
        src, dst = find_char(data, rest[0]), find_char(data, rest[1])
        if src == dst:
            raise Fail("bad_value", "같은 캐릭터끼리는 합칠 수 없습니다: %s(%s)" % (data["chars"][src].get("name"), src), arg=rest[1])
        ws.merge(data, src, dst)
    elif cmd == "confirm":
        ws.confirm(data, find_char(data, rest[0] if rest else "."))
    elif cmd == "delete":
        if not rest:
            raise usage("delete")
        ws.delete(data, find_char(data, rest[0]))
    elif cmd == "note":
        data["note"] = " ".join(rest)[:80] or None
    elif cmd == "goal":
        if len(rest) != 2:
            raise usage("goal")
        data["goals"][find_item(rest[0])] = number(rest[1])
    elif cmd == "quests-per-item":
        if not rest or rest[0] not in ("1", "3", "off"):
            raise usage("quests-per-item")
        data["quests_per_item"] = None if rest[0] == "off" else int(rest[0])
    elif cmd == "main":
        data["main"] = find_char(data, rest[0] if rest else ".")
    elif cmd == "chars-target":
        if not rest:
            raise usage("chars-target")
        data["chars_target"] = max(1, number(rest[0]))
    elif cmd == "new-week":
        if not rest:
            raise usage("new-week")
        try:
            ok = time.strftime("%Y-%m-%d", time.strptime(rest[0], "%Y-%m-%d")) == rest[0]
        except ValueError:
            ok = False
        if not ok:
            raise Fail("bad_value", "날짜는 YYYY-MM-DD (예: 2026-11-30): %s" % rest[0], arg=rest[0])
        ws.new_week(data, rest[0])
    return commit(out, before, data, by, label, yes or not SPECS[cmd]["requiresConfirm"])


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    args = list(sys.argv[1:] if argv is None else argv)
    as_json_out = bool(take(args, "--json", False))
    out = Out()
    try:
        code = run(args, out)
    except Fail as exc:
        if as_json_out:
            print(json.dumps({"error": exc.code, "message": exc.message, **exc.extra}, ensure_ascii=False))
        else:
            print("오류 [%s]: %s" % (exc.code, exc.message))
        return exc.exit
    if as_json_out or out.lines is None:
        print(json.dumps(out.obj, ensure_ascii=False, indent=None if as_json_out else 1))
    else:
        print("\n".join(out.lines))
    return code


if __name__ == "__main__":
    sys.exit(main())
