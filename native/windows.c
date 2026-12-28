/* What modifiers.c does, on Windows. */
#include <winsock2.h>
#include <windows.h>
#include <stdlib.h>
#include <string.h>
#include <tlhelp32.h>

int pi_getpid(void) { return (int)GetCurrentProcessId(); }

static int end_one(DWORD pid) {
    HANDLE it = OpenProcess(PROCESS_TERMINATE, FALSE, pid);
    if (!it) return -1;
    int done = TerminateProcess(it, 1) ? 0 : -1;
    CloseHandle(it);
    return done;
}

static ULONGLONG number(FILETIME t) { return (ULONGLONG)t.dwHighDateTime << 32 | t.dwLowDateTime; }

static ULONGLONG born(HANDLE it) {
    FILETIME made, ended, kernel, user;
    return GetProcessTimes(it, &made, &ended, &kernel, &user) ? number(made) : 0;
}

/* Ends what the process started, then the process. Windows keeps the id of a parent after its end and gives that id to a
   new process, so a child is one only if it is younger than its parent. */
static int end_tree(HANDLE it, DWORD pid, int depth) {
    ULONGLONG since = born(it);
    HANDLE all = since && depth < 32 ? CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) : INVALID_HANDLE_VALUE;
    if (all != INVALID_HANDLE_VALUE) {
        FILETIME now;
        GetSystemTimePreciseAsFileTime(&now);
        PROCESSENTRY32W e = {.dwSize = sizeof e};
        for (BOOL more = Process32FirstW(all, &e); more; more = Process32NextW(all, &e)) {
            if (e.th32ParentProcessID != pid || e.th32ProcessID == pid) continue;
            HANDLE child = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, e.th32ProcessID);
            if (!child) continue;
            ULONGLONG at = born(child);
            if (at >= since && at <= number(now)) end_tree(child, e.th32ProcessID, depth + 1);
            CloseHandle(child);
        }
        CloseHandle(all);
    }
    return TerminateProcess(it, 1) ? 0 : -1;
}

static int end_group(DWORD pid) {
    HANDLE it = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!it) return -1;
    int done = end_tree(it, pid, 0);
    CloseHandle(it);
    return done;
}

