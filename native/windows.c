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

static int has_bash(wchar_t *dir) {
    size_t n = wcslen(dir);
    if (n + 16 > MAX_PATH) return 0;
    wcscpy(dir + n, L"\\bin\\bash.exe");
    DWORD is = GetFileAttributesW(dir);
    dir[n] = 0;
    return is != INVALID_FILE_ATTRIBUTES && !(is & FILE_ATTRIBUTE_DIRECTORY);
}

/* Git for Windows: where its installer puts it, or beside the `cmd` folder it adds to the PATH. The bash.exe of Windows
   itself starts WSL, so it is not looked for by that name. */
static int find_git(wchar_t *dir) {
    static const wchar_t *const usual[] = {L"%ProgramFiles%\\Git", L"%ProgramFiles(x86)%\\Git", L"%LOCALAPPDATA%\\Programs\\Git"};
    for (int i = 0; i < 3; i++) {
        DWORD n = ExpandEnvironmentStringsW(usual[i], dir, MAX_PATH);
        if (n && n <= MAX_PATH && has_bash(dir)) return 1;
    }
    wchar_t *name;
    if (!SearchPathW(0, L"git.exe", 0, MAX_PATH, dir, &name)) return 0;
    for (int up = 0; up < 2; up++) {
        wchar_t *cut = wcsrchr(dir, L'\\');
        if (!cut) return 0;
        *cut = 0;
    }
    return has_bash(dir);
}

/* 0: the folder for temporary files, 1: the folder of Git for Windows. UTF-8; returns the length, 0 for nowhere. */
int pi_place(int which, unsigned char *out, size_t cap) {
    wchar_t dir[MAX_PATH + 1];
    if (which == 0) {
        DWORD n = GetTempPathW(MAX_PATH + 1, dir);
        if (!n || n > MAX_PATH) return 0;
        while (n > 3 && dir[n - 1] == L'\\') dir[--n] = 0;
    } else if (!find_git(dir)) return 0;
    int n = WideCharToMultiByte(CP_UTF8, 0, dir, -1, (char *)out, (int)cap, 0, 0);
    return n > 0 ? n - 1 : 0;
}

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
