"""창고 tab (user 2026-11-29) - no game, nothing of the user's:
- read_stock: one get_items, the places apart (inventory / character_storage / account_storage)
- week_need: one whole week (chars_target characters x every quest, nothing held) - reporting does not shrink it;
  shared products their own count; down the altering chain
- bought at the auction (합금강괴 · 상급 옷감 · 상급 가죽): its own need stays, its inputs drop out - in the 창고
  view and in the 재료 tab's netting (ledger.net bought)
- store_view: every material (no finished equipment), the places, 비축율 = held / week (over 100 % kept), a red dot
  for what the bag / character storage holds and account storage takes (not for 연금술 부스러기), others' holdings
"""
import json
import os
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-store-")
os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "data")
sys.path.insert(0, os.path.join(W, "src"))
import feed  # noqa: E402
import ledger  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


KEY = "1030|궁수"
SWORD, PARTS = "론 엣지소드S", "마법 유탄 부품"
RECIPES = {SWORD: {"kind": "craft", "per": 1, "ingredients": [("합금강괴", 2), ("강철괴", 5), ("연금술 부스러기", 1)]},
           PARTS: {"kind": "craft", "per": 5, "ingredients": [("마나석", 3)]}}


def record(reported=0, target=6):
    return {"version": 2, "week": "w", "goals": {}, "chars_target": target, "quests_per_item": None, "current": KEY,
            "chars": {KEY: {"name": "시험", "fp": {"weight": 1030, "job": "궁수"}, "items": {SWORD: {"reported": reported}},
                            "holdings": {}},
                      "999|보조": {"name": "보조", "fp": {"weight": 900, "job": "궁수"}, "items": {},
                                 "holdings": {"강철괴": 12}, "holdings_at": "2026-11-29 18:00:00"}}}


# read_stock: one read, the places apart
rows = [{"DisplayName": "강철괴", "Count": 40, "Location": "inventory"}, {"DisplayName": "강철괴", "Count": 100, "Location": "account_storage"},
        {"DisplayName": "합금강괴", "Count": 3, "Location": "character_storage"}]
feed.call = lambda cmd, body=None, log=False: {"items": rows}
places = {}
stock, scrolls, account = feed.read_stock(places)
check("read_stock: the total, account storage, and the places apart", stock["강철괴"] == 140 and account == {"강철괴": 100}
      and places == {"inventory": {"강철괴": 40}, "account_storage": {"강철괴": 100}, "character_storage": {"합금강괴": 3}}, json.dumps(places, ensure_ascii=False))
check("read_stock: as before without places (the 3 values)", feed.read_stock()[0] == stock)

# week_need
feed.STORE["bought"] = set()
w0 = feed.week_need(record(), RECIPES, 3)
check("week: 6 characters x 1 quest x 6 swords -> 강철괴 180 direct + 72 for 24 runs of 합금강괴 = 252", w0.get("강철괴") == 252 and w0.get("합금강괴") == 72, json.dumps(w0, ensure_ascii=False))
check("week: down the chain (동 광석 360, 석탄 ...), shared products their own count (유탄 부품 6 x 30 = 180)", w0.get("동 광석") == 360 and w0.get(PARTS) == 180)
check("week: reporting does not shrink it", feed.week_need(record(reported=1), RECIPES, 3) == w0)
check("week: chars_target sets it (3 characters: 강철괴 126)", feed.week_need(record(target=3), RECIPES, 3).get("강철괴") == 126)
feed.STORE["bought"] = {"합금강괴"}
w1 = feed.week_need(record(), RECIPES, 3)
check("bought 합금강괴: its own need stays (72), its inputs drop out (강철괴 252 -> 180, 동 광석 -> none)", w1.get("합금강괴") == 72 and w1.get("강철괴") == 180 and not w1.get("동 광석"),
      json.dumps(w1, ensure_ascii=False))
r = {x["name"]: x for x in ledger.net({"합금강괴": 10}, {}, {}, {}, {}, {}, bought={"합금강괴"})}
check("ledger.net bought: no altering runs, the row says so (the 재료 tab nets the same way)", r["합금강괴"]["alter_runs"] == 0 and r["합금강괴"]["bought"] and "강철괴" not in r)
feed.STORE["bought"] = set()

