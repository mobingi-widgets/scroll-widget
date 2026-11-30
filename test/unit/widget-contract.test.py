"""widget.py's contract (1.5.0) - the agents' window, run as agents run it (a child process, its stdout and exit code).
- capabilities is JSON, and commands / doc come from that same definition (SPEC)
- exit codes 0 · 2 · 4 · 5, every error a code + a message (--json: {"error", "message", ...})
- --json shapes of status / show / version / log and of what changes the record (set → ok, char, item, field, old, new)
- requiresConfirm (merge · confirm · delete · new-week, and catalog remove): without --yes nothing is written
- notify: 5 with no overlay; 0 when one is up - a stand-in for the overlay's single-instance lock (a message-only
  window, never on screen) titled with the test's own settings folder
Nothing touches the user's data: a copy of src/ in a temp folder (catalog.json is the program's), MOBINGI_WIDGET_DATA,
MOBINGI_WIDGET_USER_DATA and APPDATA all in that folder, a made-up record (demo names)."""
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # the app (test/unit/ is in it)
LIST = "--list" in sys.argv
ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    if not cond or LIST:
        print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False
    return bool(cond)


TMP = tempfile.mkdtemp(prefix="widget-contract-")
SRC = os.path.join(TMP, "prog", "src")
DATA = os.path.join(TMP, "data")
UD = os.path.join(TMP, "userdata")
os.makedirs(SRC)
os.makedirs(DATA)
os.makedirs(UD)
for f in os.listdir(os.path.join(W, "src")):
    if f.endswith(".py") or f == "catalog.json":
        shutil.copy2(os.path.join(W, "src", f), SRC)
WIDGET = os.path.join(SRC, "widget.py")
REC = os.path.join(DATA, "weekly_scrolls.json")
EDITS = os.path.join(DATA, "widget_edits.jsonl")
NOTIFY = os.path.join(DATA, "widget_notify.jsonl")
CAT = os.path.join(SRC, "catalog.json")
ENV = {**os.environ, "MOBINGI_WIDGET_DATA": DATA, "MOBINGI_WIDGET_USER_DATA": UD, "APPDATA": os.path.join(TMP, "appdata"),
       "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"}

A, B, C = "1800|검술사", "1900|수도사", "100|?"
RECORD = {"version": 2, "week": "2026-11-23", "goals": {}, "current": A, "note": None, "chars_target": 1, "quests_per_item": None,
          "chars": {
              A: {"name": "데모론", "named": True, "fp": {"weight": 1800, "job": "검술사", "combat": 5000}, "provisional": False,
                  "candidates": [], "first_seen": "2026-11-23 10:00:00", "last_seen": "2026-11-29 10:00:00", "items": {}},
              B: {"name": "수도사 (가방 1,900)", "named": False, "fp": {"weight": 1900, "job": "수도사", "combat": 5100},
                  "provisional": True, "candidates": [A], "first_seen": "2026-11-29 11:00:00", "last_seen": "2026-11-29 11:00:00",
                  "items": {"론 엣지소드S": {"bought": 1, "used": 0, "reported": 0, "bag": 1}}},
              C: {"name": "? (가방 100)", "named": False, "fp": {"weight": 100, "job": "?", "combat": None}, "provisional": True,
                  "candidates": [], "first_seen": "2026-11-29 12:00:00", "last_seen": "2026-11-29 12:00:00", "items": {}},
          }}


def reset():
    with open(REC, "w", encoding="utf-8") as fh:
        json.dump(RECORD, fh, ensure_ascii=False)
    for p in (EDITS, NOTIFY):
        if os.path.exists(p):
            os.unlink(p)


def raw(p):
    try:
        with open(p, "rb") as fh:
            return fh.read()
    except OSError:
        return None


def rec():
    with open(REC, encoding="utf-8") as fh:
        return json.load(fh)


def run(*args):
    r = subprocess.run([sys.executable, "-B", "-X", "utf8", WIDGET, *args], env=ENV, capture_output=True,
                       encoding="utf-8", timeout=60, cwd=TMP)
    return r.returncode, r.stdout, r.stderr


