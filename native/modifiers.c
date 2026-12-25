/* Whether Shift is held, for Apple Terminal, which does not report it with Return. */
#include <stdlib.h>

#ifdef __APPLE__
#include <CoreGraphics/CoreGraphics.h>
int pi_shift_down(void) {
    return (CGEventSourceFlagsState(kCGEventSourceStateCombinedSessionState) & kCGEventFlagMaskShift) != 0;
}
#else
int pi_shift_down(void) { return 0; }
#endif

int pi_forget_resume_token(void) { return unsetenv("OSC7577_TOKEN"); }

#include <poll.h>
#include <signal.h>
#include <unistd.h>

/* A handler, not SIG_IGN: exec resets it, so the programs we start keep the default. */
static void broken_pipe(int sig) {
    (void)sig;
    struct pollfd out = {1, POLLOUT, 0};
    if (poll(&out, 1, 0) == 1 && (out.revents & (POLLERR | POLLHUP))) _exit(0);
}

/* A closed stdout ends with status 0; a child or socket that went away only fails the write. */
int pi_quiet_broken_pipe(void) { return signal(SIGPIPE, broken_pipe) == SIG_ERR; }
