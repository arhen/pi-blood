"""Compares pi-blood with upstream pi and other ports of pi on one mock model server. macOS, Python 3.13.

    bench/fetch.sh                                      the pinned releases, in /tmp/pi-bench
    python3 -I bench/compare.py [-n 15] [-j jobs] [-s sides] [-o raw.json] [--https https://example.com]

Rules that keep it honest:
- Every program is a published release with its default settings, the same custom model and an empty home of its own.
  Only what a job cannot do without is added: codemode where it is optional, and --yolo where tools ask first.
- Every run is checked: what the program sent to the model must hold all messages, the right tool results, the skills.
  A program that fails or lacks the feature gets "-", never a time.
- One uncounted run per job first, then rounds in which every program runs once, in random order. Every run waits until
  the rest of the machine uses less than 30% of the cores.
- Right before each counted run the same program runs uncounted, so its file is in memory. macOS drops idle files when
  memory is short, and reading one back can take longer than the start itself. "page-ins" shows whether that worked.
- Medians. "vs pi-blood" divides a program's median by pi-blood's, with a 95% bootstrap interval: above 1, pi-blood
  needs less. When the interval holds 1 there is no difference to speak of.
- Memory is the footprint that Activity Monitor shows. Resident size also counts file pages that programs share.
  For printed replies it is the program alone: bloodborne's curl, one per request, comes on top.
The model is a mock on plain HTTP, so TLS and the network are missing: --https measures one rejected request to a host.
"""
import argparse, ctypes, fcntl, json, os, random, re, select, shutil, signal, statistics, struct, subprocess, tempfile, termios, threading, time, warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ap = argparse.ArgumentParser()
ap.add_argument("-n", type=int, default=15)
ap.add_argument("-j", default="")
ap.add_argument("-s", default="")
ap.add_argument("-o", default="")
ap.add_argument("--https", default="")
opt = ap.parse_args()
DIR = os.environ.get("BENCH_DIR", "/tmp/pi-bench")
CODEMODE = ["-e", "builtin:codemode", "--tools", "+codemode"]
MODEL, SPLIT = ["--model", "mock/bench-model"], ["--provider", "mock", "--model", "bench-model"]
SIDES = {
    "pi": dict(bin=DIR + "/pi/node_modules/.bin/pi", conf=".pi/agent", model=MODEL, code=CODEMODE),
    "pi on Node 26": dict(bin=DIR + "/pi/node_modules/.bin/pi", conf=".pi/agent", model=MODEL, code=CODEMODE, path=DIR + "/node26/bin:"),
    "pi standalone": dict(bin=DIR + "/pi-standalone/pi/pi", conf=".pi/agent", model=MODEL, code=CODEMODE),
    "pi-rust": dict(bin=DIR + "/pi-rust/pi-v1.4.7-aarch64-apple-darwin/pi", conf=".pi/agent", model=MODEL, code=["--tools", "+codemode"]),
    "rpi": dict(bin=DIR + "/rpi/rpi", conf=".rpi/agent", model=SPLIT, code=None, skills=".rpi/agent/skills"),
    "pi_agent_rust": dict(bin=DIR + "/pi_agent_rust/pi", conf=".pi/agent", model=SPLIT + ["--yolo"], code=None, url="/v1/messages"),
    # It sends requests through curl unless told otherwise.
    "bloodborne": dict(bin=DIR + "/bloodborne/bloodborne-v0.5.2-macos-arm64/bloodborne", conf=".pi/agent", model=MODEL, code=None),
    "bloodborne native": dict(bin=DIR + "/bloodborne/bloodborne-v0.5.2-macos-arm64/bloodborne", conf=".pi/agent", model=MODEL, code=None, env={"BLOODBORNE_TRANSPORT": "native"}),
    "PiG": dict(bin=DIR + "/pig/pig-0.9.6-darwin-arm64/pig", conf=".pig/agent", model=MODEL, code=CODEMODE),
    "pi-blood": dict(bin=os.environ.get("PI", DIR + "/pi-blood/pi-blood"), conf=".pi-blood", model=MODEL, code=[]),
}
if "BEFORE" in os.environ: SIDES["before"] = dict(SIDES["pi-blood"], bin=os.environ["BEFORE"])
if opt.s: SIDES = {n: s for n, s in SIDES.items() if n in opt.s.split(",")}

