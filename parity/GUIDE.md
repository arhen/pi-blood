# Porting upstream's tests

Goal: pi-blood behaves like upstream pi 1.11.0, proven by upstream's own test cases rewritten in Blood.
Upstream is read-only at `~/Code/personal/pi-upstream` (commit 2411087). `parity/<lane>.tsv` lists every case
of your lane as `case<TAB>title<TAB>status<TAB>blood test<TAB>note`; a case id is `package/test/file.test.ts:line`.

## The loop

1. Take an upstream test file. Read it and the source it tests.
2. Write its cases as Blood tests in `src/parity/<short-file-name>_tests.blood`, `namespace pi.parity.<short_file_name>`.
   Keep upstream's inputs and expected values. Every file in `src/parity`, helpers too, ends in
   `_tests.blood`, or it is compiled into the program. Name each test after the upstream title; add the file's subject
   when that alone is not unique, since the ledger finds tests by name.
3. A failing test means pi-blood is wrong or lacks the feature: **fix or add the feature** in `src/`. That is the
   point of this work. Do not change an expected value to fit the port.
4. Fill in the ledger rows, run the checks, commit. One upstream file, or a few small ones, per commit.

Do the files that test what users rely on first, and small self-contained ones before large harnesses.

## Written in Blood, not carried over

This is a rewrite. Behavior is implemented in Blood, and tests are written in Blood. Never bundle, embed or transpile
upstream's TypeScript or JavaScript (nor its tests) to run in QuickJS: that only proves upstream agrees with itself.
QuickJS exists for code that users and models write. The only places that may start a VM are `src/codemode.blood`
(model scripts; `src/prelude.blood` is the environment those scripts see) and `src/ext.blood` (user extensions).
Tests may run short scripts of their own through codemode or an extension when that is the feature under test.
`ledger.mjs check` enforces this.

## Provider priority (user decision)

First: **OpenCode** (`opencode`, `opencode-go`), **GPT** (`openai` with an API key or ChatGPT sign-in, `openai-codex`),
**Claude** (`anthropic` with an API key) and **Radius** (`radius`). Sign-in, model listing, streaming
and errors of these four work end to end before anyone starts on another provider.

**Accounts** (user decision, 24 December): sign-in for OpenAI (Codex/ChatGPT), Radius, OpenCode and Anthropic. Account
sign-in for xAI, Kimi, Meta, GitHub Copilot and Google AI Ultra is dropped: `na`, `user-dropped: <provider> account
sign-in`. API keys for them stay.

**The Anthropic subscription goes through the user's installed `claude` program**, which signs in and talks to Anthropic
as itself (`src/claude_cli.blood`). pi-blood never presents itself as Claude Code: not its client id, `claude-cli` user
agent, "You are Claude Code", tool names or beta flags, and it never reads that program's stored credentials. Upstream
cases that assert such a disguise stay `pending` with the note `not built: presents pi-blood as Claude Code`.

Sign-in stays compact: `pi auth login` and `/login` without an argument list these four first; every other provider with
an API key sits behind one "Other provider (API key)" entry. One module, `src/login.blood`, holds sign-in, storage and
refresh for all of them, on the callback server and PKCE code that `src/oauth.blood` already has for MCP.

## A compact prompt (user decision, 25 December)

pi's short system prompt is part of what makes it good. Add a line only when the model needs it on every request;
what it needs now and then belongs in a tool's own description, in `api()` or in the installed docs. Codemode is
preferred by one rule, never forced: direct calls run. The three goal tools are declared only while
the session has a goal (user decision, 26 December). `codemode.mode` is upstream's: `on` (default) and `only`.

## First-party features (user decision, 24 December)

Six of the user's own pi extensions become part of pi-blood itself, written in Blood, not run as extensions:

| Feature | Source under `~/Code/personal/pi-extensions/packages` (read-only) | Blood files | Ledger |
|---|---|---|---|
| subagents | `core/pi-core-subagent` | `src/subagent*.blood` | `parity/own/subagent.tsv` |
| goal | `core/pi-core-goal` | `src/goal*.blood` | `parity/own/goal.tsv` |
| modes | `add/pi-add-mode` | `src/mode*.blood` | `parity/own/mode.tsv` |
| senja | `add/pi-senja` | `src/senja*.blood`, theme data | `parity/own/senja.tsv` |
| 9router | `add/pi-add-9router` | `src/ninerouter*.blood` | `parity/own/9router.tsv` |
| speed (added 26 December) | `core/pi-core-tps-stats` | `src/tps.blood` | none: its test is one script without named cases; the `tps:` tests hold its assertions |

