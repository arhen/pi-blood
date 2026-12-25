"""record <base-url> <home>: drives $PI through one prompt and prints its screens. compare <blood> <real>...: tells them apart."""
import os, re, sys
MARK = "@@FRAME@@\n"
def record(base, home):
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../test/tui.py")
    s = open(path).read()
    def put(old, new):
        nonlocal s
        assert s.count(old) == 1, old
        s = s.replace(old, new)
    # A read can end inside an escape sequence or a frame: leave what is unfinished for the next screen.
    put('    s = raw.decode("utf8", "replace")\n', '    s = raw.decode("utf8", "replace")\n    s = __import__("re").sub(r"\\x1b(\\[[0-9;?<>=]*|\\][^\\x07]*)?$", "", s)\n')
    put('if s == "?": print(screen()); continue', 'if s == "?":\n        for _ in range(20):\n            if raw.count(b"\\x1b[?2026h") <= raw.count(b"\\x1b[?2026l"): break\n            pump(0.01)\n        print("@@FRAME@@"); print(screen()); continue')
    steps = ["@0.15", "?"] * int(os.environ.get("FRAMES", "60"))
    if os.environ.get("ESC"): steps.insert(2 * int(os.environ["ESC"]), "\\x1b")
    sys.argv = ["tui.py", base, home, "@3", "?"] if os.environ.get("RESUMED") else ["tui.py", base, home, "@2", "go\\r"] + steps
    exec(compile(s, path, "exec"), {"__name__": "__main__"})
def frames(path):
    out = []
    for f in open(path, errors="replace").read().split(MARK)[1:]:
        f = [l.rstrip() for l in f.split("\n")]
        k = [i for i, l in enumerate(f) if l.strip() == "go"]
        if not k: continue
        f = f[k[-1] + 1:]
        f = f[:next((i for i, l in enumerate(f) if l.startswith("──")), len(f))]
        f = [re.sub(r"(\d+m )?\d+(\.\d+)?s\b", "Ns", l) for l in f]
        while f and not f[0]: f.pop(0)
        # The full screen fills up with blank rows; elsewhere the gap above the editor counts.
        while f and not f[-1] and (os.environ.get("MODE") == "fullscreen" or not any(f)): f.pop()
        if f and (not out or out[-1] != f): out.append(f)
    return out
def compare(blood, real, *more):
    a, b = frames(real), frames(blood)
    if not a or not b:
        print("no frames:", "real" if not a else "blood"); print(open(real if not a else blood, errors="replace").read()[-600:]); return 1
    # What has streamed so far differs by chance; the shape of a frame does not.
    shape = lambda f: "\n".join(re.sub(r"(•|[├└]─) .* · preparing", r"\1 X · preparing", l) for l in f)
    known, bad = {shape(f) for r in (real, *more) for f in frames(r)}, 0
    for i, f in enumerate(b):
        if shape(f) not in known: bad += 1; print(f"--- frame {i} is none of pi's:\n" + "\n".join(f))
    if a[-1] != b[-1]: bad += 1; print("--- pi ends with:\n" + "\n".join(a[-1]))
    print(f"{len(b)} frames, {bad} differ"); return bad > 0
def same(live, resumed):
    # Only the run's duration is not part of what a session keeps.
    a, b = ([l for l in frames(f)[-1] if "Worked for" not in l] for f in (live, resumed))
    while a and not a[-1]: a.pop()
    if a == b: print("same as live"); return 0
    print("--- live:\n" + "\n".join(a) + "\n--- resumed:\n" + "\n".join(b)); return 1
if sys.argv[1] == "record": record(*sys.argv[2:4])
else: sys.exit({"compare": compare, "same": same}[sys.argv[1]](*sys.argv[2:]))