LOOP = "let x = 0; for (let i = 0; i < 2e7; i++) x = (x * 31 + i) % 1000003; return x"
CALLS = 'let n = 0; for (let i = 0; i < 300; i++) n += (await tools.read({ path: "f0.txt" })).length; return "sum " + n'
KEYS = [chr(c) for c in range(0x100, 0x17F)]  # Letters that no program draws by itself.
END = chr(0x17F)
# Listens to what a run does, as extensions that log or guard do, and marks each result so that the job can tell it ran.
EXTENSION = """export default (pi) => {
  for (const e of ["message_start", "message_end", "turn_start", "turn_end", "tool_call", "tool_execution_start", "tool_execution_end"]) pi.on(e, () => {});
  pi.on("tool_result", (event) => ({ content: [...event.content, { type: "text", text: "SEEN" }] }));
}
"""
FILE = "".join("line %d of the file\n" % i for i in range(200))


class Wrong(Exception): pass


def need(ok, *why):
    if not ok: raise Wrong(" ".join(map(str, why))[:600])


# The model

class Seen: requests, conns, sent, plan, text, pace = [], 0, 0, [], ["done"], 0


def sse(kind, **more): return b"event: %s\ndata: %s\n\n" % (kind.encode(), json.dumps({"type": kind, **more}).encode())


class Mock(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    def log_message(self, *a): pass
    def setup(self):
        super().setup()
        Seen.conns += 1
    def part(self, data): self.wfile.write(b"%x\r\n%s\r\n" % (len(data), data))
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["content-length"]))
        Seen.requests.append(raw)
        step = raw.count(b'"tool_result"')
        call = Seen.plan[step] if step < len(Seen.plan) else None
        head = sse("message_start", message={"id": "m", "type": "message", "role": "assistant", "model": "bench-model", "content": [], "stop_reason": None, "usage": {"input_tokens": 1, "output_tokens": 1}})
        head += sse("content_block_start", index=0, content_block={"type": "tool_use", "id": "t%d" % step, "name": call[0], "input": {}} if call else {"type": "text", "text": ""})
        deltas = [sse("content_block_delta", index=0, delta=d) for d in ([{"type": "input_json_delta", "partial_json": json.dumps(call[1])}] if call else [{"type": "text_delta", "text": t} for t in Seen.text])]
        tail = sse("content_block_stop", index=0) + sse("message_delta", delta={"stop_reason": "tool_use" if call else "end_turn"}, usage={"output_tokens": 1}) + sse("message_stop")
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("transfer-encoding", "chunked")
        self.end_headers()
        try:
            if Seen.pace and not call:
                self.part(head)
                begun = time.monotonic()
                for i, d in enumerate(deltas):
                    time.sleep(max(0, begun + i * Seen.pace - time.monotonic()))
                    self.part(d)
                Seen.sent = time.monotonic()
                self.part(tail)
            else:
                self.part(head + b"".join(deltas) + tail)
                Seen.sent = time.monotonic()
            self.wfile.write(b"0\r\n\r\n")
        except OSError: pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Mock)
server.daemon_threads = True
server.handle_error = lambda *a: None
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = "http://127.0.0.1:%d" % server.server_port


def expect(plan=(), text=("done",), pace=0):
    Seen.requests, Seen.conns, Seen.plan, Seen.text, Seen.pace = [], 0, list(plan), list(text), pace