# store_view
pl = {"inventory": {"강철괴": 40, "연금술 부스러기": 5}, "character_storage": {"합금강괴": 3}, "account_storage": {"강철괴": 600}}
v = feed.store_view(record(), KEY, RECIPES, {}, pl["account_storage"], pl)
rw = {x["name"]: x for x in v["rows"]}
check("view: no finished equipment (론 엣지소드S is not a row)", SWORD not in rw)
check("view: 강철괴 inv 40 · acc 600 + 3 from the 합금강괴 3 held (credit) -> 643 / 252 = 255% (over 100 % kept)", rw["강철괴"]["inv"] == 40 and rw["강철괴"]["acc"] == 600 and rw["강철괴"]["credit"] == 3 and rw["강철괴"]["ratio"] == round(643 / 252, 3))
check("view: red dot - 합금강괴 in character storage, account storage short (0 / 72)", rw["합금강괴"]["dot"] and not rw["합금강괴"]["blue"] and rw["합금강괴"]["char"] == 3)
check("view: blue dot - 강철괴 in the bag while account storage holds a week (600 / 252): the row only",
      rw["강철괴"]["blue"] and not rw["강철괴"]["dot"] and rw["강철괴"]["acc_ratio"] == round(600 / 252, 3))
check("view: account storage alone under 100 % with the bag making it over: still red (the dot is account only)",
      (lambda r: r["dot"] and r["ratio"] >= 1 and r["acc_ratio"] < 1)({x["name"]: x for x in feed.store_view(record(), KEY, RECIPES, {}, {"강철괴": 200}, {"inventory": {"강철괴": 100}, "account_storage": {"강철괴": 200}})["rows"]}["강철괴"]))
check("view: 연금술 부스러기 in the bag - not storable, no dot, its note", not rw["연금술 부스러기"]["dot"] and not rw["연금술 부스러기"]["storable"] and rw["연금술 부스러기"]["note"])
check("view: the tab's dot", v["dot"] is True)
check("view: shared products first", v["rows"][0]["shared"])
check("view: another character's last seen holdings (보조 강철괴 12)", any(o["name"] == "보조" and o["n"] == 12 for o in rw["강철괴"]["others"]))
v2 = feed.store_view(record(), KEY, RECIPES, {}, {"강철괴": 600}, {"account_storage": {"강철괴": 600}})
check("view: all in account storage -> no dot anywhere", v2["dot"] is False)
check("view: the auction choices offered (catalog auction: + 상급 목재), none on", v["auction"] == ["합금강괴", "상급 옷감", "상급 가죽", "상급 목재"] and v["bought"] == [])
check("view: a row with a need has no reason (why)", rw["강철괴"]["why"] is None)
feed.STORE["bought"] = {"합금강괴"}
rb = {x["name"]: x for x in feed.store_view(record(), KEY, RECIPES, {}, {}, {})["rows"]}
check("view, 합금강괴 bought: 동 광석 has no need - why names the bought material",
      rb["동 광석"]["need"] == 0 and rb["동 광석"]["ratio"] is None and rb["동 광석"]["why"] == "합금강괴 경매 구매로 빠짐", json.dumps(rb["동 광석"], ensure_ascii=False))
rb = {x["name"]: x for x in feed.store_view(record(), KEY, RECIPES, {}, {}, {"inventory": {"동 광석": 5}})["rows"]}
check("...동 광석 in the bag with no need: blue, not red (no reason to move it)", rb["동 광석"]["blue"] and not rb["동 광석"]["dot"])
feed.STORE["bought"] = set()
per = w0[PARTS] // 6                                  # one character's whole week of 유탄 부품 (count x quests)
sv = lambda inv: {x["name"]: x for x in feed.store_view(record(), KEY, RECIPES, {}, {PARTS: 96}, {"inventory": {PARTS: inv}, "account_storage": {PARTS: 96}})["rows"]}[PARTS]
p = sv(per)
check(f"유탄 부품 {per} in the bag = this character's unreported share: kept there - blue, not red (account 96 short of a week)",
      p["keep"] == per and p["blue"] and not p["dot"], json.dumps(p, ensure_ascii=False))
p = sv(per + 20)
check("...20 over that share: red (the over part is to move)", p["keep"] == per and p["dot"] and not p["blue"], json.dumps(p, ensure_ascii=False))
feed.STORE["bought"] = set()

