/* Where the words of a text written without spaces start and end. Byte offsets, two per word. */
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

/* The system's ICU, whose headers are not always there. Its word dictionaries are the ones upstream uses. */
typedef struct UBreakIterator UBreakIterator;

#ifdef __APPLE__
UBreakIterator *ubrk_open(int type, const char *locale, const uint16_t *text, int32_t len, int *status);
int32_t ubrk_first(UBreakIterator *);
int32_t ubrk_next(UBreakIterator *);
int32_t ubrk_getRuleStatus(UBreakIterator *);
void ubrk_close(UBreakIterator *);
static int found_icu(void) { return 1; }
#else
#include <stdatomic.h>
#include <stdio.h>

static UBreakIterator *(*ubrk_open)(int, const char *, const uint16_t *, int32_t, int *);
static int32_t (*ubrk_first)(UBreakIterator *);
static int32_t (*ubrk_next)(UBreakIterator *);
static int32_t (*ubrk_getRuleStatus)(UBreakIterator *);
static void (*ubrk_close)(UBreakIterator *);

#ifdef _WIN32
#include <windows.h>
static void *named(void *lib, const char *name) { return (void *)GetProcAddress((HMODULE)lib, name); }
/* Part of Windows 10 1903 and newer. */
static void *open_icu(char *suffix, size_t room) { (void)room; suffix[0] = 0; return LoadLibraryExW(L"icu.dll", 0, LOAD_LIBRARY_SEARCH_SYSTEM32); }
#else
#include <dlfcn.h>
static void *named(void *lib, const char *name) { return dlsym(lib, name); }
/* Linux names the library and each of its functions after the version. */
static void *open_icu(char *suffix, size_t room) {
    for (int version = 90; version >= 55; version--) {
        char file[32];
        snprintf(file, sizeof file, "libicuuc.so.%d", version);
        void *lib = dlopen(file, RTLD_NOW | RTLD_LOCAL);
        if (lib) { snprintf(suffix, room, "_%d", version); return lib; }
    }
    return 0;
}
#endif

/* Looks once. Threads that look at the same time find the same. */
static int found_icu(void) {
    static atomic_int state; /* 1: there, 2: not there */
    int now = atomic_load_explicit(&state, memory_order_acquire);
    if (now) return now == 1;
    char suffix[8], name[40];
    void *lib = open_icu(suffix, sizeof suffix);
    int all = lib != 0;
#define FIND(f) if (all) { snprintf(name, sizeof name, #f "%s", suffix); *(void **)&f = named(lib, name); all = f != 0; }
    FIND(ubrk_open) FIND(ubrk_first) FIND(ubrk_next) FIND(ubrk_getRuleStatus) FIND(ubrk_close)
#undef FIND
    atomic_store_explicit(&state, all ? 1 : 2, memory_order_release);
    return all;
}
#endif

#ifdef _WIN32
/* Seconds east of UTC in the zone `name` at `at`, seconds since 1970. Returns 0 for a zone it does not know. Windows keeps
   no TZif files, but its ICU has the same zones. */
int pi_zone_offset(const uint8_t *name, size_t len, int64_t at, int32_t *out, size_t cap) {
    void *lib = open_icu((char[8]){0}, 8);
    if (!lib || len > 63 || !cap) return 0;
    void *(*open)(const uint16_t *, int32_t, const char *, int, int *) = named(lib, "ucal_open");
    void (*set)(void *, double, int *) = named(lib, "ucal_setMillis");
    int32_t (*get)(const void *, int, int *) = named(lib, "ucal_get");
    int32_t (*zone)(const void *, uint16_t *, int32_t, int *) = named(lib, "ucal_getTimeZoneID");
    void (*shut)(void *) = named(lib, "ucal_close");
    if (!open || !set || !get || !zone || !shut) return 0;
    uint16_t id[64], got[64];
    for (size_t i = 0; i < len; i++) id[i] = name[i];
    int status = 0;
    void *calendar = open(id, (int32_t)len, "", 0, &status);
    if (!calendar) return 0;
    static const char unknown[] = "Etc/Unknown";
    int32_t n = zone(calendar, got, 64, &status);
    int known = n != sizeof unknown - 1;
    for (int32_t i = 0; !known && i < n; i++) known = got[i] != unknown[i];
    set(calendar, (double)at * 1000, &status);
    *out = (get(calendar, 15 /* UCAL_ZONE_OFFSET */, &status) + get(calendar, 16 /* UCAL_DST_OFFSET */, &status)) / 1000;
    shut(calendar);
    return known && status <= 0;
}
#else
int pi_zone_offset(const uint8_t *name, size_t len, int64_t at, int32_t *out, size_t cap) { (void)name; (void)len; (void)at; (void)out; (void)cap; return 0; }
#endif

/* 0 without an ICU: a run of such characters is then one word. */
int pi_word_bounds(const uint8_t *text, size_t len, uint32_t *out, size_t cap) {
    if (!found_icu()) return 0;
    /* UTF-16, and the byte offset of each of its units. The text is valid UTF-8. */
    uint16_t *units = malloc((len + 1) * sizeof *units);
    uint32_t *at = malloc((len + 1) * sizeof *at);
    size_t n = 0;
    int32_t count = 0;
    if (units && at) {
        for (size_t i = 0; i < len;) {
            uint8_t first = text[i];
            int size = first < 0x80 ? 1 : first < 0xe0 ? 2 : first < 0xf0 ? 3 : 4;
            uint32_t c = size == 1 ? first : first & (0x7f >> size);
            for (int k = 1; k < size && i + k < len; k++) c = c << 6 | (text[i + k] & 0x3f);
            if (c >= 0x10000) {
                at[count] = i;
                units[count++] = 0xd800 + ((c - 0x10000) >> 10);
                c = 0xdc00 + (c & 0x3ff);
            }
            at[count] = i;
            units[count++] = c;
            i += size;
        }
        at[count] = len;
        int status = 0;
        UBreakIterator *words = ubrk_open(1 /* UBRK_WORD */, "", units, count, &status);
        if (words && status <= 0) {
            int32_t from = ubrk_first(words), to;
            while (n + 2 <= cap && (to = ubrk_next(words)) != -1) {
                /* Below 100: space and punctuation. */
                if (ubrk_getRuleStatus(words) >= 100) { out[n++] = at[from]; out[n++] = at[to]; }
                from = to;
            }
        }
        if (words) ubrk_close(words);
    }
    free(units);
    free(at);
    return (int)n;
}
