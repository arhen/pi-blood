#ifdef __linux__
#define _GNU_SOURCE
#include <sched.h>
#endif
/* Whether Shift is held, for Apple Terminal, which does not report it with Return. */
#include <stdlib.h>

#ifdef __APPLE__
#include <dlfcn.h>
#include <stdint.h>

/* Linking CoreGraphics costs every start 2 ms, and only Apple Terminal needs it, so it is loaded on first use.
   0 is kCGEventSourceStateCombinedSessionState, 0x20000 is kCGEventFlagMaskShift. */
int pi_shift_down(void) {
    static uint64_t (*flags)(int32_t);
    if (!flags) {
        void *lib = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_LAZY);
        if (lib) flags = (uint64_t (*)(int32_t))dlsym(lib, "CGEventSourceFlagsState");
        if (!flags) return 0;
    }
    return (flags(0) & 0x20000) != 0;
}
#else
int pi_shift_down(void) { return 0; }
#endif

#include <signal.h>
#include <unistd.h>

/* Only Windows has places to look for. */
int pi_place(int which, unsigned char *out, size_t cap) { (void)which; (void)out; (void)cap; return 0; }

int pi_kill(int pid, int sig) { return kill(pid, sig); }
int pi_getpid(void) { return getpid(); }
int pi_setenv(const char *name, const char *value, int overwrite) { return setenv(name, value, overwrite); }
int pi_unsetenv(const char *name) { return unsetenv(name); }

#include <stdio.h>

/* Whether fewer than four threads would run at once: few processors, or a container that may use little of them. */
static int small_machine(void) {
#ifdef __linux__
    cpu_set_t usable;
    if (!sched_getaffinity(0, sizeof usable, &usable) && CPU_COUNT(&usable) < 4) return 1;
#endif
    if (sysconf(_SC_NPROCESSORS_ONLN) < 4) return 1;
    long quota = 0, period = 0;
    FILE *f = fopen("/sys/fs/cgroup/cpu.max", "r");
    if (!f) return 0;
    int got = fscanf(f, "%ld %ld", &quota, &period);
    fclose(f);
    return got == 2 && quota < period * 4;
}

static int widened;

/* Subagents, MCP servers and calls that run side by side each hold a thread of Blood's pool, which has one for each
   processor. A small machine gets four. Blood reads the variable before main, so this runs before Blood does. */
__attribute__((constructor)) static void four_threads(void) {
    if (getenv("BLOOD_THREADS") || !small_machine()) return;
    widened = !setenv("BLOOD_THREADS", "4", 1);
}

/* So that the programs we start do not inherit it. */
int pi_forget_threads(void) { return widened ? unsetenv("BLOOD_THREADS") : 0; }

int pi_forget_resume_token(void) { return unsetenv("OSC7577_TOKEN"); }

#include <poll.h>

/* A handler, not SIG_IGN: exec resets it, so the programs we start keep the default. */
static void broken_pipe(int sig) {
    (void)sig;
    struct pollfd out = {1, POLLOUT, 0};
    if (poll(&out, 1, 0) == 1 && (out.revents & (POLLERR | POLLHUP))) _exit(0);
}

/* A closed stdout ends with status 0; a child or socket that went away only fails the write. */
int pi_quiet_broken_pipe(void) { return signal(SIGPIPE, broken_pipe) == SIG_ERR; }

#include <errno.h>
#include <fcntl.h>

static int resized[2] = {-1, -1};

/* A pipe a handler writes to: it never blocks, and the programs we start do not inherit it. */
static int ear(int fd[2]) {
    if (pipe(fd)) return -1;
    for (int i = 0; i < 2; i++) {
        fcntl(fd[i], F_SETFL, O_NONBLOCK);
        fcntl(fd[i], F_SETFD, FD_CLOEXEC);
    }
    return 0;
}

static void on_resize(int sig) {
    (void)sig;
    int was = errno;
    if (write(resized[1], "", 1) < 0) {}
    errno = was;
}

/* A descriptor that turns readable when the terminal changes its size, -1 without one. */
int pi_resize_fd(void) {
    if (resized[0] >= 0) return resized[0];
    if (ear(resized)) return -1;
    struct sigaction act = {0};
    act.sa_handler = on_resize;
    act.sa_flags = SA_RESTART;
    sigaction(SIGWINCH, &act, 0);
    return resized[0];
}

/* Reads away the resizes told so far. */
int pi_resize_seen(void) {
    char some[64];
    while (read(resized[0], some, sizeof some) > 0) {}
    return 0;
}

static int ending[2] = {-1, -1};
static struct sigaction was_term, was_hup;

static void on_ending(int sig) {
    int was = errno;
    unsigned char which = (unsigned char)sig;
    if (write(ending[1], &which, 1) < 0) {}
    errno = was;
}

/* Keeps SIGTERM and SIGHUP from ending the process, and returns a descriptor that turns readable when one comes, or -1.
   Blood's own watcher blocks them, which on Linux covers one thread: a thread started before it would still end us. */
int pi_ending_open(void) {
    if (ending[0] < 0 && ear(ending)) return -1;
    struct sigaction act = {0};
    act.sa_handler = on_ending;
    act.sa_flags = SA_RESTART;
    sigaction(SIGTERM, &act, &was_term);
    sigaction(SIGHUP, &act, &was_hup);
    return ending[0];
}

/* The next signal that came, 0 for none. */
int pi_ending_next(void) {
    unsigned char which;
    return read(ending[0], &which, 1) == 1 ? which : 0;
}

/* Drops what nobody read, and lets the signals do what they did before. */
int pi_ending_close(void) {
    while (pi_ending_next()) {}
    return sigaction(SIGTERM, &was_term, 0) | sigaction(SIGHUP, &was_hup, 0);
}

#include <termios.h>

/* What was typed before the program took the terminal over, at most `room` bytes. Taking it over drops unread input. */
int pi_typed_ahead(unsigned char *out, long room) {
    struct termios was, now;
    if (tcgetattr(0, &was)) return 0;
    now = was;
    now.c_lflag &= ~(tcflag_t)(ICANON | ECHO);
    now.c_cc[VMIN] = 0;
    now.c_cc[VTIME] = 0;
    if (tcsetattr(0, TCSANOW, &now)) return 0;
    long n = read(0, out, (size_t)room);
    tcsetattr(0, TCSANOW, &was);
    return n > 0 ? (int)n : 0;
}

#include <errno.h>
#include <sys/wait.h>

/* For the test: a forked child writes to a pipe nobody reads, as its stdout or beside it. Returns how it ended. */
int pi_test_broken_pipe(int as_stdout) {
    int fd[2], status = -1;
    if (pipe(fd)) return -1;
    close(fd[0]);
    pid_t child = fork();
    if (child == 0) {
        if (as_stdout) dup2(fd[1], 1);
        long n = write(as_stdout ? 1 : fd[1], "x", 1);
        _exit(n < 0 && errno == EPIPE ? 7 : 8);
    }
    close(fd[1]);
    if (child < 0 || waitpid(child, &status, 0) != child) return -1;
    return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
}

/* Standard input is read as it is here; only Windows needs a go-between. */
int pi_input_start(int port, const unsigned char *word, size_t n) { (void)port; (void)word; (void)n; return -1; }
int pi_input_fd(int fd) { (void)fd; return 0; }
int pi_input_hold(int on) { (void)on; return 0; }