def jrun(*args):
    code, out, err = run(*args, "--json")
    try:
        return code, json.loads(out)
    except ValueError:
        return code, {"__not_json__": out + err}


def untouched(what, *args, want_code=None):
    """A call that must write nothing: the record, the edit log and the catalog stay byte for byte."""
    before = (raw(REC), raw(EDITS), raw(CAT))
    code, obj = jrun(*args)
    after = (raw(REC), raw(EDITS), raw(CAT))
    if want_code is not None:
        check(f"{what}: exit {want_code}", code == want_code, f"{code} {obj}")
    check(f"{what}: nothing written", before == after)
    return code, obj


# ------------------------------------------------------------------ the stand-in overlay (message-only window)

def message_window(title):
    from ctypes import wintypes
    user32, kernel32 = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")
    WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    user32.DefWindowProcW.restype = ctypes.c_ssize_t
    user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [("style", wintypes.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                    ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HICON), ("hCursor", wintypes.HANDLE),
                    ("hbrBackground", wintypes.HBRUSH), ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR)]
    kernel32.GetModuleHandleW.restype = wintypes.HMODULE
    hinst = kernel32.GetModuleHandleW(None)
    if not getattr(message_window, "proc", None):
        message_window.proc = WNDPROC(lambda h, m, w, l: user32.DefWindowProcW(h, m, w, l))
        wc = WNDCLASSW()
        wc.lpfnWndProc = message_window.proc
        wc.hInstance = hinst
        wc.lpszClassName = "Chrome_MessageWindow"
        user32.RegisterClassW(ctypes.byref(wc))
    user32.CreateWindowExW.restype = wintypes.HWND
    user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int,
                                       ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
    h = user32.CreateWindowExW(0, "Chrome_MessageWindow", title, 0, 0, 0, 0, 0, wintypes.HWND(-3), None, hinst, None)
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    return h, (lambda: user32.DestroyWindow(wintypes.HWND(h))), (lambda: bool(user32.IsWindowVisible(wintypes.HWND(h))))


