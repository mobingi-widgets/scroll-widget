"""Merge candidates for a fingerprint never seen before (user 2026-12-13 - 캐릭6 bought a bag, 930 -> 1030, and its
=캐릭6 was the 4th candidate, cut by the overlay's first 3):
- ws.identify: the same job with a smaller bag first, then the same weight with another job, then the same job with a
  bag as big or bigger; inside each, the most recently seen first
- a record saved with the old order (before this fix) reads in the new order: feed.build's characters and
  widget.py's status rows; the record itself is left as it was (installed copies read the same file)
"""
import copy
import json
import os
import sys
import tempfile

sys.dont_write_bytecode = True
W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="widget-cand-")
os.environ["MOBINGI_WIDGET_DATA"] = os.path.join(TMP, "data")
sys.path.insert(0, os.path.join(W, "src"))
import weekly_scrolls as ws  # noqa: E402

ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


def fp(weight, job):
    return {"weight": weight, "job": job, "combat": None}


def char(name, weight, job, seen):
    return {"name": name, "named": True, "fp": fp(weight, job), "provisional": False, "candidates": [],
            "first_seen": "2026-11-01T00:00:00", "last_seen": seen, "items": {}}


# the user's case: three 1030 characters of other jobs, and 캐릭6 - key 830|궁수 (its first bag), 930 now
data = ws.load()
data["chars"] = {
    "1030|장궁병": char("캐릭1", 1030, "장궁병", "2026-12-12T10:00:00"),
    "1030|듀얼블레이드": char("캐릭2", 1030, "듀얼블레이드", "2026-12-12T11:00:00"),
    "1030|석궁사수": char("캐릭3", 1030, "석궁사수", "2026-12-12T12:00:00"),
    "830|궁수": char("캐릭6", 930, "궁수", "2026-12-11T09:00:00"),
}
key = ws.identify(data, fp(1030, "궁수"))
c = data["chars"][key]
check("a new 1030 궁수: provisional, all four as candidates", key == "1030|궁수" and c["provisional"] and len(c["candidates"]) == 4,
      json.dumps([key, c["candidates"]], ensure_ascii=False))
check("...캐릭6 (the same job, a smaller bag) first - in the overlay's first 3", c["candidates"][0] == "830|궁수",
      json.dumps(c["candidates"], ensure_ascii=False))
check("...then the same weight, other jobs, the most recently seen first",
      c["candidates"][1:] == ["1030|석궁사수", "1030|듀얼블레이드", "1030|장궁병"], json.dumps(c["candidates"], ensure_ascii=False))

# a job change: the same weight comes before the same job with a bag as big (bags do not shrink)
d2 = ws.load()
d2["chars"] = {
    "1030|궁수": char("궁수 하나", 1030, "궁수", "2026-12-12T10:00:00"),
    "1030|장궁병": char("바뀐 캐릭", 1030, "장궁병", "2026-12-10T10:00:00"),
    "830|석궁사수": char("작은 가방", 830, "석궁사수", "2026-12-12T09:00:00"),
}
k2 = ws.identify(d2, fp(1030, "석궁사수"))
check("the three ranks: same job + smaller bag, then same weight (newest first), no shrinking bag mistaken",
      d2["chars"][k2]["candidates"] == ["830|석궁사수", "1030|궁수", "1030|장궁병"], json.dumps(d2["chars"][k2]["candidates"], ensure_ascii=False))
d3 = ws.load()
d3["chars"] = {"1030|궁수": char("큰 가방 궁수", 1030, "궁수", "2026-12-12T10:00:00"),
               "830|장궁병": char("다른 직업", 830, "장궁병", "2026-12-12T11:00:00"),
               "830|궁수x": char("같은 가방 궁수", 830, "궁수", "2026-12-12T12:00:00")}
order = ws.order_candidates(d3, fp(830, "궁수"), ["1030|궁수", "830|궁수x", "830|장궁병"])
check("...the same job with a bag as big or bigger last", order == ["830|장궁병", "830|궁수x", "1030|궁수"], json.dumps(order, ensure_ascii=False))
check("...unknown keys dropped", ws.order_candidates(d3, fp(830, "궁수"), ["gone", "830|장궁병"]) == ["830|장궁병"])

# a record saved before this fix: the old order (dict order - 캐릭6 last) stays in the file, read in the new order
old = copy.deepcopy(data)
old["chars"][key]["candidates"] = ["1030|장궁병", "1030|듀얼블레이드", "1030|석궁사수", "830|궁수"]
saved = copy.deepcopy(old)
import feed  # noqa: E402
try:
    out = feed.build(old, key, {}, {}, {}, {}, {}, feed.ExpTracker(old["week"]), {}, {"week": old["week"], "chars": {}})
    me = next(x for x in out["chars"] if x["key"] == key)
    got = [x["key"] for x in me["candidates"]]
    check("an old record: feed.build gives the overlay 캐릭6 first (=캐릭6 among the first 3)",
          got == ["830|궁수", "1030|석궁사수", "1030|듀얼블레이드", "1030|장궁병"], json.dumps(got, ensure_ascii=False))
except Exception as e:                         # (the check says what broke)
    check("an old record: feed.build gives the overlay 캐릭6 first", False, repr(e))
import widget  # noqa: E402
try:
    res = widget.summary_lines(old)
    obj = res[-1] if isinstance(res, tuple) else res
    row = next(r for r in obj["chars"] if r["key"] == key)
    check("...widget.py status (agents) in the same order", row["candidates"][0] == "830|궁수", json.dumps(row["candidates"], ensure_ascii=False))
except Exception as e:
    check("...widget.py status (agents) in the same order", False, repr(e))
check("...the record itself unchanged (installed copies read the same file)", old == saved)

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