/* Signal 0 asks whether the process runs, 9 and 15 end it, others do nothing. A pid below 0 is a group. */
int pi_kill(int pid, int sig) {
    if (sig == 9 || sig == 15) return pid < 0 ? end_group((DWORD)-pid) : end_one((DWORD)pid);
    if (sig) return 0;
    HANDLE it = OpenProcess(SYNCHRONIZE, FALSE, (DWORD)(pid < 0 ? -pid : pid));
    /* Another user's process runs too. */
    if (!it) return GetLastError() == ERROR_ACCESS_DENIED ? 0 : -1;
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

/* 0: the folder for temporary files, 1: the folder of Git for Windows, 2: the name of this computer. UTF-8; returns the
   length, 0 for none. */
int pi_place(int which, unsigned char *out, size_t cap) {
    wchar_t dir[MAX_PATH + 1];
    if (which == 0) {
        DWORD n = GetTempPathW(MAX_PATH + 1, dir);
        if (!n || n > MAX_PATH) return 0;
        while (n > 3 && dir[n - 1] == L'\\') dir[--n] = 0;
    } else if (which == 2) {
        DWORD n = MAX_PATH;
        if (!GetComputerNameW(dir, &n)) return 0;
    } else if (!find_git(dir)) return 0;
    int n = WideCharToMultiByte(CP_UTF8, 0, dir, -1, (char *)out, (int)cap, 0, 0);
    return n > 0 ? n - 1 : 0;
}

int pi_forget_threads(void) { return 0; }

int pi_shift_down(void) { return 0; }
/* A write to a closed pipe only fails here. */
int pi_quiet_broken_pipe(void) { return 0; }
int pi_test_broken_pipe(int as_stdout) { return as_stdout ? 0 : 7; }
/* The console keeps what is typed before it is read. */
int pi_typed_ahead(unsigned char *out, long room) { (void)out; (void)room; return 0; }

/* Colors and cursor movement, which a console shows only when asked to. */
__attribute__((constructor)) static void escapes(void) {
    HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD mode;
    if (GetConsoleMode(out, &mode)) SetConsoleMode(out, mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
}

/* Blood's poller watches sockets only here, so a thread reads standard input and passes it on through one. */
static struct {
    SOCKET to;
    int from;
    HANDLE in, changed;
    CRITICAL_SECTION lock;
    volatile LONG held, resized;
} input = {.to = INVALID_SOCKET, .from = -1};

static int pass(const char *data, int n) {
    while (n > 0) {
        int sent = send(input.to, data, n, 0);
        if (sent <= 0) return 0;
        data += sent;
        n -= sent;
    }
    return 1;
}

static void window_input(void) {
    DWORD mode;
    if (GetConsoleMode(input.in, &mode)) SetConsoleMode(input.in, mode | ENABLE_WINDOW_INPUT);
}

/* What the waiting records type, in UTF-8. A 0xff, which UTF-8 never has, wakes the reader for a new size. */
static int records(void) {
    INPUT_RECORD got[256];
    wchar_t wide[1024];
    char text[4096];
    static wchar_t high;
    DWORD n = 0;
    int k = 0, sized = 0, fine = 1;
    EnterCriticalSection(&input.lock);
    if (!input.held && GetNumberOfConsoleInputEvents(input.in, &n) && n && !ReadConsoleInputW(input.in, got, 256, &n)) fine = 0;
    if (input.held) n = 0;
    LeaveCriticalSection(&input.lock);
    if (n > 256) n = 256;
    for (DWORD i = 0; fine && i < n; i++) {
        if (got[i].EventType == WINDOW_BUFFER_SIZE_EVENT) sized = 1;
        if (got[i].EventType != KEY_EVENT) continue;
        KEY_EVENT_RECORD *key = &got[i].Event.KeyEvent;
        /* A character typed as Alt and its number comes as Alt goes up. */
        if (!key->bKeyDown && key->wVirtualKeyCode != VK_MENU) continue;
        wchar_t c = key->uChar.UnicodeChar;
        if (!c && !(key->bKeyDown && key->wVirtualKeyCode == VK_SPACE)) continue;
        for (int times = key->bKeyDown && key->wRepeatCount ? key->wRepeatCount : 1; times > 0; times--) {
            if (IS_HIGH_SURROGATE(c)) { high = c; break; }
            if (IS_LOW_SURROGATE(c)) { if (!high) break; wide[k++] = high; high = 0; }
            wide[k++] = c;
            if (k > 1000) {
                int m = WideCharToMultiByte(CP_UTF8, 0, wide, k, text, sizeof text, 0, 0);
                k = 0;
                if (!pass(text, m)) return 0;
            }
        }
    }
    if (k && !pass(text, WideCharToMultiByte(CP_UTF8, 0, wide, k, text, sizeof text, 0, 0))) return 0;
    if (sized) {
        InterlockedExchange(&input.resized, 1);
        if (!pass("\xff", 1)) return 0;
    }
    return fine;
}

static DWORD WINAPI pass_on(void *unused) {
    (void)unused;
    DWORD mode, n;
    char data[16384];
    if (GetConsoleMode(input.in, &mode)) {
        HANDLE both[2] = {input.changed, input.in};
        for (;;) {
            DWORD woke = WaitForMultipleObjects(input.held ? 1 : 2, both, FALSE, INFINITE);
            if (woke == WAIT_FAILED) break;
            if (woke == WAIT_OBJECT_0 + 1 && !records()) break;
        }
    } else while (ReadFile(input.in, data, sizeof data, &n, 0) && n) if (!pass(data, (int)n)) break;
    shutdown(input.to, SD_SEND);
    return 0;
}

/* Begins to pass standard input on to the listener at `port`, after `word`, by which the listener knows us. */
int pi_input_start(int port, const unsigned char *word, size_t n) {
    WSADATA about;
    if (WSAStartup(MAKEWORD(2, 2), &about)) return -1;
    input.in = GetStdHandle(STD_INPUT_HANDLE);
    input.changed = CreateEventW(0, FALSE, FALSE, 0);
    InitializeCriticalSection(&input.lock);
    input.to = WSASocketW(AF_INET, SOCK_STREAM, IPPROTO_TCP, 0, 0, WSA_FLAG_NO_HANDLE_INHERIT | WSA_FLAG_OVERLAPPED);
    if (input.to == INVALID_SOCKET || !input.changed) return -1;
    struct sockaddr_in at = {.sin_family = AF_INET, .sin_port = htons((u_short)port)};
    at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    BOOL now = TRUE;
    setsockopt(input.to, IPPROTO_TCP, TCP_NODELAY, (const char *)&now, sizeof now);
    if (connect(input.to, (struct sockaddr *)&at, sizeof at) || !pass((const char *)word, (int)n)) return -1;
    window_input();
    HANDLE thread = CreateThread(0, 0, pass_on, 0, 0, 0);
    if (!thread) return -1;
    CloseHandle(thread);
    return 0;
}

/* Blood's descriptor of the other end, -1 before there is one. A new one is kept when `fd` is 0 or more. */
int pi_input_fd(int fd) {
    if (fd >= 0) input.from = fd;
    return input.from;
}

/* With 1, leaves the console to another program until called with 0. */
int pi_input_hold(int on) {
    if (input.from < 0) return 0;
    EnterCriticalSection(&input.lock);
    InterlockedExchange(&input.held, on);
    LeaveCriticalSection(&input.lock);
    if (!on) window_input();
    SetEvent(input.changed);
    return 0;
}

int pi_resize_fd(void) { return -1; }
int pi_resize_seen(void) { return (int)InterlockedExchange(&input.resized, 0); }

/* Closing the window, signing out and shutting down come as a hangup, once each. The system ends the process when the
   handler returns, or after about five seconds. */
static volatile LONG closing;

static BOOL WINAPI ends(DWORD what) {
    if (what != CTRL_CLOSE_EVENT && what != CTRL_LOGOFF_EVENT && what != CTRL_SHUTDOWN_EVENT) return FALSE;
    InterlockedExchange(&closing, 1);
    Sleep(10000);
    return TRUE;
}

/* -2: no descriptor, ask pi_ending_next now and then. */
int pi_ending_open(void) { return SetConsoleCtrlHandler(ends, TRUE) ? -2 : -1; }
int pi_ending_next(void) { return (int)InterlockedExchange(&closing, 0); }
int pi_ending_close(void) { return SetConsoleCtrlHandler(ends, FALSE) ? 0 : -1; }