def results(raw):
    """The texts of the tool results in a request."""
    found = []
    for m in json.loads(raw)["messages"]:
        for c in m["content"] if isinstance(m["content"], list) else []:
            if c.get("type") == "tool_result":
                need(not c.get("is_error"), "a tool failed:", c)
                found.append(c["content"] if isinstance(c["content"], str) else "".join(p.get("text", "") for p in c["content"]))
    return found


# The programs

tmp = os.path.realpath(tempfile.mkdtemp(prefix="pi-bench-", dir="/tmp"))
WORK, PROJECT = tmp + "/work", tmp + "/project"
for d in (WORK, PROJECT, tmp + "/bin"): os.makedirs(d)
# Only the system's tools and these: bloodborne asks another agent that it finds on the PATH for its models at each start.
for tool in ("node", "fd", "rg"):
    if shutil.which(tool): os.symlink(os.path.realpath(shutil.which(tool)), tmp + "/bin/" + tool)
PATH = tmp + "/bin:/usr/bin:/bin:/usr/sbin:/sbin"


def home(name, kind="plain", url=URL):
    """A home that stays for all runs of a kind, so caches a program keeps are warm."""
    s, h = SIDES[name], "%s/%s-%s" % (tmp, re.sub(r"\W+", "-", name), kind)
    conf = h + "/" + s["conf"]
    if not os.path.exists(h):
        os.makedirs(conf)
        os.makedirs(h + "/tmp")
        model = {"id": "bench-model", "name": "bench", "contextWindow": 1000000, "maxTokens": 32000}
        json.dump({"providers": {"mock": {"api": "anthropic-messages", "baseUrl": url + s.get("url", ""), "apiKey": "bench-key", "models": [model]}}}, open(conf + "/models.json", "w"))
        json.dump({"quietStartup": True}, open(conf + "/settings.json", "w"))
        for i in range(50 if kind == "project" else 0):
            d = "%s/%s/skill-%02d" % (h, s.get("skills", ".agents/skills"), i)
            os.makedirs(d)
            open(d + "/SKILL.md", "w").write("---\nname: skill-%02d\ndescription: Does the thing number %d. Use when the user asks for it.\n---\n" % (i, i) + "Text of the skill.\n" * 100)
    return {"PATH": s.get("path", "") + PATH, "HOME": h, "TMPDIR": h + "/tmp", "PI_OFFLINE": "1", "RPI_OFFLINE": "1", "PIG_OFFLINE": "1", "TERM": "xterm-256color", "COLORTERM": "truecolor", "LANG": "en_US.UTF-8", "SHELL": "/bin/bash", **s.get("env", {})}


libc = ctypes.CDLL(None, use_errno=True)
_base = (ctypes.c_uint32 * 2)()
libc.mach_timebase_info(_base)
TICK = _base[0] / _base[1] / 1e9


def rusage(pid):
    """cpu seconds, wakeups, footprint MB, highest footprint MB, page-ins: rusage_info_v4 of sys/resource.h."""
    b = (ctypes.c_uint64 * 64)()
    if libc.proc_pid_rusage(pid, 4, ctypes.byref(b)): return None
    f = b[2:]
    return (f[0] + f[1]) * TICK, f[3], f[7] / 1048576, f[28] / 1048576, f[4]


def busy(seconds=0.12):
    """The share of all cores in use."""
    def ticks():
        b, n = (ctypes.c_uint32 * 4)(), ctypes.c_uint32(4)
        need(libc.host_statistics(HOST, 3, b, ctypes.byref(n)) == 0, "host_statistics")
        return list(b)
    a = ticks()
    time.sleep(seconds)
    user, system, idle, nice = (y - x for x, y in zip(a, ticks()))
    return 1 - idle / max(1, user + system + idle + nice)


def quiet():
    """Waits until other programs leave the machine alone. Returns whether they did within a minute."""
    global waited
    began = time.monotonic()
    while (now := busy()) > QUIET and time.monotonic() - began < 60: time.sleep(0.5)
    waited += time.monotonic() - began
    return now <= QUIET


