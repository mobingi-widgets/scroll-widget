"""The host's game broker from the widget's side (game.py, docs/game-broker-design.md 2026-12-05): a stand-in broker (a
local HTTP server speaking its POST /v1/game) and a stand-in CLI (subprocess.run counted - never the game).
- standalone (no MOBINGI_GAME_* env): every read is the CLI directly, nothing posted - as before
- in the host: a free read goes to the broker (exe, argv, app, token), its answer parsed as the CLI's; fresh passed on;
  exit 5 from the broker = MMError closed()
- an order (game.order): the CLI directly, the broker told it began and ended
- the broker slow (past BROKER_WAIT), refusing (403), or gone: the CLI directly at once, the door left alone BROKER_SKIP s
- orders.fresh(): game.call with fresh=True; a test's read stand-in as it is"""
import http.server
import json
import os
import sys
import threading
import time

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(W, "src"))
for k in ("MOBINGI_GAME_BROKER", "MOBINGI_GAME_TOKEN", "MOBINGI_GAME_APP", "MOBINGI_CLI"):
    os.environ.pop(k, None)
os.environ["MOBINGI_CLI"] = r"C:\nowhere\MabinogiMobile_CLI.exe"
import game  # noqa: E402
import orders  # noqa: E402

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


# ---- the stand-in CLI
direct = []


class Proc:
    def __init__(self, code, out):
        self.returncode, self.stdout, self.stderr = code, out, b""


def fake_run(argv, **kw):
    direct.append(argv[1:])
    if argv[1] == "execute_crafting":
        return Proc(0, json.dumps({"result": "completed", "craftCount": 1}).encode())
    return Proc(0, json.dumps({"from": "cli", "cmd": argv[1]}).encode())


game.subprocess.run = fake_run

# ---- the stand-in broker
posts = []
mode = {"delay": 0, "status": 200, "code": 0}
TOKEN = "t" * 48


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])).decode("utf-8"))
        posts.append({"body": body, "token": self.headers.get("x-mobingi-game-token"), "host": self.headers.get("host"), "path": self.path})
        if mode["delay"]:
            time.sleep(mode["delay"])
        if mode["status"] != 200:
            self.send_response(mode["status"]); self.end_headers(); return
        if body.get("op") == "acted":
            out = {"ok": True}
        else:
            out = {"code": mode["code"], "stdout": json.dumps({"from": "broker", "cmd": body["argv"][0]}) if mode["code"] == 0 else "", "stderr": "", "from": "run"}
        data = json.dumps(out).encode("utf-8")
        try:
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except OSError:
            pass


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
PORT = srv.server_address[1]

# standalone
r = game.call("get_inventory")
check("standalone (no env): the CLI directly, nothing posted", r["from"] == "cli" and len(direct) == 1 and not posts)
game.order("execute_crafting", {"displayName": "x", "craftCount": 1}, consent={"craft": game.EDITIONS["craft"]})
check("...an order too, and no broker told", len(direct) == 2 and not posts)

# in the host
os.environ.update(MOBINGI_GAME_BROKER="http://127.0.0.1:%d" % PORT, MOBINGI_GAME_TOKEN=TOKEN, MOBINGI_GAME_APP="scroll-widget")
direct.clear()
r = game.call("get_items", "통나무")
p = posts[-1] if posts else {}
check("in the host: a free read through the broker, its answer as the CLI's", r.get("from") == "broker" and not direct, str(r))
check("...the request: POST /v1/game, the token, op call, exe, argv (body base64'd as for the CLI), app, fresh false",
      p.get("path") == "/v1/game" and p.get("token") == TOKEN and p["body"]["op"] == "call" and p["body"]["exe"] == os.environ["MOBINGI_CLI"]
      and p["body"]["argv"][0] == "get_items" and p["body"]["argv"][1].startswith("base64:") and p["body"]["app"] == "scroll-widget"
      and p["body"]["fresh"] is False and p.get("host") == "127.0.0.1:%d" % PORT, json.dumps(p, ensure_ascii=False))
game.call("get_my_info", fresh=True)
check("fresh=True passed on", posts[-1]["body"]["fresh"] is True)
mode["code"] = 5
try:
    game.call("get_activity")
    closed = False
except game.MMError as exc:
    closed = exc.closed()
check("the broker says exit 5: MMError closed() as from the CLI", closed and not direct)
mode["code"] = 0

# an order: the CLI directly, the broker told
posts.clear()
body = game.order("execute_crafting", {"displayName": "x", "craftCount": 1}, consent={"craft": game.EDITIONS["craft"]})
check("an order: the CLI directly (never through the broker)", direct and direct[-1][0] == "execute_crafting" and body.get("result") == "completed")
check("...the broker told it began and ended", [(q["body"]["op"], q["body"].get("phase"), q["body"].get("command")) for q in posts]
      == [("acted", "start", "execute_crafting"), ("acted", "end", "execute_crafting")], str([q["body"] for q in posts]))

# slow -> directly, then left alone for a while
direct.clear(); posts.clear()
mode["delay"] = game.BROKER_WAIT + 0.4
t0 = time.time()
r = game.call("get_inventory")
took = time.time() - t0
check("the broker past BROKER_WAIT: the CLI directly", r["from"] == "cli" and len(direct) == 1 and took < game.BROKER_WAIT + 0.3, "%.2f s" % took)
mode["delay"] = 0
posts.clear()
r = game.call("get_inventory")
check("...then the door left alone (BROKER_SKIP): directly, nothing posted", r["from"] == "cli" and not posts and len(direct) == 2)
game._broker_off_until[0] = 0

# refused -> directly, left alone
direct.clear()
mode["status"] = 403
r = game.call("get_inventory")
check("the broker refuses (403): the CLI directly", r["from"] == "cli" and len(direct) == 1)
check("...left alone", game._broker_off_until[0] > time.time() + game.BROKER_SKIP - 5)
mode["status"] = 200
game._broker_off_until[0] = 0

# gone -> directly
srv.shutdown(); srv.server_close()
direct.clear()
t0 = time.time()
r = game.call("get_inventory")
check("the broker gone: the CLI directly, quickly", r["from"] == "cli" and len(direct) == 1 and time.time() - t0 < game.BROKER_WAIT + 0.3)
game._broker_off_until[0] = 0
try:
    game.order("execute_crafting", {"displayName": "x", "craftCount": 1}, consent={"craft": game.EDITIONS["craft"]})
    acted_ok = True
except Exception:
    acted_ok = False
check("...an order still runs (telling the broker never fails it)", acted_ok and direct[-1][0] == "execute_crafting")

# not a local door: ignored
game._broker_off_until[0] = 0
os.environ["MOBINGI_GAME_BROKER"] = "http://example.com:80"
direct.clear()
r = game.call("get_inventory")
check("a door that is not 127.0.0.1: never used", r["from"] == "cli")

# orders.fresh
seen = []
game_call = game.call
game.call = lambda command, body=None, log=False, fresh=False: seen.append((command, fresh)) or {}
orders.game.call = game.call
f = orders.fresh(game.call)
f("get_my_info")
stand_in = lambda command, body=None: "x"
check("orders.fresh(game.call): fresh=True", seen == [("get_my_info", True)], str(seen))
check("orders.fresh(a stand-in): the stand-in itself", orders.fresh(stand_in) is stand_in)
game.call = game_call

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
