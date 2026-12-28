/* Windows keeps the id of a dead parent in its children and gives that id to a new process. Ending the new process must
   not end those children, which can be any program of the user. This forces such an id to come back. Built and run by
   .github/workflows/ci.yml with native/windows.c. */
#include <windows.h>
#include <tlhelp32.h>
#include <stdio.h>
#include <wchar.h>

int pi_kill(int pid, int sig);

enum { BATCH = 300, ROUNDS = 20, TRIES = 10 };

static wchar_t self[600];

/* Without a console, whose host would keep the id of the parent in use. */
static PROCESS_INFORMATION run(const wchar_t *mode, DWORD flags) {
    wchar_t line[700];
    swprintf(line, 700, L"\"%ls\" %ls", self, mode);
    STARTUPINFOW with = {.cb = sizeof with};
    PROCESS_INFORMATION it = {0};
    CreateProcessW(0, line, 0, 0, FALSE, flags | DETACHED_PROCESS, 0, 0, &with, &it);
    return it;
}

static void drop(PROCESS_INFORMATION it) {
    TerminateProcess(it.hProcess, 0);
    WaitForSingleObject(it.hProcess, 5000);
    CloseHandle(it.hThread);
    CloseHandle(it.hProcess);
}

static DWORD child_of(DWORD pid, DWORD other) {
    HANDLE all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    PROCESSENTRY32W e = {.dwSize = sizeof e};
    DWORD got = 0;
    for (BOOL more = Process32FirstW(all, &e); more; more = Process32NextW(all, &e))
        if (e.th32ParentProcessID == pid && e.th32ProcessID != other) got = e.th32ProcessID;
    CloseHandle(all);
    return got;
}

static int runs(DWORD pid) { return pi_kill((int)pid, 0) == 0; }

/* A suspended process with this id, or none: another program may have taken it. */
static PROCESS_INFORMATION come_back(DWORD id) {
    PROCESS_INFORMATION held[BATCH], again = {0};
    for (int round = 0; round < ROUNDS && !again.dwProcessId; round++) {
        int n = 0;
        for (; n < BATCH; n++) {
            held[n] = run(L"stay", CREATE_SUSPENDED);
            if (held[n].dwProcessId == id) { again = held[n]; break; }
        }
        while (n > 0) drop(held[--n]);
    }
    return again;
}

int wmain(int argc, wchar_t **argv) {
    GetModuleFileNameW(0, self, 600);
    if (argc > 1) {
        if (wcscmp(argv[1], L"wait")) run(L"wait", 0);
        if (wcscmp(argv[1], L"leave")) Sleep(600000);
        return 0;
    }
    DWORD id = 0, stranger = 0;
    PROCESS_INFORMATION again = {0};
    for (int i = 0; i < TRIES && !again.dwProcessId; i++) {
        PROCESS_INFORMATION gone = run(L"leave", 0);
        id = gone.dwProcessId;
        WaitForSingleObject(gone.hProcess, INFINITE);
        stranger = child_of(id, 0);
        CloseHandle(gone.hThread);
        CloseHandle(gone.hProcess);
        if (stranger) again = come_back(id);
        if (again.dwProcessId) break;
        printf("the id %lu did not come back\n", id);
        if (stranger) pi_kill((int)stranger, 9);
    }
    if (!again.dwProcessId) return 2;
    ResumeThread(again.hThread);
    DWORD own = 0;
    for (int i = 0; i < 500 && !own; i++) { Sleep(20); own = child_of(id, stranger); }

    pi_kill(-(int)id, 9);
    Sleep(300);
    int ended = own && !runs(own) && !runs(id), kept = runs(stranger);
    printf("its own child %s, a program of someone else %s\n", ended ? "ended" : "RUNS", kept ? "still runs" : "WAS ENDED");
    pi_kill((int)stranger, 9);
    return ended && kept ? 0 : 1;
}
