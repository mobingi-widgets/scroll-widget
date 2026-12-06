# -*- coding: utf-8 -*-
"""game.py - the widget's own client for MabinogiMobile_CLI. Free reads, and one narrow way to craft.

By default the widget only looks: call() sends what is in FREE_READS and refuses
anything else - above all the three paid commands (execute_gathering /
execute_altering / execute_crafting, 정령의 날개 5 each).

정령의 날개 소모 기능 (user 2026-11-29): order() is the one way to act. It opens only
for ORDER_COMMANDS - crafting, altering (queue a work, collect what is done), gathering (채집 100)
and the stop - and each only with its own kind's consent, asked the first time that kind is used (the
card's edition = EDITIONS[kind]; ORDER_KINDS says a command's kind). orders.py and gather.py are its only callers.

This is a deliberate copy of the few pieces it needs from the workspace's
tools/mmlib.py, so the program runs on its own.

Requires: Mabinogi Mobile running on this PC with "MM AI 에이전트 활성화" on in the
game settings. The CLI is found (exe()) where MOBINGI_CLI points, else from the game's uninstall
entry in the registry, a running game's folder, the default install paths, or PATH.
"""
from __future__ import annotations

import base64
import json
import os
import subprocess
import time

import paths

FREE_READS = frozenset({
    "status", "get_current_environment", "get_activity", "get_my_info", "get_quests",
    "get_currencies", "get_near_npcs", "get_near_pcs", "get_inventory", "get_items",
    "get_daily_missions", "get_weekly_missions", "get_social_actions", "get_music_scores",
    "get_instruments", "get_gatherable_items", "get_alterable_items", "get_altering_works",
    "get_craftable_items",
})
PAID_COMMANDS = {"execute_gathering", "execute_altering", "execute_crafting"}   # only to read run logs
# 게임 내 지시: what order() may send, and the consent edition it needs - main.js ORDER_EDITION is the same
# number (a test compares them). A new kind of order raises both, and everyone is asked again.
ORDER_COMMANDS = frozenset({"execute_crafting", "execute_altering", "complete_altering_work", "execute_gathering", "stop_action"})
ORDER_KINDS = {"execute_crafting": "craft", "execute_altering": "alter", "complete_altering_work": "alter",
               "execute_gathering": "gather"}       # 채집 100 from a material row (gather.py, user 2026-11-29)
KIND_LABEL = {"craft": "제작", "alter": "가공", "gather": "채집"}
EDITIONS = {"craft": 1, "alter": 1, "gather": 1}       # each kind's consent edition (order-ui.js KINDS - a test compares them)
ORDER_EDITION = EDITIONS["craft"]
WING = "정령의 날개"

# where the game usually puts the CLI: Program Files (x86) on the usual drives, then the Nexon launcher's default
# (Nexon\MabinogiMobile at a drive's root - a customer's PC 2026-12-06). exe() looks elsewhere first.
DEFAULT_EXES = [os.path.join("%s:\\" % d, "Program Files (x86)", "MabinogiMobile", "MabinogiMobile_CLI.exe") for d in "CDEF"] \
    + [os.path.join("%s:\\" % d, "Nexon", "MabinogiMobile", "MabinogiMobile_CLI.exe") for d in "CDEF"]
LAST_PATH = os.path.join(os.environ.get("LOCALAPPDATA", ""), "MabinogiMobileCLI", "last-response.json")
NO_WINDOW = {"creationflags": 0x08000000} if os.name == "nt" else {}   # no console flash per poll

EXIT_MEANING = {2: "usage_error", 3: "canceled", 4: "unknown_command", 5: "disconnected (게임 꺼짐 또는 'MM AI 에이전트 활성화' 꺼짐)"}


class MMError(Exception):
    """The CLI could not deliver the command (not running, toggle off, ...). code = its exit code;
    5 = the connector is closed (the game's "MM AI 에이전트 활성화" off - the game turns it off after a
    week unused - or no game): closed() says so."""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code

    def closed(self):
        return self.code == 5

    def missing(self):
        """The CLI itself was not found (code NOEXE) - the user may point at it (☰ → 커넥터 위치 지정…)."""
        return self.code == NOEXE


NOEXE = "noexe"

