# Example extensions

Copy one to `~/.pi-blood/extensions/`, then run `/reload`. Read `../../EXTENSIONS.md` for the API.

| File | Does | Install |
|---|---|---|
| `trigger-compact.js` | Compacts past 100k tokens; `/trigger-compact` | copy the file |
| `custom-compaction.js` | Another model writes the compaction summary | copy the file, set `MODEL` |
| `jev-router.js` | `jev/auto`: plans on a strong model, implements on a cheap one | copy the file |
| `plan-mode/index.js` | `/plan`: read-only exploration, then tracked execution | copy the `plan-mode` directory |
| `subagent/index.js` | `subagent` tool: tasks in their own pi-blood processes, single, parallel or chained | copy the `subagent` directory, `subagent/agents/*.md` to `~/.pi-blood/agents/`, `subagent/prompts/*.md` to `~/.pi-blood/prompts/` |

A subagent runs with your full rights. Project agents (`.pi-blood/agents`) are only used with
`agentScope: "project"` or `"both"`, and pi-blood asks before it runs one from a project you did not trust.