# the 비축율 counts what is held above (user 2026-11-29): a product's stock is its inputs' stock too
feed.STORE["bought"] = set()
wk = feed.week_need(record(), RECIPES, 3)
cv = lambda acc, bought=(): (feed.STORE.__setitem__("bought", set(bought)), {x["name"]: x for x in feed.store_view(record(), KEY, RECIPES, {}, acc, {"account_storage": acc})["rows"]})[1]
c1 = cv({PARTS: wk[PARTS]})
check(f"유탄 부품 a whole week ({wk[PARTS]}) held -> 마나석 (none of its own) 100 %: credit = parts x 3 / 5",
      c1["마나석"]["held"] == 0 and c1["마나석"]["credit"] == wk[PARTS] * 3 // 5 and c1["마나석"]["ratio"] == 1.0 and c1["마나석"]["credit_from"] == {PARTS: wk[PARTS]},
      json.dumps(c1["마나석"], ensure_ascii=False))
check("...the dots stay with real account storage (마나석: no dot, acc_ratio 0)", not c1["마나석"]["dot"] and not c1["마나석"]["blue"] and c1["마나석"]["acc_ratio"] == 0)
c2 = cv({"강철괴": 30})
check("강철괴 30 held -> 철괴 30 (3 per 3), 석탄 40 (4 per 3), 철 광석 100 (through 철괴: 10 per 3)",
      c2["철괴"]["credit"] == 30 and c2["석탄"]["credit"] == 40 and c2["철 광석"]["credit"] == 100, json.dumps({k: c2[k]["credit"] for k in ("철괴", "석탄", "철 광석")}, ensure_ascii=False))
c3 = cv({"합금강괴": 30}, {"합금강괴"})
check("합금강괴 held but bought at the auction: not opened up - no credit below it", c3["강철괴"]["credit"] == 0 and c3["동 광석"]["credit"] == 0)
c4 = cv({"합금강괴": 30})
check("...not bought: 합금강괴 30 -> 강철괴 30, and on down (철괴 30 through 강철괴) - each held product once",
      c4["강철괴"]["credit"] == 30 and c4["철괴"]["credit"] == 30 and c4["동 광석"]["credit"] == 150, json.dumps({k: c4[k]["credit"] for k in ("강철괴", "철괴", "동 광석")}, ensure_ascii=False))
feed.STORE["bought"] = set()

# all_materials (계정 재료 tab): mine = this character's bag + character storage; what the auction took out
pl = {"inventory": {"강철괴": 40}, "character_storage": {"강철괴": 5, "합금강괴": 3}, "account_storage": {"강철괴": 100}}
feed.STORE["bought"] = set()
a0 = {r["name"]: r for r in feed.all_materials(record(), KEY, RECIPES, {"강철괴": 145, "합금강괴": 3}, {"강철괴": 100}, None, pl)["rows"]}
check("all_materials: mine = bag + character storage (강철괴 40 + 5, 합금강괴 3), nothing cut", a0["강철괴"]["mine"] == 45 and a0["합금강괴"]["mine"] == 3
      and all(r["cut"] == 0 and not r["zero"] for r in a0.values()), json.dumps({k: [v["mine"], v["cut"]] for k, v in a0.items()}, ensure_ascii=False))
feed.STORE["bought"] = {"합금강괴"}
a1 = {r["name"]: r for r in feed.all_materials(record(), KEY, RECIPES, {"강철괴": 145, "합금강괴": 3}, {"강철괴": 100}, None, pl)["rows"]}
feed.STORE["bought"] = set()
check("...합금강괴 bought: its own row keeps its need; 강철괴 loses what went into it (cut, by 합금강괴)",
      a1["합금강괴"]["need"] == a0["합금강괴"]["need"] and a1["합금강괴"]["cut"] == 0
      and a1["강철괴"]["cut"] == a0["강철괴"]["need"] - a1["강철괴"]["need"] > 0 and a1["강철괴"]["cut_by"] == "합금강괴" and not a1["강철괴"]["zero"],
      json.dumps({k: [v["need"], v["cut"], v["cut_by"]] for k, v in a1.items()}, ensure_ascii=False))
gone = [k for k, v in a1.items() if v["zero"]]
check("...a material only under 합금강괴: kept as a zero row (need 0, cut = its old need), not dropped",
      gone and all(a1[k]["need"] == 0 and a1[k]["cut"] == a0[k]["need"] and a1[k]["cut_by"] == "합금강괴" for k in gone), json.dumps(gone, ensure_ascii=False))

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