class GameError(Exception):
    """The game received the command and refused it."""

    def __init__(self, code, message, body=None):
        super().__init__("%s: %s" % (code, message))
        self.code, self.message, self.body = code, message, body


CLI_NAME = "MabinogiMobile_CLI.exe"
UNINSTALL = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
GAME_KEY = "MabinogiM"                  # the game's uninstall entry (InstallLocation = its folder)
GAME_TITLE = "마비노기 모바일"            # its DisplayName - for an entry under another key name
GAME_EXE = "mabinogimobile.exe"
_found = None                           # the CLI path once found (kept while it exists)
_missed = 0.0                           # when the last full search found nothing (searched again after MISS_WAIT)
MISS_WAIT = 30.0
BARE = "MabinogiMobile_CLI"             # exe() when nothing was found
# the path the user picked (☰ → 커넥터 위치 지정… - the app's settings, handed over at start and on a change)
_picked = os.environ.get("MOBINGI_CLI_PICKED") or None


def pick(path):
    """The user's own CLI path (None = none). Every cached answer goes: the next exe() looks again."""
    global _picked, _found, _missed
    _picked = path or None
    _found, _missed = None, 0.0


def forget():
    """The game window just appeared: a 'not found' is not kept - the next exe() looks again at once."""
    global _missed
    _missed = 0.0


def _cli_in(folder):
    if not folder:
        return None
    path = os.path.join(folder.strip().strip('"'), CLI_NAME)
    return path if os.path.isfile(path) else None


def _from_registry():
    """InstallLocation of the game's uninstall entry: HKLM WOW6432Node -> HKLM -> HKCU; by the key MabinogiM, then
    any entry whose DisplayName is the game's. Only a folder that holds the CLI counts. Any failure -> None."""
    try:
        import winreg
    except ImportError:
        return None
    roots = [(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
             (winreg.HKEY_LOCAL_MACHINE, UNINSTALL), (winreg.HKEY_CURRENT_USER, UNINSTALL)]

    def location(root, sub, name=None):
        try:
            with winreg.OpenKey(root, sub) as k:
                if name is not None:
                    title = str(winreg.QueryValueEx(k, "DisplayName")[0] or "")
                    if GAME_TITLE not in title:
                        return None
                return str(winreg.QueryValueEx(k, "InstallLocation")[0] or "")
        except OSError:
            return None

    for root, sub in roots:
        got = _cli_in(location(root, sub + "\\" + GAME_KEY))
        if got:
            return got
    for root, sub in roots:
        try:
            with winreg.OpenKey(root, sub) as k:
                names = [winreg.EnumKey(k, i) for i in range(winreg.QueryInfoKey(k)[0])]
        except OSError:
            continue
        for name in names:
            got = _cli_in(location(root, sub + "\\" + name, name))
            if got:
                return got
    return None


def _from_running():
    """The folder of a running MabinogiMobile.exe (process image path - no tasklist, no window). Any failure -> None."""
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        psapi = ctypes.WinDLL("psapi", use_last_error=True)
        pids = (wintypes.DWORD * 4096)()
        used = wintypes.DWORD()
        if not psapi.EnumProcesses(pids, ctypes.sizeof(pids), ctypes.byref(used)):
            return None
        k32.OpenProcess.restype = wintypes.HANDLE
        for pid in pids[:used.value // ctypes.sizeof(wintypes.DWORD)]:
            h = k32.OpenProcess(0x1000, False, pid)          # PROCESS_QUERY_LIMITED_INFORMATION
            if not h:
                continue
            try:
                buf = ctypes.create_unicode_buffer(1024)
                size = wintypes.DWORD(1024)
                if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)) \
                        and os.path.basename(buf.value).lower() == GAME_EXE:
                    got = _cli_in(os.path.dirname(buf.value))
                    if got:
                        return got
            finally:
                k32.CloseHandle(h)
    except Exception:
        return None
    return None


def _on_path():
    import shutil
    return shutil.which(CLI_NAME)


