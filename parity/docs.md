# Documented features the upstream tests barely cover

One line per documented item that was missing or differs. Upstream paths are under `coding-agent/`.
Tests are in `src/parity/documented_settings_tests.blood` unless named otherwise.

## settings.md

| Item | Upstream | State |
|---|---|---|
| `thinkingBudgets` | docs/settings.md:16 | Fixed: "thinking budgets setting is what the model is asked for" |
| project `settings.json` in each request (transport, timeouts, budgets) | docs/settings.md:3 | Fixed: "a project's settings.json changes a request only when the project is trusted" |
| `terminal.showImages`, `terminal.imageWidthCells` | docs/settings.md:118 | Fixed: "terminal.showImages and terminal.imageWidthCells shape an inline image" |
| `showHardwareCursor`, `PI_HARDWARE_CURSOR` | docs/settings.md:117 | Fixed: "showHardwareCursor shows the terminal's cursor in place of the drawn one, in both screen modes"; test/e2e.mjs "terminal: showHardwareCursor ..." |
| `terminal.clearOnShrink`, `PI_CLEAR_ON_SHRINK` | docs/settings.md:120 | Fixed: "terminal.clearOnShrink clears the screen when the content shrinks" |
| `editorPaddingX`, `autocompleteMaxVisible` | docs/settings.md:114 | Fixed: "editorPaddingX and autocompleteMaxVisible reach the editor" |
| `markdown.codeBlockIndent`, `markdown.showLinkUrls` | docs/settings.md:128 | Fixed: "markdown.codeBlockIndent and markdown.showLinkUrls change a rendered reply". The Senja look draws code behind a bar and takes no indent |
| `/settings` rows for the settings above and `treeFilterMode` | src/modes/interactive/components/settings-selector.ts:819 | Added |
| `warnings.anthropicExtraUsage` | docs/settings.md:176 | Differs: subscription tokens are refused, so the warning has no case |
| `collapseChangelog` | docs/settings.md:174 | Differs: pi-blood shows no changelog |
| `enableAnalytics`, `trackingId` | docs/settings.md:175 | Out of scope |

## environment-variables.md

| Item | Upstream | State |
|---|---|---|
| `PI_CODING_AGENT=true` in child processes | src/cli/setup.ts:6 | Fixed: "child processes see PI_CODING_AGENT" |
| `PI_TUI_WRITE_LOG` | ../tui/src/terminal.ts:184 | Fixed: "PI_TUI_WRITE_LOG receives what is drawn"; frames only, not the setup codes |
| `PI_CODEMODE_MAX_WORKERS` | src/extensions/codemode/execute.ts:69 | Differs: default 4, not 2. How many of the `codemode` calls of one reply run at once; the rest wait in order (`src/codemode_run.blood`) |
| `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR` | docs/environment-variables.md | Differs: `PI_BLOOD_DIR`, `PI_BLOOD_SESSION_DIR` |

## json.md, rpc-commands.md, rpc-extension-ui.md

| Item | Upstream | State |
|---|---|---|
| `thinking_level_changed` event | docs/json.md:124 | Fixed: "rpc emits thinking_level_changed before its response". Changes from RPC commands and extensions; print JSON mode changes no level itself |
| `setWidget` `placement: "belowEditor"` | docs/rpc-extension-ui.md:144 | Fixed: "a widget placed belowEditor is drawn under the editor" |
| `get_commands` `sourceInfo` | docs/rpc-commands.md:826 | Prompts and skills: "rpc get_commands says where a prompt template comes from", "rpc get_commands gives a skill its scope". Extension commands: "rpc get_commands names the file of an extension command" |

## virtual-models.md, themes.md, mcp.md

| Item | Upstream | State |
|---|---|---|
| `--model` names a virtual model an extension registers | docs/virtual-models.md:5 | Fixed: "--model names a virtual model that an extension registers" (it chose `openrouter/auto` for `router/auto`) |
| hot reload of the active `<dir>/themes/<name>.json` | docs/themes.md:68 | Fixed: "saving the active theme file asks for a reload, a half written one waits" |
| client ID metadata document | docs/mcp.md (OAuth) | Differs: pi's documents name "pi", so pi-blood registers a client as `pi-blood` |

## extensions.md, notices and members

