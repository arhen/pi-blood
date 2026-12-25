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
| `PI_CODEMODE_MAX_WORKERS` | src/extensions/codemode/execute.ts:69 | Missing: pi-blood does not limit codemode workers |
| `PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR` | docs/environment-variables.md | Differs: `PI_BLOOD_DIR`, `PI_BLOOD_SESSION_DIR` |
