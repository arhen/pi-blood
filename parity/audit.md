# Audit of `ported` rows

A row is weaker when an upstream assertion, input or parameter has no counterpart in its Blood test. Differences of
form are not counted: JavaScript object identity and async internals (call counts, `Buffer.concat`, `settled()`),
client API fields no user sees (JSON-RPC error `data`, `McpInitializeRejectedError.discoverError`), options of the
SDK that the program never sets, and concurrency that one thread of the program cannot have (two refreshes in one
process).

## parity/mcp.tsv

- Rows read: all 307 `ported` rows.
- Rows weaker: 51. Strengthened: 51. Set to pending: 0.
- Behaviors that were wrong, now fixed:
  - progress that an MCP server reports for a tool call was never shown (stdio now; calls over HTTP still show none
    before their result, since each blocks on its response);
  - an OAuth token past its expiry was sent until the server refused it;
  - `/mcp logout` kept the token in the session, so calls after signing out still ran;
  - a line from a server that is JSON but not JSON-RPC 2.0 was dropped without a report;
  - MCP tool results carried no `details` (`server`, `tool`, `fullOutputPath`);
  - an empty error result named the tool `mcp__server__tool` instead of the server's name for it.

## parity/codemode.tsv

- Rows read: all 413 `ported` rows.
- Rows weaker: 29. Strengthened: 23. Set to pending: 0.
- 6 rows were `ported` although no test had their input: `coerce-typebox.test.ts` 389, 394, 399, 419, 925, 930 convert
  a bigint or `undefined`, which have no JSON form. They are now `na` (`js-runtime`), like the file's other such cases.
- Behaviors that were wrong, now fixed:
  - calls a script made together to a tool with `executionMode: "sequential"` ran side by side;
  - a script's `store()` added its session entry without an `entry_appended` event.
- Also not counted here: usage of `models` calls is a session entry of its own, not `usage` on the tool result;
  the tool description lists the `models` API instead of naming a documentation file.

## The weaker rows of session, models, files, packages, settings, extensions, ai-core, ai-openai, ai-anthropic-google

A second pass over the rows that the audit calls weaker. "Found wrong" means the Blood test or current main already
had what the audit missed, or the difference is one of form. "Still weaker" rows were read and left as they are.

| Ledger | Strengthened | Finding wrong | Set to pending | Still weaker, read | Not reached |
|---|---|---|---|---|---|
| session | 36 | 2 | 2 | 13 | 10 |
| models | 36 | 13 | 0 | 10 | 0 |
| files | 19 | 9 | 0 | 7 | 0 |
| media | 14 | 1 | 0 | 4 | 0 |
| packages | 10 | 3 | 0 | 8 | 0 |
| settings | 8 | 2 | 0 | 5 | 0 |
| extensions | 1 | 4 | 1 | 5 | 0 |
| ai-core | 90 | 9 | 0 | 4 | 0 |
| ai-openai | 11 | 1 | 0 | 3 | 0 |
| ai-anthropic-google | 20 | 6 | 0 | 8 | 0 |

- Further weak rows found among `equal` rows: 2 of 11 read assertion by assertion (`file-mutation-queue` 5,
  `model-runtime-images` 6). Both are in `model-runtime-images` (93, 386) and are marked weaker.
- Behaviors that were wrong, now fixed:
  - the start, also in RPC mode, waited for the refresh of a sign-in token that had run out;
  - Esc could not end the wait for the token refresh of an extension's provider;
  - an extension's subscription sign-in was not marked `(sub)` in the footer;
  - `/import` gave the copy a new file name, not the name of the imported file;
  - `ctx.fork` of an extension reported no entry and no position in `session_before_fork`;
  - a provider registration that lists models took `api` from the registration before it;
  - `--session-id ""` was ignored without an error;
  - a request that Google refused reported its response headers to handlers.
- Set to pending: `agent-session-retry-events` 229, `agent-session-boundaries` 312, `extensions-runner` 1234
  (the notes in the ledgers say what differs).
- Seen, with no upstream case that asserts it: the calls of a sequential tool all send `tool_execution_start`
  before the first one runs.

Weaker rows that were not reached:

- session: coding-agent:agent-session-concurrent:181, coding-agent:agent-session-tree-navigation:175, coding-agent:interactive-mode-compaction:116, coding-agent:interactive-mode-compaction:248, coding-agent:agent-session-boundaries:747, coding-agent:5943-session-start-notify:386, coding-agent:5943-session-start-notify:419, coding-agent:5943-session-start-notify:443, coding-agent:9154-prompt-during-tree-navigation:32, coding-agent:9340-9777-auto-compaction-cancellation:78

ai-core, ai-openai and ai-anthropic-google after a third pass:

