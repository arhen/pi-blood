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
