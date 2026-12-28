/* Windows runs no scripts with a "#!" line, and many tests put one in the place of a program. This is the program that
   stands there instead: it runs the script beside it, `<its own path>.script`, in the shell of Git for Windows, with its
   own arguments, streams and exit status. Built by .github/workflows/ci.yml, copied by src/parity/fakes_tests.blood. */
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

#ifndef SHELL
#define SHELL L"C:\\Program Files\\Git\\bin\\sh.exe"
#endif

static wchar_t self[32768], line[32768];

int wmain(void) {
    DWORD n = GetModuleFileNameW(0, self, 32000);
    for (DWORD i = 0; i < n; i++) if (self[i] == L'\\') self[i] = L'/';
    const wchar_t *rest = GetCommandLineW();
    int quoted = 0;
    while (*rest && (quoted || (*rest != L' ' && *rest != L'\t'))) if (*rest++ == L'"') quoted = !quoted;
    if (_snwprintf(line, 32767, L"\"%ls\" \"%ls.script\"%ls", SHELL, self, rest) < 0) return 126;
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
