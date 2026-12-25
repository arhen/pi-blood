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

43 rows read: 38 equal, 5 weaker (2 likely bug, 3 test only). Source read: `index.ts`, `usage-retry.ts`, README, the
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

## subagents (`core/pi-core-subagent`)

324 rows read: 261 equal, 63 weaker (13 likely bug, 7 unclear, 43 test only). Rows were compared case by case; many
`equal` rows call internal functions where the original does the same.

Source read in full: `index.ts` from line 200 (tools, hooks, shortcuts) and `openSession`/`openPeek`/`/subagents`,
`format.ts`, `run-widget.ts`, `session-view.ts`, `peek.ts`, `resumeTask`/`cancel*` of `manager.ts`, against
`subagent_view`, `tui_subagent`, `subagent_format`, `subagent_config`. NOT read for behavior: the rest of
`manager.ts` (spawning, child events, limits), `delivery.ts`, `child.ts`, `worktree.ts`, `models.ts`,
`agentfile.ts`, `presentation.ts`, `schemas.ts`.

Differences no test covers (O = `packages/core/pi-core-subagent/src`):

1. A subagent's answer does not stream in its session view: only the tool calls it is writing are drawn; text and
   thinking appear when the message is saved (O `session-view.ts` `stream`, `manager.ts:444`;
   `src/subagent_board.blood:316-325`, `src/tui_subagent.blood` `replay_child`). Likely bug.
2. The session view has no crumb: not the agent's name, status or `1/3`. The header is only `◀ Leader working`
   (O `session-view.ts` `render`; `src/subagent_view.blood:308-330`). Likely bug.
3. Its input is one line: no shift+enter, history, completion or working spinner with seconds; `ctrl+t` goes into
   the field instead of toggling thinking; the mouse wheel does not scroll it (O `session-view.ts` `ChildEditor`,
   `handleInput`, `handleMouse`; `src/subagent_view.blood:248-285`). Likely bug.
4. Its footer is one dim line (cwd, model tag, tools, usage); the original has provider and model in color, token
   totals, cost and a context bar with percent. No `end of session · typing resumes it` and no
   `(agent has not started yet)`; the send notice does not expire (O `session-view.ts` `footer`).
5. The leader is never told the delegation rules. The original puts ten guidelines on the `subagent` tool into the
   system prompt (batch in one call, inline agents read-only, verify, end your turn, resume); ours has them only in
   the namespace reference that `describeNamespace` returns (O `index.ts:307-317`; `src/subagent_tools.blood:17,65`,
   `src/context.blood:285`). Likely bug.
6. `resume_subagent` with `model` overrides the model of the agent file; the original re-applies the file's model
   (O `manager.ts:1183-1186`; `src/subagent_tools.blood:262-292`). Likely bug.
7. The pane: no `1/3` counter, no `→` tail of the selected agent, the question is `abort this subagent? y to confirm`
   without the name, no `Aborted subagent <name>.` notice, and with no subagents it opens an empty box instead of
   the notice (O `peek.ts`, `index.ts` `openPeek`; `src/subagent_view.blood:295-305`, `src/tui.blood:3581`).
8. The widget does not mark an agent that is talking (`name ⇄`, pulsing) (O `format.ts` `themedTaskLine`,
   `run-widget.ts` `maybePulse`; `src/subagent_view.blood:120-135`).
9. Wave notation (`wave1[a ∥ b] → gate → wave2[c]`) is computed by `pi.subagent.wave_notation`, which nothing calls;
   the original shows it, the mode `graph 2` and the task plan on the spawn call (O `index.ts` `renderCall`). What
   pi shows for a nested codemode call was not checked.
10. `subagent_models` writes `price: unavailable` where the original writes
    `unavailable (provider did not report rates)` (O `format.ts` `priceTag`).

### Checked against the running program (25 December)

- Confirmed and fixed: 1, 2, 3 (with history, ctrl+t and working line), 4, 5, 6, 7, 8, 10. The wheel of 3 was not
  done then: it was wired only by commit 119d33c (26 December). Also found and
  fixed: `concurrency` below 0 gave 3 where the original gives 1; a `/goal` or `/9router-*` notice sent during a run
  was not shown on the screen.
- 3, completion: wrong. The original's child editor has no completion source.
- 9: wrong for codemode. The wave notation and task plan are `renderCall` of a direct tool call; a nested codemode
  call shows its name and arguments only, and there is no direct mode here.
- manager.ts, child.ts, worktree.ts, agentfile.ts, runtime.ts and schemas.ts read against ours: no other difference a
  user or the leading model would notice. Ours keeps an inline prompt on resume and never deletes an unknown
  worktree directory; both on purpose. delivery.ts and models.ts were left to their ported cases.
- Test-only rows not strengthened on 25 December (26 December: strengthened; `routes` 87 not looked at): `manager.test.ts:222`, `:230` (not visible), `manager-semantics` 116, 155, 174,
  `routes` 87, 327, `state` 263, 270, `selection-regression` 149, 155; `surface` 47, 56, 92 keep their inputs
  because upstream's own validation coerces them.

## 9router (`add/pi-add-9router`)

21 rows read: 19 equal, 2 weaker (test only). Source read whole.

1. Without `9router-config.json` or `NINE_ROUTER_*` nothing is asked or said; the original tries
   `http://localhost:20128` and reports on session start. The test `without configuration asks nothing` shows this is
   meant, but the guide does not name it.
2. The notice on session start comes once per process; the original repeats it on `/new` and `/resume`
   (`src/tui.blood:2113-2120`).
3. After `Connection` in `/9router-config` the menu closes; the original returns to it
   (`src/ninerouter_screen.blood:40-41`).
4. `/9router-*` typed during a run waits for the turn to end, as for `/goal`.
5. A `9router-config` entry of an old session does not restore the config (the original migrates it).

25 December: 2, 3 and 4 confirmed and fixed (4: status, reload and commands with an argument apply at the run's next
turn; the ones that open a menu still wait). 1 is on purpose. 5 left.

## Not reached

The senja rows (another lane). The e2e cases were not judged. Nothing was built or run.
