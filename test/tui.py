"""Drives ./pi in a pseudo-terminal and prints the screen after each step. Usage: tui.py <base-url or - for no key> <home> <step>...
A step is text to type (escapes like \\r allowed), @seconds to wait, sgr:<text> to print the color of its last drawing, cursor to count the cursor codes written since the last one, kill:TERM to signal pi, tstp to stop what has the terminal, as another process would, lose to take the terminal away, or ? to print the screen now."""
import os, pty, select, signal, sys, time, struct, fcntl, termios
base, home, steps = sys.argv[1], sys.argv[2], sys.argv[3:]
ROWS, COLS = 30, 90
pid, fd = pty.fork()
if pid == 0:
    os.chdir(home + "/work")
    os.environ.update(HOME=home, TERM="xterm-256color", PWD=home + "/work")
    if base == "-":
        os.execv(os.environ["PI"], ["pi"] + os.environ.get("ARGS", "").split())
    os.environ.update(ANTHROPIC_API_KEY="k", ANTHROPIC_BASE_URL=base)
    run = lambda: os.execv(os.environ["PI"], ["pi", "--model", "anthropic/claude-opus-5-5"])
    if not os.environ.get("JOB"): run()
    # A shell with job control: ctrl+z stops pi only when something can continue it.
    signal.signal(signal.SIGTTOU, signal.SIG_IGN)
    child = os.fork()
    if child == 0:
        os.setpgid(0, 0)
        os.tcsetpgrp(0, os.getpid())
        signal.signal(signal.SIGTTOU, signal.SIG_DFL)
        run()
    while True:
        _, status = os.waitpid(child, os.WUNTRACED)
        if not os.WIFSTOPPED(status): os._exit(os.waitstatus_to_exitcode(status))
        os.tcsetpgrp(0, os.getpgrp())
        cooked = bool(termios.tcgetattr(0)[3] & termios.ICANON)
        os.write(1, b"\r\n[stopped cooked=%d]\r\n" % cooked)
        time.sleep(0.2)
        os.tcsetpgrp(0, child)
        os.killpg(child, signal.SIGCONT)
# Whatever hangs, a test must fail and not wait for ever.
signal.alarm(180)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0))
raw = b""
# A busy machine draws late, and these steps wait by the clock.
SLOW = min(2.5, max(1.0, os.getloadavg()[0] / 6))
def reap():
    # The terminal goes first: a killed pi cannot finish exiting while its output waits there unread.
    try: os.close(fd)
    except OSError: pass
    return os.waitpid(pid, 0)[1]
def pump(secs):
    global raw
    secs *= SLOW
    end = time.time() + secs
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.05)
        if r:
            try: d = os.read(fd, 65536)
            except OSError: return False
            if not d: return False
            raw += d
    return True
def screen():
    # Enough of a terminal for what pi prints: CR, LF, up, right, clear below, SGR.
    g, y, x, i, main = [[]], 0, 0, 0, None
    s = raw.decode("utf8", "replace")
    while i < len(s):
        c = s[i]
        if c == "\x1b":
            j = i + 2
            if s[i+1:i+2] == "]":
                j = s.index("\x07", i) + 1; i = j; continue
            while not ("@" <= s[j] <= "~"): j += 1
            arg = s[i+2:j]; op = s[j]; i = j + 1
            n = int(arg) if arg.isdigit() else 1
            if op == "A": y = max(0, y - n)
            elif op == "C": x += n
            elif op == "D": x = max(0, x - n)
            elif op == "G": x = n - 1
            elif op == "B":
                y += n
                while len(g) <= y: g.append([])
            elif op == "J":
                if arg in ("2", "3"): g, y, x = [[]], 0, 0
                else: g = g[:y+1]; g[y] = g[y][:x]
            elif op == "H":
                at = (arg or "1;1").split(";")
                y, x = int(at[0] or 1) - 1, int(at[1]) - 1 if len(at) > 1 else 0
                while len(g) <= y: g.append([])
            elif op == "K": g[y] = [] if arg == "2" else g[y][:x]
            elif arg == "?1049" and op == "h": main, g, y, x = (g, y, x), [[]], 0, 0
            elif arg == "?1049" and op == "l" and main: (g, y, x), main = main, None
            continue
        if c == "\r": x = 0
        elif c == "\n":
            y += 1
            while len(g) <= y: g.append([])
        else:
            while len(g[y]) <= x: g[y].append(" ")
            g[y][x] = c; x += 1
        i += 1
    return "\n".join("".join(l).rstrip() for l in g)
pump(0.6)
seen = [0, 0]
for s in steps:
    if s.startswith("@"): pump(float(s[1:])); continue
    if s == "?": print(screen()); continue
    if s.startswith("sgr:"):
        # The color in force where the text was last written.
        head = raw[:raw.rfind(s[4:].encode())].decode("utf8", "replace")
        print("[sgr %s=%s]" % (s[4:], head[head.rfind("\x1b[38;"):].split("m")[0][2:])); continue
    if s == "cursor":
        print("[cursor shown=%d reverse=%d]" % (raw.count(b"\x1b[?25h") - seen[0], raw.count(b"\x1b[7m") - seen[1]))
        seen = [raw.count(b"\x1b[?25h"), raw.count(b"\x1b[7m")]; continue
    if s == "lose":
        os.close(fd)
        for _ in range(300):
            done, status = os.waitpid(pid, os.WNOHANG)
            if done: break
            time.sleep(0.01)
        if not done: os.kill(pid, 9); os.waitpid(pid, 0)
        print("--- left %d" % os.waitstatus_to_exitcode(status) if done else "--- orphan"); sys.exit(0)
    if s == "tstp": os.killpg(os.tcgetpgrp(fd), signal.SIGTSTP); pump(1.0); continue
    if s.startswith("kill:"): os.kill(pid, getattr(__import__("signal"), "SIG" + s[5:])); pump(1.0); continue
    os.write(fd, s.encode().decode("unicode_escape").encode("latin1") if "\\" in s else s.encode())
    pump(0.15)
print(screen())
if os.environ.get("JOB"): print("--- stopped in a cooked terminal" if b"[stopped cooked=1]" in raw else "--- never stopped")
alive = pump(1.0)
if alive: os.kill(pid, 9)
status = reap()
print("--- alive" if alive else "--- exited %d" % os.waitstatus_to_exitcode(status))
