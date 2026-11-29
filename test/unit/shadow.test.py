"""No function rebinds a name its module imported (2026-11-30: feed.build's `ledger = {}` hid the ledger module, and a
line added later called ledger.net on the dict - the feed died on every snapshot). Every src/*.py, by its syntax tree:
a local assignment, loop variable, with-target or parameter named like an import is a failure."""
import ast
import glob
import os
import sys

W = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ok = True
n = 0


def check(what, cond, extra=""):
    global ok, n
    n += 1
    print(("ok   " if cond else "FAIL ") + what + (f"  ({extra})" if extra else ""))
    if not cond:
        ok = False


def bound(target):
    """The plain names a target rebinds (a.b = / a[i] = rebind nothing)."""
    if isinstance(target, ast.Name):
        return [target.id]
    if isinstance(target, (ast.Tuple, ast.List)):
        return [x for e in target.elts for x in bound(e)]
    if isinstance(target, ast.Starred):
        return bound(target.value)
    return []


files = sorted(glob.glob(os.path.join(W, "src", "*.py")))
check("there are modules to look at", len(files) > 5, str(len(files)))
for path in files:
    tree = ast.parse(open(path, encoding="utf-8").read())
    imported = {a.asname or a.name.split(".")[0] for x in ast.walk(tree) if isinstance(x, (ast.Import, ast.ImportFrom)) for a in x.names}
    hits = []
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            continue
        args = fn.args.args + fn.args.kwonlyargs + fn.args.posonlyargs
        hits += ["%s(%s=)" % (getattr(fn, "name", "lambda"), a.arg) for a in args if a.arg in imported]
        for x in ast.walk(fn):
            targets = (x.targets if isinstance(x, ast.Assign) else [x.target] if isinstance(x, (ast.For, ast.comprehension, ast.AugAssign, ast.AnnAssign))
                       else [i.optional_vars for i in x.items if i.optional_vars is not None] if isinstance(x, ast.With) else [])
            hits += ["%s:%d %s" % (getattr(fn, "name", "lambda"), x.lineno, name) for t in targets for name in bound(t) if name in imported]
    check("%s: no function rebinds an imported name" % os.path.basename(path), not hits, ", ".join(hits))

print(f"{n} checks")
print("ALL OK" if ok else "SOME FAILED")
sys.exit(0 if ok else 1)