HOST, QUIET, waited = libc.mach_host_self(), 0.3, 0


def tree(pid):
    kids = {}
    for line in subprocess.run(["/bin/ps", "-axo", "pid=,ppid="], capture_output=True, text=True).stdout.splitlines():
        a, b = line.split()
        kids.setdefault(int(b), []).append(int(a))
    todo, found = [pid], []
    while todo:
        found.append(todo.pop())
        todo += kids.get(found[-1], [])
    return found


def total(pid): return [sum(c) for c in zip(*filter(None, map(rusage, tree(pid))))]


def run(name, *args, kind="plain", cwd=WORK, url=URL, says=b"done"):
    s, env = SIDES[name], home(name, kind, url)
    began = time.monotonic()
    p = subprocess.Popen([s["bin"], *s["model"], *args], cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    out = p.stdout.read()
    os.waitid(os.P_PID, p.pid, os.WEXITED | os.WNOWAIT)
    took, peak = time.monotonic() - began, rusage(p.pid)
    _, _, use = os.wait4(p.pid, 0)
    p.returncode = 0
    need(says in out, "answered", out[-300:])
    return {"ms": took * 1000, "cpu ms": (use.ru_utime + use.ru_stime) * 1000, "peak MB": peak[3], "peak resident MB": use.ru_maxrss / 1048576, "page-ins": peak[4]}


ESCAPE = re.compile(rb"\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|[P_^][^\x1b]*\x1b\\|\[[0-?]*[ -/]*[@-~]|[ -/]*[0-~])")
QUERY = re.compile(rb"\x1b\](10|11|4;\d+);\?(?:\x07|\x1b\\)|\x1b\[\?u|\x1b\[c|\x1b\[6n|\x1b\[\?2026\$p")
ANSWER = {b"\x1b[?u": b"\x1b[?0u", b"\x1b[c": b"\x1b[?62;22c", b"\x1b[6n": b"\x1b[1;1R", b"\x1b[?2026$p": b"\x1b[?2026;2$y"}


class Term:
    """A program in a 100x30 terminal. It does not echo, so a letter that comes back was drawn by the program."""
    def __init__(t, name, *args, silent=False):
        s, env = SIDES[name], home(name)
        argv = [s["bin"], *s["model"], *args]
        t.fd, inner = os.openpty()
        fcntl.ioctl(inner, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 100, 0, 0))
        mode = termios.tcgetattr(inner)
        mode[3] &= ~termios.ECHO
        termios.tcsetattr(inner, termios.TCSANOW, mode)
        t.silent, t.data, t.drawn, t.began = silent, bytearray(), None, time.monotonic()
        t.pid = os.fork()
        if t.pid == 0:
            try:
                os.login_tty(inner)
                os.chdir(WORK)
                os.execvpe(argv[0], argv, env)
            finally: os._exit(127)
        os.close(inner)
    def __enter__(t): return t
    def __exit__(t, *a):
        for p in reversed(tree(t.pid)):
            try: os.kill(p, signal.SIGKILL)
            except ProcessLookupError: pass
        os.close(t.fd)
        os.waitpid(t.pid, 0)
    def type(t, text): os.write(t.fd, text.encode())
    def until(t, mark=None, seconds=20.0):
        """Reads until the mark is drawn and returns that moment, or for so many seconds."""
        mark, at, end = mark and mark.encode(), max(0, len(t.data) - 1), time.monotonic() + seconds
        while (left := end - time.monotonic()) > 0:
            if not select.select([t.fd], [], [], left)[0]: break
            try: new = os.read(t.fd, 65536)
            except OSError: raise Wrong("the program ended: %r" % bytes(t.data[-300:]))
            now = time.monotonic()
            if not t.silent:
                for m in QUERY.finditer(new):
                    os.write(t.fd, ANSWER.get(m[0]) or b"\x1b]" + m[1] + (b";rgb:1010/1010/1010\x07" if m[1] == b"11" else b";rgb:e0e0/e0e0/e0e0\x07"))
            t.data += new
            if not t.drawn and len(b"".join(ESCAPE.sub(b"", bytes(t.data)).split())) >= 3: t.drawn = now
            if mark and mark in t.data[at:]: return now
        need(not mark, "never drew", mark and mark.decode(), bytes(t.data[-300:]))
    def ready(t, shows=None):
        """Milliseconds until a letter typed right at the start is drawn, and the text `shows` too."""
        t.type(KEYS[0])
        typed = t.until(KEYS[0])
        if shows and shows.encode() not in t.data: typed = t.until(shows)
        return (typed - t.began) * 1000
    def keys(t, letters):
        """Milliseconds from each key to its letter on the screen, typed as fast as a quick typist."""
        waits = []
        for k in letters:
            began = time.monotonic()
            t.type(k)
            waits.append((t.until(k) - began) * 1000)
            t.until(seconds=0.05)
        return {"key ms": statistics.median(waits), "slow key ms": sorted(waits)[int(len(waits) * 0.95)]}