- Their own tests are ported like upstream's, one ledger row per case, in `parity/own/`, which is not part of upstream's
  totals. Same columns and statuses.
- **Subagents have one way in: codemode.** Scripts call `tools.subagent(...)` and the other eight tools in the namespace
  `subagents`; none is declared to the model directly. The `direct` and `auto` routing, `/subagents mode` and its saved
  preference do not exist here; their cases are `na`, `user-dropped: codemode is the only subagent mode`.
- Files live under `~/.pi-blood/` and `.pi-blood/` (`modes.json`, `subagents-config.json`), never under `~/.pi`.
- They are part of pi-blood: nothing turns one off, with one exception (user decision, 26 December): what limits the
  tools (`--tools`, `--no-tools`, `--exclude-tools`, `defaultTools`, a mode's list, codemode off) also takes subagents
  away, since a subagent can run `bash` and a read-only run would not be read-only. Senja is the terminal look, not an option; only its colors are a
  theme (`dark` and `light` stay). `--tools`, `--exclude-tools`, `defaultTools`, modes and extensions do not take the
  goal tools away, and an extension's `/mode` or `update_goal` does not replace the built-in one.
- They work without any package installed, in the screen, RPC, JSON and print modes as far as each makes sense there.

## Statuses

- `ported`: a Blood test asserts the same behavior. Column 4 is its exact name. Several upstream cases may share one
  table-driven Blood test only if every case's own input and expectation is in it.
- `na`: cannot apply. The note starts with one of `js-runtime`, `js-api`, `live`, `windows`, `repo`, `user-dropped`,
  `service` or `helper-binary`, then `: ` and why. `ledger.mjs` defines them. "pi-blood does not have this" is never a reason. Neither is an SDK-shaped test: ask what a user would see if
  the behavior were missing (a lost sign-in, an empty list, a frozen screen). If there is anything, port that.
- `pending`: everything else. Leave honest pending rows, with a note on what is missing. A pending row is fine;
  a false `ported` or `na` is not. Your rows will be spot-checked against the upstream source.

Where pi-blood differs on purpose, test the pi-blood form of the same behavior: `~/.pi-blood` instead of
`~/.pi/agent`, `.pi-blood/` instead of `.pi/`, plain JavaScript extensions with the API in `src/docs.blood`
instead of TypeScript ones. `durable` and `chord` are out of scope.

## Who owns which shared file

Change a file you do not own only by a few lines, and put new features in new files: large edits to one file by two
agents cost more time than they save.

| Lane | Owns |
|---|---|
| session | agent, session, compact, rpc, estimate, retry |
| settings | settings, context, the argument parsing in main |
| packages | new `package.blood`: installing, listing, loading resources of packages |
| models | model, catalog, `--list-models`; login belongs to ai-anthropic-google |
| extensions | ext, docs (the extension API pi-blood reads to know itself; keep it exact) |
| files | tools, builtin, search, edit, truncate |
| editor | keys, new `editor.blood` (text field, undo, kill ring, history, autocomplete, fuzzy, keybindings) |
| render | ansi, markdown, new files for LaTeX, Mermaid, images, overlays and the alternate screen |
| app | tui, commands: puts what editor and render make on the screen; themes, selectors, status, resume |
| media | new files: image resizing, clipboard, HTML export and sharing, bug report, crash log |
| ai-extra | new files: classifiers, image generation, telemetry |

Commit small, `git merge main` often, and commit an interface others wait for before the rest.

## Landing on main

Land your own work: commit, then run `parity/land.sh` from your worktree. It merges main into your branch, checks it and
returns at once; go on working. A worker tests all waiting branches together with the full tests, build, e2e and ledger
and moves main when they pass. Look later with `parity/land.sh status`: a conflict or failure is explained there; fix it
and ask again. Do not wait for it and do not run the full suite yourself before asking. Ask every 30 to 60 minutes of
work, not once at the end: whoever lands late resolves the conflicts, keeping the behavior of both sides. This is the
only way anything of yours reaches main; never commit in the main checkout. The orchestrator reviews what landed and will
undo a landing that breaks the rules above.
You need not report that something is ready to merge.

## Differential checks

Where the behavior is a pure function (parsing, matching, wrapping, coercion), a random comparison with the real
upstream finds what copied cases miss. `bench/schema-fuzz.mjs` is the model: a Node script runs the installed upstream
on random input and writes a TSV; a Blood test named by an environment variable compares. Add one when it is cheap.
The installed build is `~/.pi/agent/install/releases/1.11.0/node_modules/@earendil-works/`, read-only.

## Working in the repository

You are in your own git worktree. Before anything else:

    export PATH=$HOME/Code/personal/pi-blood/parity/bin:$HOME/.blood/bin:$PATH    # `blood` waits its turn
    [ -d .blood ] || cp -cR ~/Code/personal/pi-blood/.blood .blood     # a free clone; never download again

- `blood check` (whole package, fast), `blood test -k '<substring>'`, `blood test`.
- `blood build pi.main -o ./pi && node test/e2e.mjs [filter]` runs the real program against mock servers.
- `node parity/ledger.mjs check <lane>` must report nothing false before each commit.
- Commit on the branch you are on, with `git add` on your own files. Never push, never touch other worktrees,
  `~/.pi`, `~/.pi-blood` or upstream. Other lanes work at the same time: keep changes to shared files small and
  local, do not reformat or reorganize, and put new features in new files where that is natural.
- No network calls to real providers, no real credentials, no global installs. Tests use local mock servers,
  a fresh directory under `/tmp`, and clean up after themselves. Never launch a browser: export
  `BROWSER=/usr/bin/true` in your shell, since sign-in code opens the system browser otherwise.
- Up to 14 agents share 10 cores and 16 GB, and too many compilers at once froze this Mac. `parity/bin/blood` lets two
  compiler runs go at a time, waits while memory is short, and queues the
  rest, so never call `~/.blood/bin/blood` directly. While you wait for a slot, nothing else is lost: batch your edits,
  use `blood check` and `blood test -k <your files>` while working, and the full test, build and e2e only before a commit.
- When `.blood` passes 1 GB, `rm -rf .blood/store-main` in your worktree; it is only the build cache.
- Do not use `git stash`: all worktrees share one stash, so `git stash pop` can take another lane's work. To set work
  aside, commit it on your branch and go on from there.
- Commit and merge with `~/Code/personal/pi-blood/parity/commit.sh commit ...` and `... merge ...` instead of `git
  commit` and `git merge`. It signs; only when the signing agent does not answer, it commits unsigned and writes the
  commit to `.git/unsigned-commits.log`, since the user signs those later (his decision, 24 December). Do not pass
  `--no-gpg-sign` yourself and do not change git's configuration.
- Do not add dependencies.
- The machine is shared: no `blood test` in a loop, one build at a time.

Code style: shortest code that is right. No abstraction without a second user, no comments that repeat the code; a
comment only says what the code cannot. Plain English, ASD-STE100 style, in comments and messages.

## Blood in a few lines

Docs: `blood guide language|ownership|effects|std|concurrency|testing|traps`, `blood show NAME`,
`blood map --sig 'std.text.*'`. What cost time so far:

- Module functions are called by full path (`pi.tool.quoted(s)`); there are no imports. Functions without `pub` are
  still visible inside the package; `priv` ones are not. Tests in one namespace must have distinct names.
- Tests that touch the world start with `provide { pi.World } { ... }`; helpers need
  `needs { pi.World, std.tasks.Tasks }`. Code that runs in forks or `par_map` may only need `pi.Crew`.
- In strings `$` is `$$`; `"\u{e9}"`, `"\x1b"` and raw `r#"..."#` work. `s[a..b]` is a view; `.clone()` it to keep it.
- `let x = f() ?? return` handles failures; `try f()` gives a `Result`; bind it with `let` before `match`, because
  `match try f() {` does not parse. Enum errors need every variant named, or `e =>`.
- A closure with typed parameters needs a return type: `{ (a: T, b: T) -> Ordering => ... }`; otherwise `{ a => ... }`.
- `for x in move list` owns the items. Array literals are not `Vec`: annotate `let v: Vec<str> = ["a"]`.
- `a ?? false && b` means `a ?? (false && b)`. Always write `(a ?? false) && b`; the same goes for `==`, `<`, `+`.
- `if s.opt is .Some(x) { x.n += 1 }`, `let .Some(x) = s.opt else {..}; x.n += 1` and `let x = s.part; x.n += 1` change
  a **copy**, without any warning. Write `s.part.n += 1`, or take the value out, change it and put it back.
- Match arms end with a newline, or `,` when the arm is one expression followed by another arm on a new line.
- Linear values (`Host`, `Agent`, `Io`, `Channel`, `CancelSource`) must be closed: use `defer`.
