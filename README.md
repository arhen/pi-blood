<img src="docs/logo.svg" alt="" width="96">

# pi-blood

[pi](https://github.com/earendil-works/pi), a coding agent for the terminal, ported to
[Blood](https://blood-lang.org/).

> [!WARNING]
> **pi-blood is alpha (`0.1.6-alpha`) and will change a lot, with no backward compatibility before `1.0`.** It targets
> Blood `0.0.23`.

> [!NOTE]
> All of the code in this port was written by AI, so expect AI slop. The architecture and the decisions were shaped by
> the maintainer and AI together.

## Install

For Macs with Apple Silicon and macOS 15 or newer, and for Linux on x86-64 or arm64 with glibc 2.35 or newer (Ubuntu
22.04, Debian 12). On x86-64 the processor needs AVX2. Nothing to build:

```sh
curl -fsSL https://raw.githubusercontent.com/arhen/pi-blood/main/install.sh | sh
```

It puts one program, `pi-blood`, in `~/.local/bin`.

For Windows 10 or newer on x86-64 with AVX2, in PowerShell. Commands run in the bash of [Git for
Windows](https://git-scm.com/download/win), so install that first. The Windows version is a preview, new and less tested:

```powershell
irm https://raw.githubusercontent.com/arhen/pi-blood/main/install.ps1 | iex
```

It puts `pi-blood.exe` in `%LOCALAPPDATA%\Programs\pi-blood` and says how to add that to your PATH. Then run `pi-blood` and sign in with `/login`. Files are kept in
`~/.pi-blood/`. `pi-blood update --self` installs a newer release.

## Versions

| | Version |
|---|---|
| pi-blood | 0.1.6-alpha |
| pi it is ported from | 1.12.0 |
| Blood | 0.0.23 |

The maintainer keeps pi-blood up to date with upstream pi.

## Focus

- A few connections first: Radius, OpenAI, Anthropic and OpenCode.
- Some earlier [pi extensions](https://github.com/arhen/pi-extensions) are now built in: subagents, goals, modes,
  token speed and the look of the screen.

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

Less is better in every row.

### pi-blood against pi

🟢 pi-blood is better, 🔴 pi is better. A range means that two runs gave different results; the figures before it are from
the main run. Rows with a single result can vary as much, above all the short ones.

| | pi | pi-blood | Difference | Change |
|---|---|---|---|---|
| 🟢 Ready to type, ms | 174 | 13 | 7.2–13.6× faster | −86% to −93% |
| 🟢 Ready, in a terminal that answers no queries, ms | 163 | 112 | 1.5× faster | −31% |
| 🟢 Print a reply, ms | 172 | 10 | 9.4–16.9× faster | −89% to −94% |
| 🟢 Print a reply, project with 50 skills, ms | 185 | 15 | 12.0× faster | −92% |
| 🟢 Print a reply after 2,000 messages, ms | 190 | 25 | 4.7–7.5× faster | −79% to −87% |
| 🟢 Open 2,000 messages, ms | 268 | 58 | 4.7× faster | −79% |
| 🟢 20 `bash` calls, ms | 250 | 60 | 4.2× faster | −76% |
| 🟢 10 reads and 10 edits, ms | 227 | 28 | 7.0–8.0× faster | −86% to −88% |
| 🟢 A command that prints 6.9 MB, ms | 295 | 129 | 2.3× faster | −56% |
| 🟢 Codemode, CPU loop, ms | 1,622 | 303 | 5.4× faster | −81% |
| 🟢 Codemode, 300 tool calls, ms | 316 | 55 | 5.7× faster | −82% |
| 🟢 Draw an answer of 120 kB, ms | 152 | 65 | 2.4× faster | −58% |
| 🟢 Key to screen, ms | 0.49 | 0.36 | 1.4× faster | −27% to −28% |
| 🟢 One HTTPS request, ms | 307 | 208 | 1.4–1.5× faster | −30% to −32% |
| 🟢 CPU time, streaming for 5 s, ms | 510 | 113 | 4.5× less | −78% |
| 🟢 CPU time, idle for 10 s, ms | 62 | 5.8 | 10.8× less | −91% |
| 🟢 Memory when ready, MB | 85 | 8.7 | 9.9× less | −90% |
| 🟢 Memory with 2,000 messages, MB | 120 | 26 | 4.6× less | −78% |
| 🟢 Memory of 10 open sessions, MB | 864 | 92 | 9.4× less | −89% |
| 🔴 Wakeups, idle for 10 s | 23 | 50 | 2.2× more | +115% |
| 🔴 Size of a first request, kB | 5.6 | 7.7 | 1.4× more | +39% |
| 🔴 Connections for 20 `bash` calls | 1 | 21 | 21× more | +2,000% |

### All ports we know of

🏆 marks the best in a row; several in one row are too close to call. Milliseconds unless noted.

| | [pi](https://github.com/earendil-works/pi) | [pi-rust](https://github.com/yannelli/pi-rust) | [rpi](https://github.com/bigfish1913/pi-rust) | [pi_agent_rust](https://github.com/Dicklesworthstone/pi_agent_rust) | [bloodborne](https://github.com/sxnzs/bloodborne) | pi-blood |
|---|---|---|---|---|---|---|
| Version | 1.12.0 | 0.13.26 | 1.5.0 | 0.9.0 | 0.4.0 | 0.1.5-alpha |
| Ready to type | 174 | 20 | 117 | 154 | 🏆 **8** | 13 |
| Ready, in a terminal that answers no queries | 163 | 20 | 2,118 | 453 | 🏆 **8** | 112 |
| Print a reply | 172 | 20 | 100 | 30 | 18 | 🏆 **10** |
| Print a reply, project with 50 skills | 185 | 🏆 **23** | 103 | 31 | 🏆 **23** | 🏆 **15** |
| Print a reply after 2,000 messages | 190 | 39 | 163 | 604 | 🏆 **29** | 🏆 **25** |
| Open 2,000 messages | 268 | 167 | 140 | 201 | 🏆 **21** | 58 |
| 20 `bash` calls | 250 | 80 | 137 | 957 | 213 | 🏆 **60** |
| 10 reads and 10 edits | 227 | 🏆 **31** | 111 | 161 | 236 | 🏆 **28** |
| A command that prints 6.9 MB | 295 | 142 | 213 | 2,582 | 142 | 🏆 **129** |
| Codemode, CPU loop | 1,622 | 354 | – | – | – | 🏆 **303** |
| Codemode, 300 tool calls | 316 | 93 | – | – | – | 🏆 **55** |
| Draw an answer of 120 kB | 152 | 300 | 538 | 1,545 | 🏆 **38** | 65 |
| Key to screen | 0.49 | 0.25 | 🏆 **0.16** | 0.30 | 🏆 **0.16** | 0.36 |
| One HTTPS request | 307 | 🏆 **152** | 222 | 185 | 175 | 208 |
| CPU time, streaming for 5 s | 510 | 1,229 | 182 | 🏆 **104** | 🏆 **93** | 🏆 **113** |
| CPU time, idle for 10 s | 62 | 8 | 21 | 52 | 🏆 **0** | 6 |
| Wakeups, idle for 10 s | 23 | 486 | 450 | 696 | 🏆 **0** | 50 |
| Memory when ready, MB | 85 | 21 | 🏆 **8.3** | 26 | 8.6 | 8.7 |
| Memory with 2,000 messages, MB | 120 | 56 | 🏆 **13** | 79 | 19 | 26 |
| Memory of 10 open sessions, MB | 864 | 212 | 🏆 **85** | 268 | 91 | 92 |

Before you quote these:

- **This is not how much faster your work gets.** The model is a fake one on the same computer, over plain HTTP except in
  the HTTPS row. With a real model, most of the waiting is for the model.
- **Short times vary.** On an otherwise idle Mac the small programs took up to twice as long, and pi did not: pi-blood
  was ready in 21 ms and pi in 152, a reply took 19 and 179, a reply after 2,000 messages 38 and 180.
  That is why the first table gives ranges: quote the range, not its high end. In that run bloodborne was level with
  pi-blood on both replies, and pi-rust on the one after 2,000 messages.
- **pi-blood is not the fastest at everything.** bloodborne starts, opens long sessions and draws faster, and does nothing
  while idle. pi-rust, bloodborne and pi_agent_rust are faster over HTTPS. pi, pi-rust and rpi keep their connection for
  the next request, which pi-blood does not do yet.
- **The programs differ in what they can do.** `–` means no codemode. Each ran with its default settings; codemode was
  switched on for pi and pi-rust, and `--yolo` for pi_agent_rust, which asks before it runs a tool.
- pi is the npm package on Node.js 22; on Node.js 26 it was about as fast. Its standalone program needs 741 ms for the
  CPU loop and 65 MB when ready. bloodborne has no release for macOS, so we built its release tag.
- We make pi-blood and measured this ourselves, on one Mac: Apple M4, 16 GB, macOS 27.0.1, December 27, 2026. Medians of 11
  runs, 4 to 6 for streaming, drawing, idling, 10 sessions and the terminal that answers nothing.

Run it yourself. The first command downloads the releases above and checks their hashes; it needs `gh`, Node.js and
Blood 0.0.19, which builds bloodborne.

```sh
bench/fetch.sh
python3 -I bench/compare.py -n 11 --https https://example.com
```

## Build from source

Needs Blood and a C compiler. GitHub Actions builds and tests it on macOS, Linux and Windows.

```sh
blood build pi.main -o ./pi-blood
./pi-blood
```

## Collaborate

1. Open an issue for a bug or an idea, or run `/bug` in pi-blood, which prepares an email to hi@arhen.dev. For a bug, say what you did, what happened and which version you use.
2. For a change, fork the repository and make a branch.
3. Add or update a test. If it ports an upstream case, update its row in `parity/`.
4. Run `blood check`, `blood test` and `node test/e2e.mjs`.
5. Open a pull request.

## License

[MIT](LICENSE). Third-party notices are in [NOTICE](NOTICE).
