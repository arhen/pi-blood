<img src="docs/logo.svg" alt="" width="96">

# pi-blood

[pi](https://github.com/earendil-works/pi), a coding agent for the terminal, ported to
[Blood](https://blood-lang.org/).

> [!WARNING]
> **pi-blood is alpha (`0.1.14-alpha`) and will change a lot, with no backward compatibility before `1.0`.** It targets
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
| pi-blood | 0.1.14-alpha |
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

🟢 pi-blood is better, 🔴 pi is better. The figures are from the newest run. A range covers our two full runs of
0.1.12-alpha, which were close to each other; see below how much the short times can vary.

| | pi | pi-blood | Difference | Change |
|---|---|---|---|---|
| 🟢 Ready to type, ms | 173 | 12 | 14.7–15.0× faster | −93% |
| 🟢 Ready, in a terminal that answers no queries, ms | 179 | 111 | 1.5–1.6× faster | −35% to −38% |
| 🟢 Print a reply, ms | 182 | 9.5 | 19.1× faster | −95% |
| 🟢 Print a reply, project with 50 skills, ms | 199 | 16 | 12.5–12.6× faster | −92% |
| 🟢 Print a reply after 2,000 messages, ms | 205 | 26 | 8.0–8.1× faster | −88% |
| 🟢 Open 2,000 messages, ms | 272 | 59 | 4.6× faster | −78% |
| 🟢 20 `bash` calls, ms | 265 | 58 | 4.1–4.6× faster | −76% to −78% |
| 🟢 20 `bash` calls with an extension that listens, ms | 286 | 107 | 2.6–2.7× faster | −62% |
| 🟢 10 reads and 10 edits, ms | 249 | 28 | 8.7–8.9× faster | −88% to −89% |
| 🟢 A command that prints 6.9 MB, ms | 317 | 135 | 2.3–2.4× faster | −56% to −57% |
| 🟢 Codemode, CPU loop, ms | 1,698 | 326 | 5.2× faster | −81% |
| 🟢 Codemode, 300 tool calls, ms | 348 | 53 | 6.5–6.7× faster | −85% |
| 🟢 Draw an answer of 120 kB, ms | 167 | 49 | 2.8–3.4× faster | −64% to −71% |
| 🟢 Key to screen, ms | 0.48 | 0.34 | 1.4–1.5× faster | −29% to −32% |
| 🟢 One HTTPS request, ms | 323 | 202 | 1.6× faster | −37% to −38% |
| 🟢 CPU time, streaming for 5 s, ms | 516 | 83 | 6.2–6.3× less | −84% |
| 🟢 CPU time, idle for 10 s, ms | 54 | 3.8 | 14.2–16.3× less | −93% to −94% |
| 🟢 Memory when ready, MB | 85 | 8.6 | 9.8–9.9× less | −90% |
| 🟢 Memory with 2,000 messages, MB | 120 | 26 | 4.6× less | −78% |
| 🟢 Memory of 10 open sessions, MB | 867 | 93 | 9.2–9.4× less | −89% |
| 🔴 Wakeups, idle for 10 s | 23 | 43 | 1.9× more | +87% |
| 🔴 Size of a first request, kB | 5.6 | 7.7 | 1.4× more | +39% |
| 🔴 Connections for 20 `bash` calls | 1 | 21 | 21× more | +2,000% |

### Against other ports

🏆 marks the best in a row; several in one row are too close to call. Milliseconds unless noted.

| | [pi](https://github.com/earendil-works/pi) | [pi-rust](https://github.com/yannelli/pi-rust) | [rpi](https://github.com/bigfish1913/pi-rust) | [pi_agent_rust](https://github.com/Dicklesworthstone/pi_agent_rust) | [bloodborne](https://github.com/sxnzs/bloodborne) | [PiG](https://github.com/Pi-in-Go/PiG) | pi-blood |
|---|---|---|---|---|---|---|---|
| Version | 1.12.0 | 1.4.7 | 1.5.0 | 0.9.0 | 0.5.2 | 0.9.6 | 0.1.12-alpha |
| Ready to type | 173 | 24 | 120 | 152 | 🏆 **7** | 16 | 12 |
| Ready, in a terminal that answers no queries | 179 | 28 | 2,123 | 452 | 🏆 **7** | 16 | 111 |
| Print a reply | 182 | 21 | 104 | 28 | 15 | 18 | 🏆 **9.5** |
| Print a reply, project with 50 skills | 199 | 24 | 104 | 33 | 21 | 27 | 🏆 **16** |
| Print a reply after 2,000 messages | 205 | 37 | 169 | 642 | 🏆 **20** | 31 | 26 |
| Open 2,000 messages | 272 | 176 | 146 | 208 | 🏆 **13** | 59 | 59 |
| 20 `bash` calls | 265 | 84 | 139 | 1,039 | 167 | 79 | 🏆 **58** |
| 20 `bash` calls with an extension that listens | 286 | 170 | – | 2,474 | – | 265 | 🏆 **107** |
| 10 reads and 10 edits | 249 | 33 | 114 | 173 | 246 | 🏆 **31** | 🏆 **28** |
| A command that prints 6.9 MB | 317 | 🏆 **141** | 216 | 2,882 | 🏆 **135** | 🏆 **142** | 🏆 **135** |
| Codemode, CPU loop | 1,698 | 355 | – | – | – | 2,117 | 🏆 **326** |
| Codemode, 300 tool calls | 348 | 98 | – | – | – | 68 | 🏆 **53** |
| Draw an answer of 120 kB | 167 | 308 | 566 | 2,545 | 🏆 **33** | 80 | 49 |
| Key to screen | 0.48 | 0.29 | 0.18 | 0.30 | 🏆 **0.13** | 0.18 | 0.34 |
| One HTTPS request | 323 | 🏆 **126** | 203 | 163 | 🏆 **125** | 🏆 **126** | 202 |
| CPU time, streaming for 5 s | 516 | 1,155 | 150 | 98 | 🏆 **73** | 139 | 83 |
| CPU time, idle for 10 s | 54 | 6 | 15 | 47 | 🏆 **0** | 🏆 **0** | 4 |
| Wakeups, idle for 10 s | 23 | 490 | 450 | 693 | 🏆 **0** | 🏆 **0** | 43 |
| Memory when ready, MB | 85 | 21 | 8.4 | 27 | 🏆 **7.9** | 16 | 8.6 |
| Memory with 2,000 messages, MB | 120 | 56 | 🏆 **13** | 79 | 17 | 40 | 26 |
| Memory of 10 open sessions, MB | 867 | 211 | 85 | 268 | 🏆 **82** | 161 | 93 |

Before you quote these:

- **This is not how much faster your work gets.** The model is a fake one on the same computer, over plain HTTP except in
  the HTTPS row. With a real model, most of the waiting is for the model.
- **Short times vary.** In an earlier run, on an otherwise idle Mac, the small programs took up to twice as long, and pi
  did not: pi-blood 0.1.5-alpha was ready in 21 ms and pi in 152, a reply took 19 and 179, a reply after 2,000 messages
  38 and 180. That is 7.2, 9.4 and 4.7 times faster, not the 15, 19 and 8 of the table.
- **pi-blood is not the fastest at everything.** bloodborne starts, opens and continues long sessions, draws and shows
  keys faster, needs less CPU time while it streams and less memory, and does nothing while idle. PiG does nothing while
  idle either, and shows keys sooner. pi-rust, bloodborne, pi_agent_rust and PiG are faster over HTTPS. pi, pi-rust, rpi
  and PiG keep their connection for the next request, which pi-blood does not do yet.
- **The programs differ in what they can do.** `–` means that a program has no codemode, or did not run the extension.
  Each ran with its default settings; codemode was switched on for pi, pi-rust and PiG, and `--yolo` for pi_agent_rust,
  which asks before it runs a tool. The extension is one of plain JavaScript that listens to seven events and changes each
  result. PiG also runs pi's TypeScript extensions, with Node.js; pi-blood does not.
- **Each program finds only the system's tools, Node.js and `fd`.** Other agents on a computer can cost time: bloodborne
  asks Google's `agy`, where that is installed, for its models at each start, which took it 0.3 s here.
- pi is the npm package on Node.js 22. In the first run it was up to 15% faster on Node.js 26, where it also did almost
  nothing while idle (0.2 ms, 3 wakeups). Its standalone program needed 809 ms for the CPU loop and 64 MB when ready.
- We make pi-blood and measured this ourselves, on one Mac: Apple M4, 16 GB, macOS 27.0.1, December 31, 2026. Medians of 11
  runs, 4 to 6 for streaming, drawing, idling, 10 sessions and the terminal that answers nothing.

Run it yourself. The first command downloads the releases above and checks their hashes; it needs `gh` and Node.js.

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