def exe():
    """The CLI: MOBINGI_CLI -> the user's pick (gone: quietly the next) -> the game's uninstall entry (registry) ->
    a running game's folder -> the default paths -> PATH. A found path is kept while it exists; nothing found is kept
    MISS_WAIT s (forget() / pick() end it sooner). Nothing found: BARE (_run says NOEXE)."""
    global _found, _missed
    env = os.environ.get("MOBINGI_CLI")
    if env:
        return env
    if _found and os.path.isfile(_found):
        return _found
    _found = None
    if _missed and time.monotonic() - _missed < MISS_WAIT:
        return BARE
    picked = _picked
    for find in (lambda: picked if picked and os.path.isfile(picked) else None,
                 _from_registry, _from_running, lambda: next((p for p in DEFAULT_EXES if os.path.isfile(p)), None),
                 _on_path):
        try:
            got = find()
        except Exception:
            got = None
        if got:
            _found, _missed = got, 0.0
            return got
    _missed = time.monotonic()
    return BARE


def encode_body(body):
    """ASCII passes through; anything else is base64'd so Windows cannot eat it."""
    if body is None or body == "":
        return None
    if isinstance(body, (dict, list)):
        body = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    if body.startswith("base64:"):
        return body
    try:
        body.encode("ascii")
        return body
    except UnicodeEncodeError:
        return "base64:" + base64.b64encode(body.encode("utf-8")).decode("ascii")


def call(command, body=None, log=False, fresh=False):
    """Run one free read and return its parsed body. (`log` is accepted for
    compatibility with mmlib and ignored: the widget never writes run logs.)
    fresh: never an answer the host's broker kept (a character check, the wings before an order)."""
    if command not in FREE_READS:
        raise PermissionError("위젯은 무료 조회 명령만 씁니다: %s" % command)
    data = _run(command, body, fresh=fresh)
    if isinstance(data, dict) and data.get("error"):
        raise GameError(data["error"], data.get("message", ""), data)
    return data


def order(command, body=None, consent=None):
    """정령의 날개 소모 기능: crafting, altering or the stop, each only with its kind's agreed edition.
    consent = {kind: edition} (a bare number: crafting's, as before); stop_action: any kind agreed.
    -> the body as it came, refusals included (invalid_count, blocked, overweight ... - orders.py branches on them)."""
    if command not in ORDER_COMMANDS:
        raise PermissionError("위젯이 지시하는 명령은 제작·가공·멈춤뿐입니다: %s" % command)
    if type(consent) is int:
        consent = {"craft": consent}
    if not isinstance(consent, dict):
        raise PermissionError("정령의 날개 소모 기능에 동의하지 않았습니다")
    ok = lambda k: type(consent.get(k)) is int and consent.get(k) == EDITIONS[k]   # (True == 1 in Python: a number, typed)
    kind = ORDER_KINDS.get(command)
    if not (ok(kind) if kind else any(ok(k) for k in EDITIONS)):
        raise PermissionError("정령의 날개 소모 기능에 동의하지 않았습니다" + (" — " + KIND_LABEL.get(kind, kind) if kind else ""))
    # (no last-response.json: the overlay's reads run meanwhile and that file may be one of theirs)
    # the action itself runs here as ever; the host's broker only hears it began and ended (its kept reads go)
    acted(command, "start")
    try:
        data = _run(command, body, last=False)
    finally:
        acted(command, "end")
    return data if isinstance(data, dict) else {"result": data}


# ---- the host's game broker (inside 모빙기 애드온 only - docs/game-broker-design.md, 2026-12-05): the host puts its
# door in this process's env (MOBINGI_GAME_BROKER / _TOKEN / _APP). Free reads go through it - the add-ons in the host
# share them (5 s at least); no answer within BROKER_WAIT s, or any trouble: the CLI directly, as standalone, and the
# door left alone for BROKER_SKIP s. Standalone (no env): exactly as before.
BROKER_WAIT = 0.5
BROKER_SKIP = 60
_broker_off_until = [0.0]


def _broker():
    url, token = os.environ.get("MOBINGI_GAME_BROKER"), os.environ.get("MOBINGI_GAME_TOKEN")
    if not url or not token or time.time() < _broker_off_until[0]:
        return None
    return url, token, os.environ.get("MOBINGI_GAME_APP") or "scroll-widget"