- Still weaker, ai-core: providers:724 (the two refreshes are two processes), sse:13 (raw lines are not kept),
  streaming-json:349 (a lone surrogate is no `str`), system-message-replay:126 (deprecated upstream).
- Still weaker, ai-openai: openai-codex-oauth:78 and 181 (the code's lifetime and interval are shown nowhere),
  openrouter-images:18 (a replaced request body of an image call).
- Still weaker, ai-anthropic-google: anthropic-message-threads:350 and 532, anthropic-strict-tool-fallback:321,
  bedrock-convert-messages:330 (one text per tool result), bedrock-error-metadata:173, mistral-http-transport:402
  (a split inside one UTF-8 character), radius-oauth:97 and 192 (only the screen offers a choice to leave).
- Findings that were wrong: the other writer of an OAuth refresh can only be another process, since two tasks of
  one program cannot share the lock; a request env, a change list of the streaming parser and a redirect
  catcher of the host app are SDK options the program never sets.
- Held as pi-blood does it, not as upstream: streamed tool arguments cost time linear in their length, but about
  1250 bytes allocated for each character (4100 for one huge array), where upstream holds 200.
- Ledger: validation-probes:703 named the 10,000-value enum test; it now names the table of reviewer probes.

## The unreached session and models rows (26 December)

- All 16 read. Fixed: RPC `get_state` said `isCompacting: false` during an automatic compaction; the model list of an
  extension's `oauth.modifyModels` did not follow `/login` and `/logout`.
- Left: RPC `get_state` during a branch summary that an extension command starts says `isCompacting: false`;
  `ctx.modelRegistry.complete` ignores the caller's `apiKey` and `headers` and does not route a virtual model.
- The "still weaker" rows that stayed as they are differ in form, need a fault that a test cannot inject, or add
  no assertion a user would miss.

## The weaker rows of editor, render, ui, ai-*, subagents, 9router and modes (26 December)

A row that is not "equal" now says why in the third column of its ledger.

| Ledger | Weaker before | Now equal | Still weaker | Set to na |
|---|---|---|---|---|
| editor | 5 | 4 | 1 | 0 |
| render | 8 | 6 | 2 | 0 |
| ui | 17 | 14 | 3 | 0 |
| own-subagent | 63 | 53 | 5 | 5 |
| own-9router | 2 | 2 | 0 | 0 |
| own-mode | 1 | 0 | 1 | 0 |
| ai-core | 4 | 0 | 4 | 0 |
| ai-openai | 3 | 0 | 3 | 0 |
| ai-anthropic-google | 8 | 0 | 8 | 0 |

- Many of the subagent rows already held their assertion; the ledger had not been updated.
- Behaviors that were wrong, now fixed:
  - the screen completed `@` names and paths with code of its own, not with the provider the tests drive: `@~/`,
    `@../`, quoted paths and ranked search did not work;
  - the running status in the editor border was accent and muted, not the border's color;
  - subagent mail from an unknown task was accepted;
  - a refused Anthropic message thread was asked again with the same body when an extension had replaced it.
- Removed: `wave_notation`, which nothing called (its five cases are `na`).
- Seen, not fixed: `ctx.ui.custom` drops `overlayOptions`, so there is no non-capturing overlay.

## The weaker rows of session, extensions, packages and settings (26 December)

config and tools had none.

| Ledger | Rows | Now equal | Still weaker |
|---|---|---|---|
| session | 25 | 21 | 4 |
| extensions | 6 | 2 | 4 |
| packages | 8 | 4 | 4 |
| settings | 5 | 5 | 0 |

- Behaviors that were wrong, now fixed:
  - RPC `get_state` said `isCompacting: false` while an extension command summarized a branch, and a prompt sent then
    was taken;
  - `ctx.navigateTree` asked for by a handler during a compaction or another navigation was made afterwards;
  - an extension provider's `streamSimple` got no `timeoutMs`, `websocketConnectTimeoutMs` or retry limits.
- Still weaker, the reasons are in the ledgers. Differences a user can meet: a terminal lost while a shutdown runs
  has no 5 s forced exit; a failed write to the terminal is not classified as a lost terminal.
- Seen: an extension tool that waits only for its abort signal fails at once ("waiting on a promise that can never
  settle").

## Third pass over models, media and files (26 December)

- Each row still weaker in these three ledgers has its reason in the third column.
- Fixed: the outline of an HTML export named a tool result `[read]`, not `[read: path:lines]`; the run time of a
  bash command was counted from after the spawn.
- Left: `ctx.modelRegistry.complete` does not route a virtual model or take the caller's `apiKey` and `headers`; RPC holds an
  extension's command sent during a run until the run ends.