try:
    reset()
    # -------------------------------------------------------------- capabilities = the one definition
    code, out, err = run("capabilities")
    try:
        caps = json.loads(out)
    except ValueError:
        caps = None
    check("capabilities: exit 0, JSON without --json", code == 0 and isinstance(caps, dict), out[:200] + err[-300:])
    caps = caps or {"commands": [], "errors": {}, "exitCodes": {}}
    code2, caps2 = jrun("capabilities")
    check("capabilities --json: the same object", code2 == 0 and caps2 == caps)
    cmds = caps.get("commands", [])
    names = [c.get("Command") for c in cmds]
    check("capabilities: version, exitCodes, errors, options, fields, commands",
          all(k in caps for k in ("version", "exitCodes", "errors", "options", "fields", "commands")), sorted(caps))
    check("exit codes as the game CLI: 0 · 2 · 4 · 5", sorted(caps["exitCodes"]) == ["0", "2", "4", "5"], sorted(caps["exitCodes"]))
    keys = {"Command": str, "Description": str, "Usage": str, "ArgsExample": str, "OutputExample": str, "Note": str, "Errors": list,
            "writes": bool, "undoable": bool, "requiresConfirm": bool}
    bad = [c.get("Command") for c in cmds if set(c) != set(keys) or any(not isinstance(c[k], t) for k, t in keys.items())]
    check("every command: Command, Description, Usage, ArgsExample, OutputExample, Note, Errors, writes, undoable, requiresConfirm", not bad, bad)
    check("the commands there are", {"capabilities", "commands", "doc", "status", "show", "set", "add", "rename", "merge", "confirm", "delete",
                                     "note", "goal", "quests-per-item", "chars-target", "main", "catalog", "version", "where", "new-week", "notify",
                                     "log", "undo"} == set(names), names)
    confirm = sorted(c["Command"] for c in cmds if c["requiresConfirm"])
    check("requiresConfirm: confirm · delete · merge · new-week", confirm == ["confirm", "delete", "merge", "new-week"], confirm)
    readonly = sorted(c["Command"] for c in cmds if not c["writes"])
    check("read-only (writes false): capabilities commands doc status show version where log",
          readonly == sorted(["capabilities", "commands", "doc", "status", "show", "version", "where", "log"]), readonly)
    check("undoable only where it writes", all(c["writes"] for c in cmds if c["undoable"]))
    unknown = sorted({e for c in cmds for e in c["Errors"] if e not in caps["errors"]})
    check("every error a command names is in the errors table", not unknown, unknown)
    check("errors: exit 2 · 4 · 5, with when / do", all(v.get("exit") in (2, 4, 5) and v.get("when") and v.get("do") for v in caps["errors"].values()))
    for code_name in ("unknown_character", "ambiguous_character", "unknown_item", "ambiguous_item", "bad_field", "bad_value",
                      "nothing_to_undo", "overlay_not_running", "unknown_command", "usage"):
        check(f"errors table has {code_name}", code_name in caps["errors"])

    code, out, _ = run("commands")
    want = ["%-16s %s" % (c["Command"], c["Description"]) for c in cmds]
    check("commands: one line per capabilities command, its Description, same order", code == 0 and out.splitlines() == want,
          "\n".join(out.splitlines()[:3]))
    code, obj = jrun("commands")
    check("commands --json: [{Command, Description}] from the same", obj == [{"Command": c["Command"], "Description": c["Description"]} for c in cmds])
    same_doc, text_doc = [], []
    for c in cmds:
        code, obj = jrun("doc", c["Command"])
        if code != 0 or obj != c:
            same_doc.append(c["Command"])
        code, out, _ = run("doc", c["Command"])
        lines = out.splitlines()
        if not (code == 0 and lines[0] == ("widget.py %s %s" % (c["Command"], c["Usage"])).rstrip() and c["Description"] in out
                and (not c["Note"] or c["Note"] in out) and (not c["ArgsExample"] or c["ArgsExample"] in out)
                and (("--yes" in out and "사용자 승인" in out) == c["requiresConfirm"] or (c["Command"] == "catalog" and "--yes" in out))):
            text_doc.append(c["Command"])
    check("doc <명령> --json = that capabilities entry, for every command", not same_doc, same_doc)
    check("doc <명령>: Usage, Description, Note, example from it; the --yes line on requiresConfirm only", not text_doc, text_doc)
    sys.path.insert(0, SRC)
    os.environ.update({k: ENV[k] for k in ("MOBINGI_WIDGET_DATA", "MOBINGI_WIDGET_USER_DATA", "APPDATA")})
    import widget  # noqa: E402  (the temp copy)
    check("in the program: capabilities() hands out SPEC itself (one definition)", widget.capabilities()["commands"] is widget.SPEC)
    check("version in capabilities = widget.VERSION", caps["version"] == widget.VERSION, caps["version"])

    # -------------------------------------------------------------- exit codes, error codes and messages
    code, obj = untouched("unknown command", "frob", want_code=4)
    check("unknown command: error unknown_command + a message", obj.get("error") == "unknown_command" and obj.get("message"), obj)
    code, out, _ = run("frob")
    check("unknown command, text: 오류 [unknown_command]: …", code == 4 and out.startswith("오류 [unknown_command]: "), out)
    untouched("doc of an unknown command", "doc", "frob", want_code=4)
    code, obj = untouched("set with 3 arguments", "set", ".", "론 엣지소드S", "bought", want_code=2)
    check("...usage + the Usage line", obj.get("error") == "usage" and obj.get("usage") == widget.SPECS["set"]["Usage"], obj)
    code, obj = untouched("unknown character", "set", "없는이름", "론 엣지소드S", "bought", "3", want_code=2)
    check("...unknown_character, candidates = the record's characters, says to ask the user",
          obj.get("error") == "unknown_character" and {c["key"] for c in obj.get("candidates", [])} == {A, B, C}
          and "사용자에게" in obj.get("message", ""), obj)
    code, obj = untouched("ambiguous character ('가방' is in two names)", "show", "가방", want_code=2)
    check("...ambiguous_character with the two", obj.get("error") == "ambiguous_character"
          and {c["key"] for c in obj.get("candidates", [])} == {B, C}, obj)
    code, obj = untouched("ambiguous item ('엣지')", "set", ".", "엣지", "bought", "3", want_code=2)
    check("...ambiguous_item with both 엣지소드", obj.get("error") == "ambiguous_item" and sorted(obj.get("candidates", [])) == ["론 엣지소드S", "크레센트 엣지소드"], obj)
    code, obj = untouched("unknown item", "set", ".", "없는품목", "bought", "3", want_code=2)
    check("...unknown_item, candidates = the catalog", obj.get("error") == "unknown_item" and "론 엣지소드S" in obj.get("candidates", []), obj)
    code, obj = untouched("bad field", "set", ".", "론 엣지소드S", "sold", "3", want_code=2)
    check("...bad_field", obj.get("error") == "bad_field" and obj.get("allowed") == ["bought", "used", "reported"], obj)
    for what, args in (("not a number", ("set", ".", "론 엣지소드S", "bought", "셋")), ("below 0", ("set", ".", "론 엣지소드S", "bought", "-1")),
                       ("a date that is not one", ("new-week", "2026-13-01")), ("--level", ("notify", "x", "--level", "loud")),
                       ("merge into itself", ("merge", "데모론", A))):
        code, obj = untouched(f"bad value ({what})", *args, want_code=2)
        check(f"...bad_value ({what})", obj.get("error") == "bad_value" and obj.get("message"), obj)
    code, obj = untouched("undo with nothing to undo", "undo", want_code=2)
    check("...nothing_to_undo", obj.get("error") == "nothing_to_undo", obj)
    with open(REC, encoding="utf-8") as fh:
        nocur = json.load(fh)
    nocur["current"] = None
    with open(REC, "w", encoding="utf-8") as fh:
        json.dump(nocur, fh, ensure_ascii=False)
    code, obj = untouched("'.' before the overlay saw anyone", "show", ".", want_code=2)
    check("...no_current_character", obj.get("error") == "no_current_character", obj)
    reset()

    # -------------------------------------------------------------- --json shapes, and the text that stays
    code, obj = jrun("status")
    check("status --json: week, percent, chars[], overlayRunning false (no overlay for this folder)",
          code == 0 and obj.get("week") == "2026-11-23" and isinstance(obj.get("percent"), int) and len(obj.get("chars", [])) == 3
          and obj.get("current") == A and obj.get("overlayRunning") is False and obj.get("edits") == 0, obj)
    row = next((c for c in obj.get("chars", []) if c["key"] == B), {})
    check("status --json: a character row", row.get("name") == "수도사 (가방 1,900)" and row.get("provisional") is True and row.get("candidates") == [A]
          and row.get("bought") == 1 and isinstance(row.get("leftToBuy"), list) and row.get("current") is False, row)
    code, out, _ = run("status")
    check("status text as before (first line 주간 … · ◆ on the current one)", code == 0 and out.startswith("주간 2026-11-23 · 전체 0% ")
          and "◆ 데모론 [1800|검술사]" in out and "⚠ 확인 필요" in out, out)
    code, obj = jrun("show", "수도사")
    it = next((r for r in obj.get("items", []) if r["item"] == "론 엣지소드S"), {})
    check("show --json: key, name, items[]", code == 0 and obj.get("key") == B and it.get("bought") == 1 and it.get("bag") == 1 and it.get("edited") == [], obj)
    code, obj = jrun("version")
    check("version --json", code == 0 and obj.get("version") == widget.VERSION and obj.get("recordFormat") == 2
          and os.path.normcase(obj.get("data", "")) == os.path.normcase(DATA) and obj.get("overlayRunning") is False, obj)

    code, obj = jrun("set", "데모론", "론 엣지", "bought", "3", "--by", "시험")
    check("set --json: {ok, char, item, field, old, new}", code == 0 and obj.get("ok") is True and obj.get("applied") is True and obj.get("char") == A
          and obj.get("item") == "론 엣지소드S" and obj.get("field") == "bought" and obj.get("old") == 0 and obj.get("new") == 3, obj)
    check("...changes: the one count (not the ✎ bookkeeping)",
          obj.get("changes") == [{"path": ["chars", A, "items", "론 엣지소드S", "bought"], "old": 0, "new": 3}], obj.get("changes"))
    r = rec()["chars"][A]["items"]["론 엣지소드S"]
    check("...written, with ✎ by 시험", r["bought"] == 3 and r["edited"]["bought"]["by"] == "시험", r)
    code, obj = jrun("set", "데모론", "론 엣지", "bought", "3")
    check("set to the same value: ok, applied false, no changes, exit 0", code == 0 and obj.get("applied") is False and obj.get("changes") == [], obj)
    code, out, _ = run("add", ".", "론 엣지", "used", "-5")
    check("add text as before: '<이름> · <품목> · <칸> old → new' then the change", code == 0
          and out.splitlines()[0] == "데모론 · 론 엣지소드S · used 0 → 0" and out.splitlines()[1:] == ["바뀐 것 없음"], out)
    code, out, _ = run("add", ".", "론 엣지", "used", "2")
    check("add +2: the count line and the path", code == 0 and out.splitlines() == ["데모론 · 론 엣지소드S · used 0 → 2",
                                                                                   f"  chars/{A}/items/론 엣지소드S/used: 0 → 2"], out)
    code, obj = jrun("log")
    check("log --json: newest last, by / cmd / changes / undone", code == 0 and [e["cmd"] for e in obj] == ["set 데모론 론 엣지 bought 3", "add . 론 엣지 used 2"]
          and obj[0]["by"] == "시험" and obj[0]["undone"] is False and isinstance(obj[0]["id"], int), obj)
    code, obj = jrun("undo")
    check("undo --json: what it undid and the changes", code == 0 and obj.get("applied") is True and [e["cmd"] for e in obj.get("undone", [])] == ["add . 론 엣지 used 2"]
          and {"path": ["chars", A, "items", "론 엣지소드S", "used"], "old": 2, "new": 0} in obj.get("changes", []), obj)
    code, obj = jrun("log")
    check("log --json: the undone one marked", [e["undone"] for e in obj] == [False, True, False], obj)

    # -------------------------------------------------------------- --yes
    for what, args, effect in (("delete", ("delete", "? (가방"), lambda d: C not in d["chars"]),
                               ("merge", ("merge", "수도사", "데모론"), lambda d: B not in d["chars"] and d["chars"][A]["fp"]["weight"] == 1900),
                               ("confirm", ("confirm", "수도사"), lambda d: d["chars"][B]["provisional"] is False),
                               ("new-week", ("new-week", "2026-11-30"), lambda d: d["week"] == "2026-11-30")):
        reset()
        code, obj = untouched(f"{what} without --yes", *args, want_code=0)
        check(f"{what} without --yes: needsConfirm, not applied, the changes it would make, rerun … --yes",
              obj.get("needsConfirm") is True and obj.get("applied") is False and obj.get("changes") and obj.get("rerun", "").endswith(" --yes"), obj)
        code, out, _ = run(*args)
        check(f"{what} without --yes, text: says to ask the user and rerun with --yes", code == 0 and "사용자 승인 후 --yes" in out.splitlines()[0], out)
        check(f"{what} without --yes: the record as it was", rec() == RECORD)
        code, obj = jrun(*args, "--yes")
        check(f"{what} --yes: applied", code == 0 and obj.get("applied") is True and effect(rec()), obj)
        code, obj = jrun("undo")
        check(f"{what} --yes: undo puts it back", code == 0 and {k: v for k, v in rec().items() if k not in ("updated_at", "updated_by")} == RECORD,
              json.dumps(rec(), ensure_ascii=False)[:300])
    reset()
    cat0 = raw(CAT)
    code, obj = untouched("catalog remove without --yes (not undoable)", "catalog", "remove", "전문 캠프파이어 키트", want_code=0)
    check("...needsConfirm, file catalog", obj.get("needsConfirm") is True and obj.get("file") == "catalog" and obj.get("changes"), obj)
    code, obj = jrun("catalog", "remove", "전문 캠프파이어 키트", "--yes")
    check("catalog remove --yes: gone from catalog.json (the temp copy)", code == 0 and obj.get("applied") is True
          and "전문 캠프파이어 키트" not in json.loads(raw(CAT))["items"], obj)
    code, obj = jrun("undo")
    check("...undo does not touch the catalog (nothing_to_undo)", code == 2 and obj.get("error") == "nothing_to_undo" and raw(CAT) != cat0, obj)
    with open(CAT, "wb") as fh:
        fh.write(cat0)
    code, obj = jrun("catalog")
    check("catalog --json: catalog.json itself", code == 0 and json.loads(cat0)["items"] == obj.get("items"), str(obj)[:200])
    code, obj = untouched("catalog item, new without --town", "catalog", "item", "새 품목", "--skill", "목공", want_code=2)
    check("...usage", obj.get("error") == "usage", obj)

    # -------------------------------------------------------------- 5: not delivered
    code, obj = jrun("notify", "데모 알림 하나", "--level", "warn")
    lines = (raw(NOTIFY) or b"").decode("utf-8").splitlines()
    check("notify, no overlay for this folder: exit 5, overlay_not_running, queued", code == 5 and obj.get("error") == "overlay_not_running"
          and obj.get("queued") is True and obj.get("shown") is False and "사용자에게" in obj.get("message", ""), obj)
    check("...and the line is in the queue", len(lines) == 1 and json.loads(lines[0])["text"] == "데모 알림 하나" and json.loads(lines[0])["level"] == "warn", lines)
    code, out, _ = run("notify", "또 하나")
    check("notify, no overlay, text: exit 5, 오류 [overlay_not_running]", code == 5 and out.startswith("오류 [overlay_not_running]: "), out)
    if os.name == "nt":
        h, close, visible = message_window(os.path.join(TMP, "other-app"))
        code, obj = jrun("notify", "다른 앱만 떠 있음")
        check("an Electron app of another folder is up: still 5", code == 5, obj)
        close()
        h, close, visible = message_window(UD.upper() + "\\")
        check("stand-in overlay: a message-only window, never on screen", h and not visible())
        code, obj = jrun("notify", "데모 알림 둘", "--sec", "3")
        check("notify with the overlay up (its lock window; case and a trailing \\ do not matter): exit 0, shown",
              code == 0 and obj.get("ok") is True and obj.get("shown") is True and obj.get("sec") == 3, obj)
        code, out, _ = run("notify", "데모 알림 셋")
        check("...text as before: 알림 보냄 (info): …", code == 0 and out.strip() == "알림 보냄 (info): 데모 알림 셋", out)
        code, obj = jrun("status")
        check("status --json: overlayRunning true", obj.get("overlayRunning") is True, obj.get("overlayRunning"))
        close()
        code, obj = jrun("notify", "닫은 뒤")
        check("overlay gone again: 5", code == 5, obj)
    os.makedirs(REC + ".tmp")       # the record cannot be written (its temp file's name is taken by a folder)
    code, obj = untouched("record cannot be written", "set", ".", "론 엣지소드S", "bought", "2", want_code=5)
    check("...cannot_write", obj.get("error") == "cannot_write" and obj.get("file") == "weekly_scrolls.json", obj)
    os.rmdir(REC + ".tmp")

    code, out, _ = run("--help")
    check("--help: the docstring, exit 0", code == 0 and "capabilities" in out.splitlines()[2], out[:200])
except Exception as exc:      # noqa: BLE001
    import traceback
    check("exception", False, traceback.format_exc())
finally:
    shutil.rmtree(TMP, ignore_errors=True)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
