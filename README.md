<img src="docs/logo.svg" alt="" width="96">

# pi-blood

[pi](https://github.com/earendil-works/pi), a coding agent for the terminal, ported to
[Blood](https://blood-lang.org/).

> [!WARNING]
> **pi-blood is alpha (`0.1.12-alpha`) and will change a lot, with no backward compatibility before `1.0`.** It targets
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
`~/.pi-blood/`. `pi-blood update --self` installs a newer release. pi-blood says at its start when there
is one; `PI_SKIP_VERSION_CHECK=1` turns that check off.

## Versions

| | Version |
|---|---|
| pi-blood | 0.1.12-alpha |
| pi it is ported from | 1.12.0 |
| Blood | 0.0.23 |

The maintainer keeps pi-blood up to date with upstream pi.

## Focus

- A few connections first: Radius, OpenAI, Anthropic and OpenCode.
- Some earlier [pi extensions](https://github.com/arhen/pi-extensions) are now built in: subagents, goals, modes,
  questions to the user, token speed and the look of the screen.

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

🟢 pi-blood is better, 🔴 pi is better. The figures are from the newest run. A range covers our full runs, the earlier
ones with 0.1.5-alpha. Rows with a single result can vary as much, above all the short ones.

| | pi | pi-blood | Difference | Change |
|---|---|---|---|---|
| 🟢 Ready to type, ms | 170 | 13 | 7.2–13.6× faster | −86% to −93% |
| 🟢 Ready, in a terminal that answers no queries, ms | 154 | 112 | 1.4–1.5× faster | −27% to −31% |
| 🟢 Print a reply, ms | 172 | 13 | 9.4–16.9× faster | −89% to −94% |
| 🟢 Print a reply, project with 50 skills, ms | 180 | 18 | 10.0–12.0× faster | −90% to −92% |
| 🟢 Print a reply after 2,000 messages, ms | 187 | 27 | 4.7–7.5× faster | −79% to −87% |
| 🟢 Open 2,000 messages, ms | 253 | 57 | 4.4–4.7× faster | −78% to −79% |
| 🟢 20 `bash` calls, ms | 260 | 64 | 4.1–4.2× faster | −75% to −76% |
| 🟢 10 reads and 10 edits, ms | 237 | 28 | 7.0–8.5× faster | −86% to −88% |
| 🟢 A command that prints 6.9 MB, ms | 293 | 132 | 2.2–2.3× faster | −55% to −56% |
| 🟢 Codemode, CPU loop, ms | 1,613 | 305 | 5.3–5.4× faster | −81% |
| 🟢 Codemode, 300 tool calls, ms | 325 | 55 | 5.7–6.0× faster | −82% to −83% |
| 🟢 Draw an answer of 120 kB, ms | 159 | 64 | 2.4–2.5× faster | −58% to −60% |
| 🟢 Key to screen, ms | 0.61 | 0.45 | 1.3–1.4× faster | −25% to −28% |
| 🟢 One HTTPS request, ms | 333 | 211 | 1.4–1.6× faster | −30% to −37% |
| 🟢 CPU time, streaming for 5 s, ms | 565 | 100 | 4.5–5.7× less | −78% to −82% |
| 🟢 CPU time, idle for 10 s, ms | 60 | 5.0 | 10.8–11.9× less | −91% to −92% |
| 🟢 Memory when ready, MB | 85 | 8.6 | 9.9× less | −90% |
| 🟢 Memory with 2,000 messages, MB | 122 | 26 | 4.6–4.7× less | −78% to −79% |
| 🟢 Memory of 10 open sessions, MB | 763 | 84 | 9.1–9.4× less | −89% |
| 🔴 Wakeups, idle for 10 s | 23 | 43 | 1.9–2.2× more | +87% to +115% |
| 🔴 Size of a first request, kB | 5.6 | 7.7 | 1.4× more | +39% |
| 🔴 Connections for 20 `bash` calls | 1 | 21 | 21× more | +2,000% |

### Against other ports

🏆 marks the best in a row; several in one row are too close to call. Milliseconds unless noted.

| | [pi](https://github.com/earendil-works/pi) | [pi-rust](https://github.com/yannelli/pi-rust) | [rpi](https://github.com/bigfish1913/pi-rust) | [pi_agent_rust](https://github.com/Dicklesworthstone/pi_agent_rust) | [bloodborne](https://github.com/sxnzs/bloodborne) | [PiG](https://github.com/Pi-in-Go/PiG) | pi-blood |
|---|---|---|---|---|---|---|---|
| Version | 1.12.0 | 0.13.26 | 1.5.0 | 0.9.0 | 0.4.0 | 0.9.6 | 0.1.6-alpha |
| Ready to type | 170 | 20 | 115 | 152 | 🏆 **9** | 19 | 13 |
| Ready, in a terminal that answers no queries | 154 | 21 | 2,117 | 456 | 🏆 **10** | 18 | 112 |
| Print a reply | 172 | 25 | 97 | 30 | 17 | 21 | 🏆 **13** |
| Print a reply, project with 50 skills | 180 | 26 | 105 | 40 | 🏆 **23** | 27 | 🏆 **18** |
| Print a reply after 2,000 messages | 187 | 39 | 164 | 630 | 🏆 **29** | 🏆 **30** | 🏆 **27** |
| Open 2,000 messages | 253 | 163 | 138 | 198 | 🏆 **24** | 54 | 57 |
| 20 `bash` calls | 260 | 81 | 133 | 948 | 238 | 86 | 🏆 **64** |
| 10 reads and 10 edits | 237 | 🏆 **33** | 109 | 154 | 235 | 🏆 **30** | 🏆 **28** |
| A command that prints 6.9 MB | 293 | 140 | 215 | 2,597 | 142 | 142 | 🏆 **132** |
| Codemode, CPU loop | 1,613 | 350 | – | – | – | 1,947 | 🏆 **305** |
| Codemode, 300 tool calls | 325 | 94 | – | – | – | 76 | 🏆 **55** |
| Draw an answer of 120 kB | 159 | 301 | 559 | 1,882 | 🏆 **42** | 83 | 64 |
| Key to screen | 0.61 | 0.32 | 🏆 **0.19** | 0.35 | 🏆 **0.19** | 0.20 | 0.45 |
| One HTTPS request | 333 | 🏆 **141** | 219 | 169 | 163 | 🏆 **137** | 211 |
| CPU time, streaming for 5 s | 565 | 1,171 | 187 | 🏆 **93** | 🏆 **85** | 122 | 🏆 **100** |
| CPU time, idle for 10 s | 60 | 9 | 18 | 56 | 🏆 **0** | 🏆 **0** | 5 |
| Wakeups, idle for 10 s | 23 | 503 | 453 | 728 | 🏆 **0** | 🏆 **0** | 43 |
| Memory when ready, MB | 85 | 21 | 🏆 **8.3** | 27 | 8.6 | 17 | 8.6 |
| Memory with 2,000 messages, MB | 122 | 56 | 🏆 **13** | 79 | 19 | 40 | 26 |
| Memory of 10 open sessions, MB | 763 | 192 | 🏆 **84** | 234 | 🏆 **94** | 162 | 🏆 **84** |

Before you quote these:

- **This is not how much faster your work gets.** The model is a fake one on the same computer, over plain HTTP except in
  the HTTPS row. With a real model, most of the waiting is for the model.
- **Short times vary.** In an earlier run, on an otherwise idle Mac, the small programs took up to twice as long, and pi
  did not: pi-blood 0.1.5-alpha was ready in 21 ms and pi in 152, a reply took 19 and 179, a reply after 2,000 messages
  38 and 180.
  That is why the first table gives ranges: quote the range, not its high end. In that run bloodborne was level with
  pi-blood on both replies, and pi-rust on the one after 2,000 messages. In another run of 0.1.6-alpha, PiG was level
  with pi-blood on the command that prints 6.9 MB.
- **pi-blood is not the fastest at everything.** bloodborne starts, opens long sessions and draws faster, and does nothing
  while idle. PiG does nothing while idle either, and shows keys sooner. pi-rust, bloodborne, pi_agent_rust and PiG are
  faster over HTTPS. pi, pi-rust, rpi and PiG keep their connection for the next request, which pi-blood does not do yet.
- **The programs differ in what they can do.** `–` means no codemode. Each ran with its default settings; codemode was
  switched on for pi, pi-rust and PiG, and `--yolo` for pi_agent_rust, which asks before it runs a tool.
  PiG also runs pi's TypeScript extensions, with Node.js; pi-blood does not.
- pi is the npm package on Node.js 22. On December 27 it was about as fast on Node.js 26, and its standalone program
  needed 741 ms for the CPU loop and 65 MB when ready. bloodborne has no release for macOS, so we built its release tag.
- We make pi-blood and measured this ourselves, on one Mac: Apple M4, 16 GB, macOS 27.0.1, December 28, 2026. Medians of 11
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