def _post(door, payload, wait):
    """One POST to the broker -> its JSON answer; OSError / ValueError on any trouble."""
    import http.client
    from urllib.parse import urlsplit
    url, token, app = door
    u = urlsplit(url)
    if u.hostname != "127.0.0.1" or not u.port:
        raise ValueError("not a local broker: %s" % url)
    conn = http.client.HTTPConnection(u.hostname, u.port, timeout=wait)
    try:
        conn.request("POST", "/v1/game", body=json.dumps(dict(payload, app=app)).encode("utf-8"),
                     headers={"content-type": "application/json", "x-mobingi-game-token": token})
        res = conn.getresponse()
        raw = res.read()
        if res.status != 200:
            raise OSError("broker %d" % res.status)
        return json.loads(raw.decode("utf-8"))
    finally:
        conn.close()


def _skip_broker():
    _broker_off_until[0] = time.time() + BROKER_SKIP


def acted(command, phase):
    """Tell the broker an action began / ended (its kept reads go). Never fails the action."""
    door = _broker()
    if not door:
        return
    try:
        _post(door, {"op": "acted", "command": command, "phase": phase}, BROKER_WAIT)
    except (OSError, ValueError):
        _skip_broker()


def _via_broker(command, argv, fresh):
    """-> (returncode, stdout bytes) from the broker, or None: the CLI directly."""
    door = _broker()
    if not door:
        return None
    try:
        r = _post(door, {"op": "call", "exe": argv[0], "argv": argv[1:], "fresh": bool(fresh)}, BROKER_WAIT)
    except (OSError, ValueError):
        _skip_broker()
        return None
    if not isinstance(r, dict) or not isinstance(r.get("code"), int) or r.get("killed"):
        return None                       # (the CLI not found, ... - the direct call says it as before)
    return r["code"], (r.get("stdout") or "").encode("utf-8")


def _run(command, body, last=True, fresh=False):
    """Send one command (call / order decide which) -> its parsed body as it came, a refusal included.
    MMError when the CLI could not deliver it. Exit 3 (canceled: another command replaced the action)
    is a body, not a failure to deliver. last: an empty stdout is read from the CLI's last-response.json.
    A free read (last) goes through the host's broker when there is one."""
    argv = [exe(), command]
    if argv[0] == BARE:
        raise MMError("%s -> %s를 찾지 못함" % (command, CLI_NAME), NOEXE)
    encoded = encode_body(body)
    if encoded is not None:
        argv.append(encoded)
    got = _via_broker(command, argv, fresh) if last and command in FREE_READS else None
    if got is None:
        try:
            proc = subprocess.run(argv, capture_output=True, **NO_WINDOW)
        except OSError as e:          # (MOBINGI_CLI or a kept path gone, ...: not a crash of the feed)
            pick(_picked)             # look again next time
            raise MMError("%s -> %s 실행 실패: %s" % (command, CLI_NAME, e), NOEXE)
        code, stdout = proc.returncode, proc.stdout
    else:
        code, stdout = got
    if code == 3:
        return {"error": "canceled", "message": "다른 명령이 이 행동을 대신함"}
    if code != 0:
        raise MMError("%s -> exit %d (%s)" % (command, code, EXIT_MEANING.get(code, "?")), code)
    out = stdout.decode("utf-8", "replace").strip()
    try:
        data = json.loads(out) if out else None
    except json.JSONDecodeError:
        data = None
    if data is None:
        if not last:
            raise MMError("%s -> unparseable response: %s" % (command, out[:200]))
        try:
            with open(LAST_PATH, encoding="utf-8") as fh:
                data = json.load(fh)
        except (OSError, json.JSONDecodeError):
            raise MMError("%s -> unparseable response: %s" % (command, out[:200]))
    return data


def rows(data):
    """The payload list of a response, whatever key wraps it ([] if none)."""
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        lists = [v for v in data.values() if isinstance(v, list)]
        if len(lists) == 1:
            return lists[0]
    return []


def ingredients(entry):
    """Crafting recipes list every ingredient; altering ones only what is short."""
    return entry.get("Ingredients") or entry.get("MissingIngredients") or []


def read_events(limit=400):
    """Today's run log (<runs>/<YYYY-MM-DD>.jsonl - paths.runs_dir), if whatever drives the game
    writes one - the mobingi workspace does. Missing = nothing ran."""
    try:
        with open(paths.runs(time.strftime("%Y-%m-%d") + ".jsonl"), encoding="utf-8") as fh:
            lines = fh.readlines()[-limit:]
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return out


def use_utf8_stdout():
    import sys
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
