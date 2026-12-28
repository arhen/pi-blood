/* Windows runs no scripts with a "#!" line, and many tests put one in the place of a program. This is the program that
   stands there instead: it runs the script beside it, `<its own path>.script`, in the shell of Git for Windows, with its
   own arguments, streams and exit status. Built by .github/workflows/ci.yml, copied by src/parity/fakes_tests.blood. */
#include <windows.h>
#include <shellapi.h>
#include <wchar.h>

#ifndef SHELL
#define SHELL L"C:\\Program Files\\Git\\bin\\sh.exe"
#endif

static wchar_t self[32768], line[65536];
static size_t used;

static void put(wchar_t c) { if (used < 65535) line[used++] = c; }

/* The shell takes an argument in quotes as it is, but for the two characters that need a backslash. */
static void word(const wchar_t *s) {
    if (used) put(L' ');
    put(L'"');
    for (; *s; s++) { if (*s == L'"' || *s == L'\\') put(L'\\'); put(*s); }
    put(L'"');
}

int wmain(void) {
    DWORD n = GetModuleFileNameW(0, self, 32000);
    for (DWORD i = 0; i < n; i++) if (self[i] == L'\\') self[i] = L'/';
    wcscpy(self + n, L".script");
    int count;
    wchar_t **args = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!args) return 126;
    word(L"sh");
    word(self);
    for (int i = 1; i < count; i++) word(args[i]);
    STARTUPINFOW with = {.cb = sizeof with, .dwFlags = STARTF_USESTDHANDLES};
    with.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    with.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    with.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    PROCESS_INFORMATION child;
    if (!CreateProcessW(SHELL, line, 0, 0, TRUE, 0, 0, 0, &with, &child)) return 127;
    WaitForSingleObject(child.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(child.hProcess, &code);
    return (int)code;
}
