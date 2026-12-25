# First-party features: audit of `ported` rows and behavior differences

Reading only; nothing was run. Original: `pi-extensions` at ed50bb6c. Row verdicts are in `own-<feature>.tsv`.

## modes (`add/pi-add-mode`)

65 rows read: 56 equal, 9 weaker (all test only). Source read: engine, index, ui, editor, logic, store, colors, types
against `mode*.blood` and the mode call sites in `tui.blood`, `agent.blood`, `replace.blood`, `editor.blood`.

Differences no test covers (O = `packages/add/pi-add-mode/src`):

1. `--start-mode` lasts one session. The original applies the flag on every `session_start`, so `/new`, `/resume`
   and `/fork` come up in that mode again (O `index.ts:141-156`). Ours runs it once per process
   (`src/mode_agent.blood:177-179`) and `/new` leaves the mode (`:217-225`). Likely bug.
2. The mode panel has no colors: the original paints each name in its mode color, `default` in accent and `disabled`
   dim (O `ui.ts:42-66`); ours are plain (`src/mode_menu.blood:52-85`).
3. `/mode ` completion order: original `default`, names, `list new edit off` (O `index.ts:80-84`); ours names first,
   then `default` (`src/mode_menu.blood:5-9`).
4. No test or e2e case drives the screen side (alt+m, the panel, the editor of a mode, the standby label and the
   working line wired in `src/tui.blood`); only the functions below it are tested.
5. Renaming the active mode in the editor says nothing; the original notifies `Mode "<new>" active`
   (O `ui.ts:488`, `engine.ts:266`; ours `src/mode_menu.blood:249`).
6. RPC: the original sends the `<mode> standby` widget (no editor there) and runs `/mode new`/`edit` through the
   UI dialogs (O `engine.ts:545`, `ui.ts:149`); ours has no widget and answers `needs the terminal screen`
   (`src/mode_agent.blood:252`).
7. In an untrusted project `.pi-blood/modes.json` is ignored; the original always reads `.pi/modes.json`
   (O `store.ts:52`; `src/mode.blood:256`). Looks deliberate (project trust), not named in the guide.
8. Advisor error texts differ: `Advisor model: no credentials for p/m` / `p/m not found` against
   `Advisor model p/m has no configured credentials.` / `not found in pi's registry.` (O `engine.ts:308-312`).
9. The model picker of the editor has no `N model(s)` footer or `type to filter models` placeholder
   (O `ui.ts:262-272`; `src/mode_menu.blood:142`).

## goal (`core/pi-core-goal`)

43 rows read: 37 equal, 6 weaker (2 likely bug, 4 test only). Source read: `index.ts`, `usage-retry.ts`, README, the
four test files against `goal*.blood`, `recovery_tests`, `runtime_tests`, `usage_retry_tests` and the call sites in
`agent.blood`, `ext_agent.blood`, `tui.blood`. The `recovery` tests drive `pi.goal.Runtime`, so `goal_agent.blood` is
covered only by the 5 runtime cases. The goal e2e cases were not judged.

Differences no test covers (O = `packages/core/pi-core-goal/src/index.ts`):

1. After an automatic compaction in the middle of a run, the goal misses the run's replies. `Agent.answer` notes
   `from = a.messages.len()`, compaction rebuilds `a.messages` shorter (`src/compact.blood:624`), and `goal_ended`
   scans `from..len` (`src/goal_agent.blood:81-90`). Tokens go uncounted, and an error reply is not seen, so a usage
   limit or other error queues the next continuation at once. The original reads `agent_end`'s own messages
   (O `:760-800`). Likely bug (read, not run).
2. `/goal`, `/goal pause` and `/goal clear` typed during a run wait for the turn to end ("later: ..."); extension
   commands of the original run at once, so pause takes effect and the summary shows during the turn
   (`src/tui.blood:1868-1895`). Likely bug.
3. The status `Pursuing goal (…)` has no color; the original paints it accent, warning or success, and Senja's footer
   keeps those colors (O `:470-505`; `src/goal.blood:250-264`, `src/senja.blood:192-194`).
4. With `--no-builtin-tools` the goal tools are not offered and a goal pauses with a notice
   (`src/agent.blood:272`); the original's tools are an extension's and stay on.
5. A due continuation or usage retry does not start while a menu or picker is open (the screen is inside its own
   key loop); the original's timer starts the turn behind it.
6. `/goal ` completion matches fuzzily; the original matches the prefix (O `:850-860`; `src/tui.blood:1542`).