| Item | Upstream | State |
|---|---|---|
| `ctx.ui.notify` shows at once, with its level; RPC sends method `notify` with `notifyType` | interactive-mode.ts:3190, docs/rpc-extension-ui.md:97 | Fixed: test/e2e.mjs "a notice shows while the tool that follows it still runs" and "... while a reply streams". Upstream merges two information lines in a row; pi-blood keeps each |
| every documented `pi.*` and `ctx.*` member is defined | docs/extensions.md | test/e2e.mjs "every documented pi and ctx member is defined" |
| `ctx.executeTool` `signal` | types.ts:399 | Differs: only a signal aborted before the call stops it |
| `execute(toolCallId, params, signal, onUpdate, ctx)`, also of `pi.create*Tool` | types.ts:705, tool-definition-wrapper.ts | Fixed: test/e2e.mjs "extensions: a tool gets upstream's five arguments, and a built-in one takes them too" |
| `renderCall(args, theme, context)`, `renderResult(result, options, theme, context)`, message and entry `(x, options, theme)` | types.ts:714, 1636 | Fixed, with components as return values: "terminal: an extension's renderers, written as upstream writes them, ...". `context` has no `lastComponent`, `executionStarted`, `argsComplete`, `showImages`, `durationMs`, `outputPad`; `isPartial` is always false |
| `theme.fg`, `theme.bg` | docs/extensions.md#theme-colors | Fixed: the shown theme's colors. No `theme.colors`, `theme.appearance`, `highlightCode` |
| overlay `handle.focus`, `unfocus`, `isFocused` | docs/extensions.md#overlay-mode-experimental | Fixed (defined). Differs: an overlay is drawn in the editor's place, `overlayOptions` are not read |
| `sendMessage` image content | docs/extensions.md#pisendmessagemessage-options | Fixed: "extensions: a custom message with an image reaches the model as blocks" |
| `project_trust` `ctx.ui` on the terminal, a `no` answer, `remember` | docs/extensions.md#project_trust | Fixed: "terminal: a project_trust handler asks on the screen ...". Differs: a saved "trusted" is not asked about again |
| `sourceInfo` of a user's or project's extension | docs/extensions.md#pigetcommands | Fixed: "extensions: getCommands and getAllTools say where ..." |
| `setEditorComponent` keeps the draft | interactive-mode.ts | Fixed: "between the default and a replacement editor" (the draft was lost) |
| sign-in links with control characters | utils/web-url.ts | Fixed: "keeps control characters in URLs from ending terminal hyperlinks" |

### Call signatures that still differ

| Call | Upstream | pi-blood |
|---|---|---|
| `pi.exec` | `(command, args, options)` | also `(command, { timeout })`, through bash; `options.signal` aborted during the run does not stop it |
| `addAutocompleteProvider` | provider's `applyCompletion` | not called: `value` replaces `prefix` |
| `custom` and editor components | `handleInput(data)` | `handleInput(data, keyName)`; no `invalidate`, no `CustomEditor` to extend |
| `registerVirtualModel` | `route(request)` | `route(request, ctx)` |
| `newSession` `setup` | appenders return the entry id | return nothing |
| `navigateTree`, `newSession`, `fork`, `switchSession` in an event handler or shortcut (upstream's `ctx` has them in commands only) | not there | happen after the handler returns, `cancelled` is false |
| `ctx.executeTool` `onUpdate` | every tool | extension tools only |
| `modelRegistry.getModelsOfType("chat")` | model-registry.ts:151 | Differs: only models with a key |

## What was checked

- Run with the built program, a mock model and a temporary HOME: skills, prompt templates, session flags, compaction (manual, automatic, off), packages (install, list, filter, remove, `-e`, `-l`), themes, virtual models; `/mcp` exposure and enable/disable (screen and command, global file and project override), `clientName`/`clientRegistration`/`authServerMetadataUrl` against `test/fake-auth.mjs`, extension-registered servers, `mcp.log` rotation.
- Run by the reviewer against upstream: MCP stdio, HTTP, OAuth, stateless protocol, exposure, resources, the tool flags, and the codemode limits and helpers.
- By name in the source only: keybinding ids, RPC command names, event types, models.json fields, flags of cli.md.
- Package changelogs, branch summaries on the screen, `/export` (HTML, JSONL) and `/share` (gist, with a fake `gh`): test/e2e.mjs "a package update shows its changelog, ...". Collapsed summaries now say what upstream says. Package dependencies are installed by the package manager's npm and git commands (src/packages.blood; unit tests only). `/share` to Radius was not run against a server.
- extensions.md run here: handler composition, input, before_agent_start, tool_call, tool_result, session_before_switch, ctx.signal and ctx members, notify, newSession setup, compact, widgets. Run later, with a mock model: Custom Tools rendering, overlays, custom editor wrapping, autocomplete, theme colors, remote execution (read operations, `spawnHook`, `user_bash` operations), output truncation (pi-blood cuts a result past 50KB itself), state from `details`, `project_trust`, ExtensionAPI methods and ExtensionCommandContext options; every `js` sample of the installed EXTENSIONS.md.

## Gaps a row had hidden

| Item | Upstream | State |
|---|---|---|
| `/bug`: description editor, transcript, model-written summary, delivery screen, upload fallback, record in the session | src/modes/interactive/bug-report.ts:48 | Built: "preserves line breaks in pasted descriptions", "the model writes the summary of a report that leaves the transcript out"; test/e2e.mjs "terminal: /bug asks ..." |
| `-e` packages unpack under a directory only the user may reach | src/core/package-manager.ts:301 | Fixed: "should place temporary npm packages under the agent temp extension folder" |

## Ported rows, sampled

60 random rows compared assertion by assertion: 9 asserted less than upstream. 8 now assert it (`provider_stream_event` also gained `provider`, `api` and `model`); `mcp/test/client.test.ts:486` is ported: `discoverError` is only read to tell a timeout apart.
