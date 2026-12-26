<img src="docs/logo.svg" alt="" width="96">

# pi-blood

[pi](https://github.com/earendil-works/pi), a coding agent for the terminal, ported to
[Blood](https://blood-lang.org/).

> [!WARNING]
> **pi-blood is alpha (`0.1.1-alpha`) and will change a lot, with no backward compatibility before `1.0`.** It targets
> Blood `0.0.19`.

> [!NOTE]
> All of the code in this port was written by AI, so expect AI slop. The architecture and the decisions were shaped by
> the maintainer and AI together.

## Install

For Macs with Apple Silicon and macOS 15 or newer. Nothing to build:

```sh
curl -fsSL https://raw.githubusercontent.com/arhen/pi-blood/main/install.sh | sh
```

It puts one program, `pi-blood`, in `~/.local/bin`. Then run `pi-blood` and sign in with `/login`. Files are kept in
`~/.pi-blood/`.

## Versions

| | Version |
|---|---|
| pi-blood | 0.1.1-alpha |
| pi it is ported from | 1.11.0 |
| Blood | 0.0.19 |

The maintainer keeps pi-blood up to date with upstream pi.

## Focus

- A few connections first: Radius, OpenAI, Anthropic and OpenCode.
- Some earlier [pi extensions](https://github.com/arhen/pi-extensions) are now built in: subagents, goals, modes,
  token speed and the Senja look.

## What we do differently

These are our choices for now, until we find a better way.

| Part | pi | pi-blood | Why |
|---|---|---|---|
| Program | Node.js and npm packages | One native program, about 15 MB | Starts faster, uses less memory |
| Codemode | QuickJS as WebAssembly | QuickJS compiled in | Scripts run faster |
| Extensions | TypeScript in Node.js | Plain JavaScript in the same QuickJS | No Node.js or build step. pi's own extensions need changes, and npm packages do not work |
| Tool calls | Codemode is optional | Codemode is on, and the model is asked to prefer it | Many calls in one turn. The model can still call `bash` directly |
| Subagents | An extension | Built in, reached only from codemode | Their tool descriptions stay out of the prompt |
| Goals | An extension | Built in, tools sent only while a goal exists | Shorter requests |

## Porting result

Upstream's test cases, ported to Blood:

| | Cases |
|---|---|
| Ported | 6,529 |
| Does not apply (JavaScript or Windows only, features left out, ...) | 839 |
| Not ported | 106 |
| Total | 7,474 |

The lists are in `parity/*.tsv`, with a reason for each case that is not ported. The built-in extensions have their
own lists in `parity/own/`.

Only Radius and Claude have been used with real accounts so far. The tests use fake servers.

## Benchmark

pi 1.11.0 against pi-blood on an Apple M4 with 16 GB, macOS 27. Medians of 11 runs with a fake model
and a test terminal that answers color queries at once.

| | pi | pi-blood | Time | Memory |
|---|---|---|---|---|
| Ready to type | 206 ms, 122 MB | 18 ms, 22 MB | 11.6x less | 5.5x less |
| Print a reply | 218 ms, 116 MB | 16 ms, 21 MB | 14.0x less | 5.6x less |
| Resume 2,000 messages | 233 ms, 124 MB | 48 ms, 40 MB | 4.8x less | 3.1x less |
| CPU loop in codemode | 1,700 ms, 151 MB | 310 ms, 23 MB | 5.5x less | 6.6x less |
| 20 `bash` calls | 301 ms, 135 MB | 88 ms, 22 MB | 3.4x less | 6.1x less |

Run it yourself: `python3 -I bench/compare.py 11`. It needs pi installed; `UPSTREAM` sets its path.

## Build from source

Needs Blood and a C compiler. Built and tested on macOS only.

```sh
blood build pi.main -o ./pi-blood
./pi-blood
```

## Collaborate

1. Open an issue for a bug or an idea. For a bug, say what you did, what happened and which version you use.
2. For a change, fork the repository and make a branch.
3. Add or update a test. If it ports an upstream case, update its row in `parity/`.
4. Run `blood check`, `blood test` and `node test/e2e.mjs`.
5. Open a pull request.

## License

[MIT](LICENSE). Third-party notices are in [NOTICE](NOTICE).
