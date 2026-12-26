"""Compares ./pi-blood with the installed upstream pi on one mock server: python3 -I bench/compare.py [runs].

Time, processor time and memory of: until the editor takes a key, a print reply, resuming 2000 messages, a codemode CPU loop and 20
bash calls in a row, then the processor time of ten idle seconds. Each side has a temporary home; medians, sides
alternating; `x` says how many times less than pi. The terminal answers color and keyboard
queries at once. PI and UPSTREAM override the binaries, BEFORE adds an older pi-blood.
"""
import fcntl, json, os, pty, re, resource, select, shutil, signal, statistics, struct, subprocess, sys, tempfile, termios, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OURS, REAL = os.environ.get("PI", ROOT + "/pi-blood"), os.environ.get("UPSTREAM", os.path.expanduser("~/.pi/agent/bin/pi"))
RUNS = int(sys.argv[1]) if len(sys.argv) > 1 else 7
LOOP = "let x = 0; for (let i = 0; i < 2e7; i++) x = (x * 31 + i) % 1000003; return x"


class Mock(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        asked = json.dumps(body["messages"])
        done = sum(1 for m in body["messages"] if m["role"] == "user" and "tool_result" in json.dumps(m["content"]))
        call = None
        if "RUN-LOOP" in asked and done < 1: call = ("codemode", {"code": LOOP})
        if "RUN-BASH" in asked and done < 20: call = ("bash", {"command": "echo %d" % done})
        block = {"type": "tool_use", "id": "t%d" % done, "name": call[0], "input": {}} if call else {"type": "text", "text": ""}
        delta = {"type": "input_json_delta", "partial_json": json.dumps(call[1])} if call else {"type": "text_delta", "text": "done"}
        events = [
            {"type": "message_start", "message": {"id": "m", "role": "assistant", "content": [], "usage": {"input_tokens": 1, "output_tokens": 1}}},
            {"type": "content_block_start", "index": 0, "content_block": block}, {"type": "content_block_delta", "index": 0, "delta": delta},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": "tool_use" if call else "end_turn"}, "usage": {"output_tokens": 1}}, {"type": "message_stop"}]
        out = "".join("event: %s\ndata: %s\n\n" % (e["type"], json.dumps(e)) for e in events).encode()
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("content-length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


server = ThreadingHTTPServer(("127.0.0.1", 0), Mock)
threading.Thread(target=server.serve_forever, daemon=True).start()
tmp = os.path.realpath(tempfile.mkdtemp())
os.makedirs(tmp + "/work")


def side(name):
    home = tmp + "/" + name
    conf = home + ("/agent" if name == "real" else "/.pi-blood")
    os.makedirs(conf)
    json.dump({"providers": {"anthropic": {"baseUrl": "http://127.0.0.1:%d" % server.server_port}}}, open(conf + "/models.json", "w"))
    json.dump({"quietStartup": True}, open(conf + "/settings.json", "w"))
    env = {"PATH": os.environ["PATH"], "HOME": home, "ANTHROPIC_API_KEY": "x", "PI_OFFLINE": "1", "PI_BLOOD_DIR": conf, "TERM": "xterm-256color"}
    head = [OURS] if name == "ours" else [os.environ["BEFORE"]] if name == "before" else [REAL, "--agent-dir", conf, "--offline", "-ne", "-ns", "-np", "-nc", "-e", "builtin:codemode", "--tools", "+codemode"]
    return head + ["--model", "anthropic/claude-opus-5-5"], env


SIDES = {"pi": side("real"), **({"before": side("before")} if "BEFORE" in os.environ else {}), "pi-blood": side("ours")}


def run(name, *args):
    argv, env = SIDES[name]
    began = time.monotonic()
    p = subprocess.Popen(argv + list(args), cwd=tmp + "/work", env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    out = p.stdout.read()
    _, status, use = os.wait4(p.pid, 0)
    if b"done" not in out: sys.exit("%s %s gave %r %r" % (name, args, out[-300:], p.stderr.read()[-300:]))
    return time.monotonic() - began, use.ru_utime + use.ru_stime, use.ru_maxrss / 1048576


QUERY = re.compile(rb"\x1b\](10|11|4;\d+);\?(?:\x07|\x1b\\)|\x1b\[\?u|\x1b\[c")


def answer(m):
    if m[0] == b"\x1b[?u": return b"\x1b[?0u"
    if m[0] == b"\x1b[c": return b"\x1b[?62;22c"
    return b"\x1b]" + m[1] + (b";rgb:1010/1010/1010\x07" if m[1] == b"11" else b";rgb:e0e0/e0e0/e0e0\x07")


def take(fd):
    """Reads what the program wrote and answers the queries in it."""
    data = os.read(fd, 65536)
    replies = b"".join(map(answer, QUERY.finditer(data)))
    if replies: os.write(fd, replies)
    return data


def ready(name, idle=0):
    """Until a typed character shows in the editor. With `idle`, the processor time of that many seconds after it."""
    argv, env = SIDES[name]
    began = time.monotonic()
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(tmp + "/work")
        os.execvpe(argv[0], argv + ["--no-session"], env)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 90, 0, 0))
    os.write(fd, b"^")
    seen, took = b"", None
    while took is None and time.monotonic() - began < 15:
        if select.select([fd], [], [], 0.01)[0]:
            try: seen += take(fd)
            except OSError: break
            # Before the program sets the terminal up, the terminal itself echoes what is typed.
            if b"^" in seen.partition(b"\x1b[")[2]: took = time.monotonic() - began
    def used():
        t = subprocess.run(["ps", "-o", "time=", "-p", str(pid)], capture_output=True, text=True).stdout.strip() or "0:0"
        return sum(float(x) * 60 ** i for i, x in enumerate(reversed(t.split(":"))))
    end = time.monotonic() + (3 if idle else 0.5)
    first = 0
    for k in range(2 if idle else 1):
        while time.monotonic() < end:
            if select.select([fd], [], [], 0.05)[0]: take(fd)
        if idle and k == 0: first, end = used(), end + idle
    rss = int(subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True).stdout or 0) / 1024
    spent = used() - first
    os.kill(pid, signal.SIGKILL)
    # Unread output would keep the killed program from ending.
    os.close(fd)
    os.waitpid(pid, 0)
    if took is None: sys.exit(name + " never showed the typed text")
    return (spent if idle else took), spent, rss


def session():
    at, usage = "2026-01-01T00:00:00.000Z", {"input": 1, "output": 1, "cacheRead": 0, "cacheWrite": 0, "totalTokens": 2, "cost": {"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0}}
    lines, parent = [{"type": "session", "version": 3, "id": "bench", "timestamp": at, "cwd": tmp + "/work"}], None
    for i in range(2000):
        m = {"role": "user", "content": "question %d " % i + "word " * 40, "timestamp": i} if i % 2 == 0 else {
            "role": "assistant", "content": [{"type": "text", "text": "answer %d " % i + "word " * 60}], "api": "anthropic-messages", "provider": "anthropic",
            "model": "claude-opus-5-5", "stopReason": "stop", "usage": usage, "timestamp": i}
        lines.append({"type": "message", "id": "e%d" % i, "parentId": parent, "timestamp": at, "message": m})
        parent = "e%d" % i
    return "\n".join(map(json.dumps, lines)) + "\n"


def resume(name):
    path = "%s/%s.jsonl" % (tmp, name)
    open(path, "w").write(text)
    return run(name, "-p", "--session", path, "hi")


text = session()
JOBS = {
    "ready to type": ready,
    "print reply": lambda n: run(n, "-p", "--no-session", "hi"),
    "resume 2000 messages": resume,
    "codemode CPU loop": lambda n: run(n, "-p", "--no-session", "RUN-LOOP"),
    "20 bash calls": lambda n: run(n, "-p", "--no-session", "RUN-BASH"),
    "10 s idle": lambda n: ready(n, 10),
}
try:
    print("load %.1f, %d runs, medians" % (os.getloadavg()[0], RUNS))
    for job, f in JOBS.items():
        got = {n: [] for n in SIDES}
        for _ in range(3 if "idle" in job else RUNS):
            for n in SIDES: got[n].append(f(n))
        cells = {n: [statistics.median(c) for c in zip(*v)] for n, v in got.items()}
        print(job)
        for n, (t, cpu, mb) in cells.items():
            less = "" if n == "pi" else "   " + "  ".join("%s %.1fx" % (what, a / b if b else float("inf")) for what, a, b in zip(("time", "cpu", "memory"), cells["pi"], (t, cpu, mb)))
            print("  %-9s %7.0f ms  cpu %7.0f ms  %6.1f MB%s" % (n, t * 1000, cpu * 1000, mb, less), flush=True)
    print("load %.1f" % os.getloadavg()[0])
finally:
    shutil.rmtree(tmp, ignore_errors=True)
