/* What modifiers.c does, on Windows. */
#include <windows.h>
#include <stdlib.h>
#include <tlhelp32.h>

int pi_getpid(void) { return (int)GetCurrentProcessId(); }

static int end_one(DWORD pid) {
    HANDLE it = OpenProcess(PROCESS_TERMINATE, FALSE, pid);
    if (!it) return -1;
    int done = TerminateProcess(it, 1) ? 0 : -1;
    CloseHandle(it);
    return done;
}

/* Windows has no process groups: a group is a process and all it started, children first. */
static int end_tree(DWORD pid, int depth) {
    HANDLE all = depth < 32 ? CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) : INVALID_HANDLE_VALUE;
    if (all != INVALID_HANDLE_VALUE) {
        PROCESSENTRY32W e = {.dwSize = sizeof e};
        for (BOOL more = Process32FirstW(all, &e); more; more = Process32NextW(all, &e))
            if (e.th32ParentProcessID == pid && e.th32ProcessID != pid) end_tree(e.th32ProcessID, depth + 1);
        CloseHandle(all);
    }
    return end_one(pid);
}

/* Signal 0 asks whether the process runs, 9 and 15 end it, others do nothing. A pid below 0 is a group. */
int pi_kill(int pid, int sig) {
    if (sig == 9 || sig == 15) return pid < 0 ? end_tree((DWORD)-pid, 0) : end_one((DWORD)pid);
    if (sig) return 0;
    HANDLE it = OpenProcess(SYNCHRONIZE, FALSE, (DWORD)(pid < 0 ? -pid : pid));
    if (!it) return -1;
    int runs = WaitForSingleObject(it, 0) == WAIT_TIMEOUT;
    CloseHandle(it);
    return runs ? 0 : -1;
}

int pi_setenv(const char *name, const char *value, int overwrite) {
    if (!overwrite && getenv(name)) return 0;
    return _putenv_s(name, value) ? -1 : 0;
}
int pi_unsetenv(const char *name) { return _putenv_s(name, "") ? -1 : 0; }
int pi_forget_resume_token(void) { return pi_unsetenv("OSC7577_TOKEN"); }

int pi_forget_threads(void) { return 0; }

int pi_shift_down(void) { return 0; }
/* A write to a closed pipe only fails here. */
int pi_quiet_broken_pipe(void) { return 0; }
int pi_test_broken_pipe(int as_stdout) { return as_stdout ? 0 : 7; }
/* The console tells of its size among its input. */
int pi_resize_fd(void) { return -1; }
int pi_resize_seen(void) { return 0; }
int pi_typed_ahead(unsigned char *out, long room) { (void)out; (void)room; return 0; }
/* No signals: closing the window ends the process, and a session is saved as it goes. */
int pi_ending_open(void) { return -1; }
int pi_ending_next(void) { return 0; }
int pi_ending_close(void) { return 0; }