# The jobs

def reply(n):
    expect()
    got = run(n, "--no-session", "-p", "hi")
    need(len(Seen.requests) == 1, len(Seen.requests), "requests")
    return {**got, "request bytes": len(Seen.requests[0])}


def session(n):
    top, id = tmp + "/sessions-" + re.sub(r"\W+", "-", n), "0198c0de-0000-7000-8000-000000000001"
    # rpi finds a session only below a directory named after the project.
    d = top + "/-" + re.sub(r"[/.]", "-", WORK) + "--"
    shutil.rmtree(top, ignore_errors=True)
    os.makedirs(d)
    file = "%s/2026-01-01T00-00-00-000Z_%s.jsonl" % (d, id)
    open(file, "w").write(LONG_RPI if n == "rpi" else LONG)
    if n == "rpi": open(file + ".progress.jsonl", "w").write(json.dumps({"format": "assistant-progress-v1", "session_id": id, "state": {"sequence": 2000, "frames": []}}) + "\n")
    return ["--session-dir", top, "--session", id] if n == "rpi" else ["--session", file]


def long_session():
    at, use = "2026-01-01T00:00:00.000Z", {"input": 1, "output": 1, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 2, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
    lines, parent = [{"type": "session", "version": 3, "id": "0198c0de-0000-7000-8000-000000000001", "timestamp": at, "cwd": WORK}], None
    for i in range(2000):
        m = {"role": "user", "content": "question %d " % i + "word " * 40, "timestamp": 1767225600000 + i} if i % 2 == 0 else {
            "role": "assistant", "content": [{"type": "text", "text": "answer %d " % i + "word " * 60}], "api": "anthropic-messages", "provider": "mock",
            "model": "bench-model", "stopReason": "stop", "usage": use, "timestamp": 1767225600000 + i}
        lines.append({"type": "message", "id": "%08x" % i, "parentId": parent, "timestamp": at, "message": m})
        parent = "%08x" % i
    return "\n".join(map(json.dumps, lines)) + "\n"


def long_session_rpi():
    """The same messages in rpi's own format; it does not read pi's."""
    lines, parent = [{"kind": "header", "version": 4, "id": "0198c0de-0000-7000-8000-000000000001", "createdAt": 1767225600000, "cwd": WORK, "progressFormat": "assistant-progress-v1"}], None
    for i, line in enumerate(LONG.splitlines()[1:]):
        m, id = json.loads(line)["message"], "0198c0de-0001-7000-8000-%012x" % i
        lines.append({"kind": "entry", "lane": "main", "type": "message", "id": id, "seq": i + 1, "parentId": parent, "timestamp": m["timestamp"], "message": {"kind": m["role"], **m}})
        parent = id
    return "\n".join(map(json.dumps, lines)) + "\n"


LONG = long_session()
LONG_RPI = long_session_rpi()


def resume(n):
    expect()
    got = run(n, *session(n), "-p", "hi")
    sent = len(json.loads(Seen.requests[-1])["messages"])
    need(sent == 2001, "sent", sent, "messages")
    return got


def bash(n):
    expect([("bash", {"command": "echo out-%d" % i}) for i in range(20)])
    got = run(n, "--no-session", "-p", "hi")
    out = results(Seen.requests[-1])
    need(len(out) == 20 and all("out-%d" % i in o for i, o in enumerate(out)), out)
    return {**got, "connections": Seen.conns}


def extension(n):
    open(tmp + "/listen.js", "w").write(EXTENSION)
    expect([("bash", {"command": "echo out-%d" % i}) for i in range(20)])
    got = run(n, "-e", tmp + "/listen.js", "--no-session", "-p", "hi")
    out = results(Seen.requests[-1])
    need(len(out) == 20 and all("out-%d" % i in o and "SEEN" in o for i, o in enumerate(out)), "the extension did not run:", out)
    return got


def files(n):
    for i in range(10): open("%s/f%d.txt" % (WORK, i), "w").write(FILE)
    def edit(i):
        old, new = "line 150 of the file\n", "changed %d\n" % i
        return {"path": "f%d.txt" % i, "oldText": old, "newText": new} if n == "pi_agent_rust" else {"path": "f%d.txt" % i, "edits": [{"oldText": old, "newText": new}]}
    expect([c for i in range(10) for c in (("read", {"path": "f%d.txt" % i}), ("edit", edit(i)))])
    got = run(n, "--no-session", "-p", "hi")
    out = results(Seen.requests[-1])
    need(len(out) == 20 and all("line 199 of the file" in o for o in out[::2]), out)
    for i in range(10):
        need(open("%s/f%d.txt" % (WORK, i)).read() == FILE.replace("line 150 of the file", "changed %d" % i), "file", i, "is wrong")
    return got


def output(n):
    expect([("bash", {"command": "seq 1 1000000"})])
    got = run(n, "--no-session", "-p", "hi")
    out = results(Seen.requests[-1])
    need(len(out) == 1 and "999999" in out[0], [o[-200:] for o in out])
    return got


def script(code, answer):
    def job(n):
        need(SIDES[n]["code"] is not None, "no codemode")
        open(WORK + "/f0.txt", "w").write(FILE)
        expect([("codemode", {"code": "// @title: bench\n" + code})])
        got = run(n, *SIDES[n]["code"], "--no-session", "-p", "hi")
        out = results(Seen.requests[-1])
        need(len(out) == 1 and answer in out[0], out)
        return got
    return job


def project(n):
    if not os.path.exists(PROJECT + "/.git"):
        open(PROJECT + "/AGENTS.md", "w").write("# Rules MARK-OF-THE-RULES\n" + "- Keep it short.\n" * 200)
        for i in range(200): open("%s/file%d.txt" % (PROJECT, i), "w").write(FILE)
        for c in (["init", "-q"], ["add", "."], ["-c", "user.name=b", "-c", "user.email=b@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "x"]): subprocess.run(["git", "-C", PROJECT, *c], check=True, stdout=subprocess.DEVNULL)
    expect()
    got = run(n, "--no-session", "-p", "hi", kind="project", cwd=PROJECT)
    need(b"skill-49" in Seen.requests[0] and b"MARK-OF-THE-RULES" in Seen.requests[0], "did not send the skills and rules")
    return {**got, "request bytes": len(Seen.requests[0])}


def ready(n, *args, silent=False, shows=None):
    with Term(n, *(args or ["--no-session"]), silent=silent) as t:
        got = {"ms": t.ready(shows), "first drawn ms": (t.drawn - t.began) * 1000}
        t.until(seconds=1.5)
        _, _, now, peak, pages = total(t.pid)
        got.update({"MB": now, "peak MB": peak, "page-ins": pages})
        if not silent: got.update(t.keys(KEYS[1:41]))
    return got


MARKDOWN = "## Part %d\n\nSome **bold** text with `code` and a [link](https://example.com), long enough to wrap in a terminal of a hundred columns.\n\n- first\n- second\n\n```js\nfor (let i = 0; i < 10; i++) console.log(i);\n```\n\n"


def pieces(count):
    """An answer in Markdown as so many deltas of 12 letters."""
    text = "".join(MARKDOWN % i for i in range(count * 12 // len(MARKDOWN) + 1))[:count * 12]
    return [text[i:i + 12] for i in range(0, len(text), 12)] + ["\n\n" + END]


def stream(n):
    """Five seconds of an answer at 100 deltas a second, then the same again while the user types."""
    expect(text=pieces(500), pace=0.01)
    with Term(n, "--no-session") as t:
        t.ready()
        t.until(seconds=0.5)
        before = total(t.pid)
        t.type("\r")
        shown = t.until(END)
        lag = (shown - Seen.sent) * 1000
        t.until(seconds=0.3)
        after = total(t.pid)
        t.type("go\r")
        t.until(seconds=0.7)
        keys = t.keys(KEYS[1:41])
        need(len(Seen.requests) == 2, len(Seen.requests), "requests")
        return {"cpu ms": (after[0] - before[0]) * 1000, "last delta to screen ms": lag, "peak MB": after[3], **keys}


def flood(n):
    expect(text=pieces(10000))
    with Term(n, "--no-session") as t:
        t.ready()
        t.until(seconds=0.5)
        before, began = total(t.pid), time.monotonic()
        t.type("\r")
        took = t.until(END, 60) - began
        t.until(seconds=0.3)
        after = total(t.pid)
        return {"ms": took * 1000, "cpu ms": (after[0] - before[0]) * 1000, "peak MB": after[3]}


def idle(n):
    with Term(n, "--no-session") as t:
        t.ready()
        t.until(seconds=3)
        a = total(t.pid)
        t.until(seconds=10)
        b = total(t.pid)
        return {"cpu ms": (b[0] - a[0]) * 1000, "wakeups": b[1] - a[1]}


def ten(n):
    terms = [Term(n, "--no-session") for _ in range(10)]
    try:
        for t in terms: t.ready()
        for t in terms: t.until(seconds=0.4)
        return {"MB": sum(total(t.pid)[2] for t in terms)}
    finally:
        for t in terms: t.__exit__()


def https(n): return run(n, "--no-session", "-p", "hi", kind="https", url=opt.https, says=b"example")


# name: job, share of the rounds
JOBS = {
    "ready": ("Ready to type", ready, 1),
    "silent": ("Ready to type, terminal answers no queries", lambda n: ready(n, silent=True), 0.5),
    "reply": ("Print a reply", reply, 1),
    "project": ("Print a reply in a git project with rules and 50 skills", project, 1),
    "resume": ("Print a reply after 2,000 messages", resume, 1),
    "open": ("Open 2,000 messages in the terminal", lambda n: ready(n, *session(n), shows="answer 1999"), 1),
    "bash": ("20 bash calls", bash, 1),
    "ext": ("20 bash calls with an extension that listens", extension, 1),
    "files": ("10 reads and 10 edits", files, 1),
    "output": ("A command that prints 6.9 MB", output, 1),
    "loop": ("Codemode: CPU loop", script(LOOP, "936082"), 1),
    "calls": ("Codemode: 300 tool calls", script(CALLS, "sum %d" % (300 * len(FILE))), 1),
    "stream": ("Stream an answer for 5 s", stream, 0.5),
    "flood": ("Draw a 120 kB answer that arrives at once", flood, 0.5),
    "idle": ("Idle for 10 s", idle, 0.35),
    "ten": ("10 open sessions", ten, 0.35),
}
if opt.https: JOBS["https"] = ("One rejected HTTPS request to " + opt.https, https, 1)
if opt.j: JOBS = {j: JOBS[j] for j in opt.j.split(",")}


def warm(j, job, n):
    """The uncounted run before a counted one: the job itself, or only the start of one in the terminal."""
    if j not in ("ready", "silent", "open", "stream", "flood", "idle", "ten"): return job(n)
    expect()
    with Term(n, *(session(n) if j == "open" else ["--no-session"])) as t: t.ready()


rng = random.Random(1)
warnings.filterwarnings("ignore", category=DeprecationWarning)


def ratio(a, b):
    """How many times b fits in a, with a 95% bootstrap interval."""
    mid = statistics.median
    if not mid(b): return None
    many = sorted(mid(rng.choices(a, k=len(a))) / (mid(rng.choices(b, k=len(b))) or 1e-9) for _ in range(4000))
    return mid(a) / mid(b), many[100], many[3899]


def show(v): return "%.0f" % v if v >= 100 else "%.1f" % v if v >= 10 else "%.2f" % v


def sysctl(k): return subprocess.run(["/usr/sbin/sysctl", "-n", k], capture_output=True, text=True).stdout.strip()


def about():
    def version(n):
        out = subprocess.run([SIDES[n]["bin"], "--version"], env=home(n), capture_output=True, text=True, stdin=subprocess.DEVNULL)
        return (out.stdout or out.stderr).strip().splitlines()[-1]
    return {"machine": sysctl("machdep.cpu.brand_string"), "memory GB": int(sysctl("hw.memsize")) >> 30, "macOS": subprocess.run(["/usr/bin/sw_vers", "-productVersion"], capture_output=True, text=True).stdout.strip(),
            "node": subprocess.run(["node", "--version"], capture_output=True, text=True).stdout.strip(), "rg": bool(shutil.which("rg")), "fd": bool(shutil.which("fd")), "rounds": opt.n, "versions": {n: version(n) for n in SIDES}}


lock = open("/tmp/pi-bench.lock", "w")
try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    print("another benchmark runs; waiting for it", flush=True)
    fcntl.flock(lock, fcntl.LOCK_EX)
try:
    info = about()
    print(json.dumps(info), "\nload %.1f" % os.getloadavg()[0], flush=True)
    raw = {}
    for j, (title, job, share) in JOBS.items():
        got, bad, loud, waited = {n: [] for n in SIDES}, {}, 0, 0
        for r in range(-1, max(min(3, opt.n), round(opt.n * share))):
            for n in random.sample(list(SIDES), len(SIDES)):
                if n in bad: continue
                try:
                    if r >= 0: warm(j, job, n)
                    loud += not quiet()
                    one = job(n)
                except Wrong as e: bad[n] = str(e)
                else:
                    if r >= 0: got[n].append(one)
        raw[j] = {"title": title, "runs": got, "failed": bad, "waited s": waited, "loud runs": loud}
        print("\n%s  (waited %.0f s for a quiet machine, %d runs without one)" % (title, waited, loud))
        ours = got.get("pi-blood") if "pi-blood" not in bad else None
        for n, runs in got.items():
            if n in bad: print("  %-19s -  %s" % (n, bad[n][:230])); continue
            cells = []
            for k in runs[0]:
                v = [x[k] for x in runs]
                q = statistics.quantiles(v, n=4) if len(v) > 1 else [v[0]] * 3
                times = ratio(v, [x[k] for x in ours]) if ours and n != "pi-blood" else None
                cells.append("%s %s [%s-%s]%s" % (k, show(statistics.median(v)), show(q[0]), show(q[2]), " %.2fx(%.2f-%.2f)" % times if times else ""))
            print("  %-19s %s" % (n, "\n                      ".join(cells)), flush=True)
    if opt.o: json.dump({"about": info, "jobs": raw}, open(opt.o, "w"), indent=1)
    print("\nload %.1f" % os.getloadavg()[0])
finally:
    shutil.rmtree(tmp, ignore_errors=True)
