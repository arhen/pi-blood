# pi-blood

[pi](https://github.com/earendil-works/pi) 1.11.0, a coding agent for the terminal, rewritten in
[Blood](https://blood-lang.org/). Work in progress.

## Focus

1. A few connections first: Radius, OpenAI, Anthropic and OpenCode. The other providers of pi work with an API key.
   Account sign-in for xAI, Kimi, Meta, GitHub Copilot and Google AI Ultra is left out.
2. Extensions from [pi-extensions](https://github.com/arhen/pi-extensions) that are now built in:

| Built in | Was |
|---|---|
| Subagents | `pi-core-subagent` |
| Goals (`/goal`) | `pi-core-goal` |
| Speed in the footer (`/tps-stats`) | `pi-core-tps-stats` |
| Modes (`/mode`) | `pi-add-mode` |
| 9router provider | `pi-add-9router` |
| Senja, the terminal look | `pi-senja` |

MCP and codemode are built in too. Extensions of your own are plain JavaScript files in `~/.pi-blood/extensions/`;
`/reload` picks them up. pi's TypeScript extensions do not run as they are.

## Build

Needs Blood 0.0.19 and a C compiler. Built and tested on macOS only.

```sh
blood build pi.main -o ./pi
./pi
```

In pi-blood, `/login` signs in. Its files are in `~/.pi-blood/`; it does not touch `~/.pi`.

## Test

```sh
blood test
node test/e2e.mjs
```

The tests use fake servers, no real accounts. `parity/` lists each upstream test case and whether it is ported.

## Known limits

- Radius and Claude have been used with real accounts. OpenAI and OpenCode have only been tested with fake servers.
- Blood's TLS has not been audited. Use a key you can revoke.
- pi's `durable`, `chord`, `evals` and telemetry are left out.

## License

MIT, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
