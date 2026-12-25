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
| models | 29 | 8 | 0 | 14 | 6 |
| files | 11 | 8 | 0 | 16 | 0 |
| packages | 10 | 3 | 0 | 8 | 0 |
| settings | 8 | 2 | 0 | 5 | 0 |
| extensions | 1 | 4 | 1 | 5 | 0 |
| ai-core | 52 | 3 | 0 | 5 | 43 |
| ai-openai | 4 | 0 | 0 | 11 | 0 |
| ai-anthropic-google | 12 | 5 | 0 | 15 | 2 |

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
- models: coding-agent:model-runtime-modify-models-compat:371, coding-agent:radius:207, coding-agent:remote-catalog-provider:400, coding-agent:7443-model-command-cached-match:20, coding-agent:virtual-models:80, coding-agent:virtual-models:233
- ai-core: ai:constrained-sampling:401, ai:error-body:278, ai:event-stream:121, ai:images-models:202, ai:images-models:347, ai:images-models:374, ai:images-models:389, ai:oauth-device-code:68, ai:oauth-device-code:98, ai:oauth-callback-server:54, ai:oauth-callback-server:121, ai:oauth-callback-server:149, ai:oauth-callback-server:176, ai:providers:56, ai:providers:512, ai:stream:395, ai:stream:399, ai:stream:407, ai:stream:411, ai:stream:684, ai:stream:688, ai:stream:692, ai:stream:696, ai:stream:1579, ai:streaming-json:349, ai:streaming-json:514, ai:streaming-json:567, ai:streaming-json:589, ai:streaming-json:752, ai:streaming-json:763, ai:streaming-json:799, ai:streaming-tool-arguments:341, ai:streaming-tool-arguments:362, ai:validation-probes:703, ai:models-runtime:356, ai:models-runtime:498, ai:models-runtime:550, ai:models-runtime:626, ai:models-runtime:991, ai:models-runtime:1190, ai:models-runtime:1237, ai:models-runtime:1299, ai:models-runtime:1323
- ai-anthropic-google: ai:mistral-http-transport:40, ai:radius-oauth:400
