// Runs the built ./pi against a scripted model server. Usage: node test/e2e.mjs [name-filter]
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, openSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync, statSync, rmSync, realpathSync } from "node:fs";
import { devNull, loadavg, tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { serve } from "./meet-server.mjs";

const { basename, delimiter } = path;
// With "/" on Windows too: many of these paths go through a shell.
const join = (...parts) => path.join(...parts).replaceAll("\\", "/"), resolve = (...parts) => path.resolve(...parts).replaceAll("\\", "/");

// Time limits tell an end from a hang; a busy machine gets more, but stays below the 30 s that the commands sleep.
const SLOW = Math.min(5, Math.max(1, loadavg()[0] / 6));

// Anthropic takes text content as a string or as blocks.
const said = (message) => typeof message.content === "string" ? message.content : message.content.at(-1).text;
const root = resolve(import.meta.dirname, "..");
const windows = process.platform === "win32";
const pi = join(root, windows ? "pi-blood.exe" : "pi-blood");
// Without these a Windows program finds neither the network nor its folders.
const system = Object.fromEntries(windows ? ["SystemRoot", "TEMP", "TMP", "ProgramFiles", "LOCALAPPDATA", "PATHEXT", "ComSpec"].map((k) => [k, process.env[k]]) : []);
const mcpServer = join(root, "test/mcp-server.mjs");
// An installed `claude` must never run here: it would use the user's account.
process.env.PATH = process.env.PATH.split(delimiter).filter((dir) => !existsSync(join(dir, "claude"))).join(delimiter);

// The colors do not depend on the terminal the tests are started from.
process.env.COLORTERM = "truecolor";
// Only the test of it asks for a newer release.
process.env.PI_SKIP_VERSION_CHECK = "1";

// `done`'s value, or a text that names what did not come.
const within = (done, what) => new Promise((ok) => {
	const late = setTimeout(() => ok("no " + what + " in time"), 30000 * SLOW);
	done.then((value) => (clearTimeout(late), ok(value)));
});

// The model: replies come from `script`, one per request; requests are kept in `seen`.
let script = [];
let seen = [];
const sse = (events, named) => events.map((e) => (named ? `event: ${e.type}\n` : "") + `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
const shapes = {
	anthropic(r) {
		const out = [{ type: "message_start", message: { usage: { input_tokens: r.input ?? 10, output_tokens: 1 } } }];
		let i = 0;
		if (r.think) out.push({ type: "content_block_start", index: i, content_block: { type: "thinking", thinking: "" } }, { type: "content_block_delta", index: i, delta: { type: "thinking_delta", thinking: r.think } }, { type: "content_block_delta", index: i, delta: { type: "signature_delta", signature: "s" } }, { type: "content_block_stop", index: i++ });
		if (r.text) out.push({ type: "content_block_start", index: i, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: i, delta: { type: "text_delta", text: r.text } }, { type: "content_block_stop", index: i++ });
		for (const [name, args] of r.calls ?? []) out.push({ type: "content_block_start", index: i, content_block: { type: "tool_use", id: "t" + i, name, input: {} } }, { type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: JSON.stringify(args) } }, { type: "content_block_stop", index: i++ });
		out.push({ type: "message_delta", delta: { stop_reason: r.calls ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }, { type: "message_stop" });
		return sse(out, true);
	},
	completions(r) {
		const out = [];
		if (r.think) out.push({ choices: [{ delta: { reasoning_content: r.think } }] });
		if (r.text) out.push({ choices: [{ delta: { content: r.text } }] });
		(r.calls ?? []).forEach(([name, args], index) => out.push({ choices: [{ delta: { tool_calls: [{ index, id: "c" + index, function: { name, arguments: "" } }] } }] }, { choices: [{ delta: { tool_calls: [{ index, function: { arguments: JSON.stringify(args) } }] } }] }));
		out.push({ choices: [{ delta: {}, finish_reason: r.calls ? "tool_calls" : "stop" }] }, { choices: [], usage: { prompt_tokens: 20, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 8 } } }, "[DONE]");
		return sse(out);
	},
	responses(r) {
		const out = [{ type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: "rs1" } }, { type: "response.reasoning_summary_text.delta", output_index: 0, delta: "hmm" }, { type: "response.output_item.done", output_index: 0, item: { type: "reasoning", id: "rs1", summary: [], encrypted_content: "ENC" } }];
		if (r.text) out.push({ type: "response.output_item.added", output_index: 1, item: { type: "message" } }, { type: "response.output_text.delta", output_index: 1, delta: r.text }, { type: "response.output_item.done", output_index: 1, item: { type: "message" } });
		(r.calls ?? []).forEach(([name, args], k) => out.push({ type: "response.output_item.added", output_index: 2 + k, item: { type: "function_call", id: "fc" + k, call_id: "call" + k, name } }, { type: "response.function_call_arguments.delta", output_index: 2 + k, delta: JSON.stringify(args) }, { type: "response.output_item.done", output_index: 2 + k, item: { type: "function_call" } }));
		out.push({ type: "response.completed", response: { usage: { input_tokens: 20, output_tokens: 5, input_tokens_details: { cached_tokens: 8 } } } });
		return sse(out, true);
	},
	gateway(r) {
		const out = [{ type: "start" }];
		let i = 0;
		if (r.text) out.push({ type: "text_start", contentIndex: i }, { type: "text_delta", contentIndex: i, delta: r.text }, { type: "text_end", contentIndex: i++, content: r.text });
		for (const [name, args] of r.calls ?? []) {
			const toolCall = { type: "toolCall", id: "r" + i, name, arguments: args };
			out.push({ type: "toolcall_start", contentIndex: i, id: toolCall.id, toolName: name }, { type: "toolcall_delta", contentIndex: i, delta: JSON.stringify(args) }, { type: "toolcall_end", contentIndex: i++, toolCall });
		}
		out.push({ type: "done", reason: r.calls ? "toolUse" : "stop", usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, providerThinkingLevel: "high" });
		return sse(out);
	},
	google(r) {
		const parts = [];
		if (r.text) parts.push({ text: r.text });
		for (const [name, args] of r.calls ?? []) parts.push({ functionCall: { name, args }, thoughtSignature: "SIGN" });
		return sse([{ candidates: [{ content: { parts } }] }, { candidates: [{ finishReason: "STOP" }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 5 } }]);
	},
};
const model = createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d)).on("end", async () => {
		// A session asks for newer model lists beside its first request.
		if (req.method === "GET") return res.writeHead(404).end();
		const sent = JSON.parse(body);
		// Effort markers of models with mid-conversation effort are not part of the conversation.
		const all = sent.messages;
		if (req.url.includes("/messages") && all) sent.messages = all.filter((m) => m.role !== "system");
		const names = req.rawHeaders.filter((_, i) => i % 2 === 0).map((n) => n.toLowerCase());
		if (new Set(names).size !== names.length) return res.writeHead(400).end("a header was sent twice: " + names);
		seen.push({ url: req.url, headers: req.headers, body: sent, all });
		const r = (typeof script === "function" ? script(sent) : script.shift()) ?? { text: "(script ran out)" };
		if (r.status) return res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: r.error } }));
		const shape = req.url.startsWith("/radius/") ? "gateway" : req.url.includes("/messages") ? "anthropic" : req.url.includes("/responses") ? "responses" : req.url.includes("GenerateContent") ? "google" : "completions";
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (r.stream) return void r.stream(res);
		if (r.hang) return void res.write(shapes[shape]({ text: "partial" }).split("event: content_block_stop")[0]);
		res.end(shapes[shape](r));
	});
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${model.address().port}`;

// A second provider, answering from the same script as the model server.
async function gateway() {
	const asked = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d)).on("end", () => {
			if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "cc/claude-opus-5-6" }, { id: "cc/small" }] }));
			const sent = JSON.parse(body);
			const child = JSON.stringify(sent.messages).includes("You are running as a subagent");
			const commands = child && !windows ? execFileSync("ps", ["-axww", "-o", "command"], { encoding: "utf8" }).split("\n").filter((l) => l.includes("--no-extensions") && l.includes("cc/small")) : [];
			asked.push({ child, body: sent, auth: req.headers.authorization, commands });
			res.writeHead(200, { "content-type": "text/event-stream" }).end(shapes.completions((typeof script === "function" ? script(sent, child) : script.shift()) ?? { text: "(script ran out)" }));
		});
	});
	await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
	return { url: `http://127.0.0.1:${server.address().port}`, asked, close: () => { server.close(); server.closeAllConnections(); } };
}

const homes = [];
function setup(files = {}) {
	const home = mkdtempSync(join(tmpdir(), "pi-e2e-"));
	homes.push(home);
	const cwd = join(home, "work");
	mkdirSync(cwd);
	for (const [path, text] of Object.entries(files)) {
		const full = join(home, path);
		mkdirSync(join(full, ".."), { recursive: true });
		writeFileSync(full, typeof text === "string" ? text : JSON.stringify(text));
	}
	return { home, cwd, dir: join(home, ".pi-blood") };
}
// Windows has no such modes: a file takes the access rights of its folder there.
const modeIs = (path, mode) => { if (!windows) assert.equal(statSync(path).mode & 0o777, mode); };
// No pi may outlive the tests, however they end.
const running = new Set();
process.on("exit", () => { for (const child of running) child.kill("SIGKILL"); });
function start(at, args, env = {}) {
	const child = spawn(pi, args, { cwd: at.cwd, env: { ...system, PATH: process.env.PATH, HOME: at.home, ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: base, BROWSER: "/usr/bin/true", PI_CATALOG_URL: base, ...env }, stdio: ["pipe", "pipe", "pipe"] });
	running.add(child);
	child.on("close", () => running.delete(child));
	// A program that is done before it reads its input closes the pipe first.
	child.stdin.on("error", () => {});
	return child;
}
async function run(at, args, { input = "", env, limit = 30000, open } = {}) {
	const child = start(at, args, env);
	let out = "", err = "";
	child.stdout.on("data", (d) => (out += d));
	child.stderr.on("data", (d) => {
		err += d;
		const page = open && /^(http\S+)\r?\n/m.exec(err);
		if (page) { open = false; fetch(page[1]).then((r) => r.text(), () => {}); }
	});
	child.stdin.end(input);
	const timer = setTimeout(() => child.kill("SIGKILL"), limit);
	const code = await new Promise((ok) => child.on("close", ok));
	clearTimeout(timer);
	return { out, err, code };
}
const plays = (...replies) => { script = replies; seen = []; };
const lastResult = (k = 1) => seen[k].body.messages.at(-1).content.map((b) => b.content);
const M = ["--model", "anthropic/claude-opus-5-5"];

// A fake `claude`: `rpc` talks to the real `pi claude-mcp`, any number of requests at once.
const CLAUDE = `#!${process.execPath}
const fs = require("fs"), { spawn } = require("child_process");
const argv = process.argv.slice(2), after = (flag) => argv[argv.indexOf(flag) + 1];
const emit = (o) => console.log(JSON.stringify({ session_id: "s1", ...o }));
const say = (event) => emit({ type: "stream_event", event });
const message = (block, delta, stop) => {
	say({ type: "message_start", message: { id: "m", usage: { input_tokens: 4, output_tokens: 1 } } });
	say({ type: "content_block_start", index: 0, content_block: block });
	say({ type: "content_block_delta", index: 0, delta });
	say({ type: "content_block_stop", index: 0 });
	say({ type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 2 } });
	say({ type: "message_stop" });
};
const done = (text) => { message({ type: "text", text: "" }, { type: "text_delta", text }, "end_turn"); emit({ type: "result", subtype: "success", is_error: false, result: text }); };
const input = fs.readFileSync(0, "utf8");
const mcpServer = () => {
	const server = JSON.parse(after("--mcp-config")).mcpServers.pi;
	const mcp = spawn(server.command, server.args, { stdio: ["pipe", "pipe", "inherit"] });
	const waiting = new Map();
	let held = "";
	mcp.stdout.on("data", (d) => {
		for (held += d; held.includes("\\n"); held = held.slice(held.indexOf("\\n") + 1)) {
			const { id, result } = JSON.parse(held.slice(0, held.indexOf("\\n")));
			waiting.get(id)(result);
		}
	});
	const rpc = (id, method, params) => new Promise((ok) => { waiting.set(id, ok); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); });
	return { mcp, rpc };
};
`;


// Calls that must run at the same time: each waits until all others of its group have started.
const MEETINGS = {
	"two commands": ["bash", "bash"],
	"two calls of one stdio server": ["s1", "s1"],
	"two stdio servers": ["s1", "s2"],
	"two calls of one HTTP server": ["w1", "w1"],
	"two HTTP servers": ["w1", "w2"],
	"a command and stdio": ["bash", "s1"],
	"a command and HTTP": ["bash", "w1"],
	"stdio and HTTP": ["s1", "w1"],
	"two extensions that run programs": ["ext_shell", "ext_args"],
	"an extension and a command": ["ext_shell", "bash"],
	"an extension and stdio": ["ext_shell", "s1"],
	"an extension and HTTP": ["ext_args", "w1"],
	"one of each kind": ["bash", "s1", "w1", "ext_shell"],
};
const SH = `: > "$0/$1"; d=$0; me=$1; shift; for i in $(seq 160); do ok=1; for o in "$@"; do [ -e "$d/$o" ] || ok=; done; [ "$ok" ] && echo "met $me" && exit; sleep 0.05; done; echo "alone $me"`;
const MEET_EXT = `const SH = ${JSON.stringify(SH)};
const q = (s) => "'" + s.replaceAll("'", "'\\\\''") + "'";
export default function (pi) {
	const tool = (name, execute) => pi.registerTool({ name, description: "Meet", parameters: { type: "object" }, execute });
	tool("ext_shell", async (_id, { dir, me, others }) => (await pi.exec(["sh", "-c", SH, dir, me, ...others].map(q).join(" "))).output.trim());
	tool("ext_args", async (_id, { dir, me, others }) => (await pi.exec("sh", ["-c", SH, dir, me, ...others])).stdout.trim());
}`;
// Returns the calls of each group and what every call must answer.
function meetings(dir) {
	return Object.entries(MEETINGS).map(([title, kinds], g) => {
		const names = kinds.map((_, i) => `g${g}c${i}`);
		const calls = kinds.map((kind, i) => {
			const me = names[i], others = names.filter((n) => n !== me);
			if (kind === "bash") return ["bash", { command: ["sh", "-c", SH, dir, me, ...others].map((s) => "'" + s.replaceAll("'", "'\\''") + "'").join(" ") }];
			if (kind.startsWith("ext")) return [kind, { dir, me, others }];
			return [`mcp__${kind}__meet`, { me, others }];
		});
		return { title, calls, expect: names.map((n) => "met " + n) };
	});
}
async function overlap(direct) {
	const dir = mkdtempSync(join(tmpdir(), "pi-meet-"));
	homes.push(dir);
	const web = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d)).on("end", async () => {
			if (req.method !== "POST") return res.writeHead(405).end();
			const m = JSON.parse(body);
			if (m.id === undefined) return res.writeHead(202).end();
			res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(await serve(m, dir)));
		});
	});
	await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
	const url = `http://127.0.0.1:${web.address().port}/mcp`;
	const stdio = { command: process.execPath, args: [join(root, "test/meet-server.mjs"), dir], exposure: "direct" };
	const at = setup({ ".pi-blood/extensions/meet.js": MEET_EXT, ".pi-blood/mcp.json": { mcpServers: { s1: stdio, s2: stdio, w1: { url, exposure: "direct" }, w2: { url, exposure: "direct" } } } });
	const all = meetings(dir);
	try {
		if (direct) plays(...all.map((m) => ({ calls: m.calls })), { text: "ok" });
		else {
			const code = `const out = []; for (const calls of ${JSON.stringify(all.map((m) => m.calls))}) { const got = await Promise.all(calls.map(([name, args]) => tools[name](args))); out.push(got.map((r) => String(r.content?.[0]?.text ?? r.output ?? r).trim())); } return out;`;
			plays({ calls: [["codemode", { code }]] }, { text: "ok" });
		}
		const r = await run(at, ["-p", ...M, "go"], { limit: 150000 });
		assert.equal(r.code, 0, r.err);
		let got;
		if (direct) got = all.map((_, i) => lastResult(i + 1).map((c) => (typeof c === "string" ? c : c.map((b) => b.text).join("")).trim()));
		else {
			const text = lastResult()[0];
			assert.match(text, /^Script completed/, text + r.err);
			got = JSON.parse(text.split("Output:\n")[1]);
		}
		assert.deepEqual(Object.fromEntries(all.map((m, i) => [m.title, got[i]])), Object.fromEntries(all.map((m) => [m.title, m.expect])));
	} finally { web.close(); web.closeAllConnections(); }
}

// A call's end is told when it ends: the slow first call of each group only ends once it has seen the second one's end,
// which an extension handler writes down.
const ENDS = { command: "bash", stdio: "s1", "stdio beside it": "s1", HTTP: "w1", extension: "ext_args" };
const ENDED_EXT = `export default function (pi) {
	pi.on("tool_execution_end", async (e) => {
		const sign = e.result.content[0]?.text.trim();
		if (/^end\\d$/.test(sign)) await pi.exec(": > \\"$ENDED/" + sign + "\\"");
	});
}`;
async function ends(direct) {
	const dir = mkdtempSync(join(tmpdir(), "pi-meet-"));
	homes.push(dir);
	const web = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d)).on("end", async () => {
			if (req.method !== "POST") return res.writeHead(405).end();
			const m = JSON.parse(body);
			if (m.id === undefined) return res.writeHead(202).end();
			res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(await serve(m, dir)));
		});
	});
	await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
	const stdio = { command: process.execPath, args: [join(root, "test/meet-server.mjs"), dir], exposure: "direct" };
	const at = setup({ ".pi-blood/extensions/meet.js": MEET_EXT, ".pi-blood/extensions/ended.js": ENDED_EXT, ".pi-blood/mcp.json": { mcpServers: { s1: stdio, s2: stdio, w1: { url: `http://127.0.0.1:${web.address().port}/mcp`, exposure: "direct" } } } });
	// The slow call waits for the file the handler writes when the quick one ends.
	const call = (kind, me, others) => kind === "bash" ? ["bash", { command: `: > "${dir}/${me}"; for i in $(seq 160); do ls "${dir}/${others[0]}" >/dev/null 2>&1 && echo "met ${me}" && exit; sleep 0.05; done; echo "alone ${me}"` }]
		: kind.startsWith("ext") ? [kind, { dir, me, others }] : [`mcp__${kind}__meet`, { me, others }];
	const groups = Object.entries(ENDS).filter(([, kind]) => kind !== "codemode");
	const all = groups.map(([, kind], i) => [call(kind, "slow" + i, ["end" + i]), ["bash", { command: "echo end" + i }]]);
	try {
		if (direct) plays(...all.map((calls) => ({ calls })), { text: "ok" });
		else plays({ calls: [["codemode", { code: `const out = []; for (const calls of ${JSON.stringify(all)}) { const got = await Promise.all(calls.map(([name, args]) => tools[name](args))); out.push(String(got[0].content?.[0]?.text ?? got[0].output ?? got[0]).trim()); } return out;` }]] }, { text: "ok" });
		const r = await run(at, ["--mode", "json", ...M, "go"], { env: { ENDED: dir }, limit: 150000 });
		assert.equal(r.code, 0, r.err);
		let got;
		if (direct) got = all.map((_, i) => [lastResult(i + 1)[0]].map((c) => (typeof c === "string" ? c : c.map((b) => b.text).join("")).trim())[0]);
		else {
			const text = lastResult()[0];
			assert.match(text, /^Script completed/, text + r.err);
			got = JSON.parse(text.split("Output:\n")[1]);
		}
		assert.deepEqual(Object.fromEntries(groups.map(([title], i) => [title, got[i]])), Object.fromEntries(groups.map(([title], i) => [title, "met slow" + i])));
		// Each end is told once, and the results keep the order of the calls.
		const events = r.out.trim().split("\n").map((l) => JSON.parse(l));
		const told = events.filter((e) => e.type === "tool_execution_end").map((e) => e.toolCallId);
		assert.equal(new Set(told).size + (direct ? (all.length - 1) * 2 : 0), told.length, told.join());
		if (direct) {
			assert.equal(told.length, all.length * 2, told.join());
			assert.deepEqual(events.filter((e) => e.type === "message_end" && e.message.role === "toolResult").map((e) => e.message.toolCallId), all.flatMap(() => ["t0", "t1"]));
		}
	} finally { web.close(); web.closeAllConnections(); }
}

// Subagents: the leader and its children share the model server, so replies are picked by who asks.
const isChild = (sent) => JSON.stringify(sent.system ?? "").includes("You are running as a subagent");
const texts = (sent) => JSON.stringify(sent.messages);
const script_of = (code) => ({ calls: [["codemode", { code }]] });
// The tools a request declares, whatever the API.
const declaredNames = (sent) => (sent.tools ?? []).flatMap((t) => t.functionDeclarations ?? [t]).map((t) => t.name ?? t.function.name).filter((n) => !n.startsWith("__")).sort();
// `leader` replies in order; `child` answers each request of a child.
function team(leader, child) {
	seen = [];
	script = (sent) => (isChild(sent) ? child(sent) : leader.shift() ?? { text: "(leader done)" });
}
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).trim();
const NINE = ["subagent", "subagent_models", "subagent_status", "subagent_result", "await_subagent", "reply_subagent", "steer_subagent", "resume_subagent", "subagent_cancel"];
// Calls each of them; an unknown run is a refusal by the tool itself, so the call reached it.
const EVERY = `const out = []; for (const name of ${JSON.stringify(NINE)}) { try { await tools[name]({ runId: "x", taskId: "y", message: "m" }); out.push(name + ": ran") } catch (e) { out.push(name + ": refused " + e.message) } } return out.join("; ")`;
const leaderResult = () => lastResult(seen.map((q, i) => [q, i]).filter(([q]) => !isChild(q.body)).at(-1)[1]).join("\n");

// Git's shell on Windows counts its processes itself.
const PID = windows ? "cat /proc/$$/winpid" : "echo $$";
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A shell makes the file before it writes to it.
const written = (path) => existsSync(path) && readFileSync(path, "utf8").trim() !== "";
async function until(done, why) {
	for (let i = 0; !done(); i++) {
		if (i > 1200) assert.fail(why());
		await new Promise((ok) => setTimeout(ok, 25));
	}
}

const tests = {
	async "goal and modes on screen: completion, colors, the model picker and a rename"() {
		const at = setup({ ".pi-blood/modes.json": { review: { color: "#ff0000" }, zed: { enabled: false } } });
		plays({ hang: true });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home,
			"/goal a", "@0.5", "?", "\x03", "/mode ", "@0.5", "?", "\x03",
			"/mode\\r", "@1", "sgr:review", "sgr:default", "?", "\x1b", "@0.5",
			"/mode review\\r", "@0.3", "\\r", "@0.5", "/mode edit\\r", "@0.3", "\\r", "@0.5", "\\r", "@0.5",
			"\x1b[B", "\x1b[B", "\x1b[B", "\\r", "@0.7", "?", "\x1b", "@0.5",
			"/mode edit\\r", "@0.3", "\\r", "@0.5", "\\r", "@0.5", "\x1b[A", "\x1b[A", "\\r", "@0.5", "2\\r", "@0.7", "?", "\x1b", "@0.5",
			"/goal ship it\\r", "@1.5", "sgr:Pursuing goal", "/goal pause\\r", "@0.3", "\\r", "@1", "sgr:Goal paused", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.doesNotMatch(s, /pause the current goal/, "completion matches the start of the word");
		assert.match(s, /default[^\n]*\n[^\n]*review[^\n]*\n[^\n]*zed[^\n]*\n[^\n]*list[^\n]*\n[^\n]*new/, s);
		assert.match(s, /\[sgr review=38;2;255;0;0\]/, s);
		assert.doesNotMatch(s, /\[sgr default=38;2;255;0;0\]/, s);
		assert.match(s, /type to filter models[\s\S]*\d+ model\(s\) • ↑↓ move • enter select • esc cancel/, s);
		assert.match(s, /Mode "review2" active/, s);
		const color = (text) => s.match(new RegExp(`\\[sgr ${text}=([^\\]]*)`))[1];
		assert.notEqual(color("Pursuing goal"), color("Goal paused"), s);
	},
	async "goal: pause, clear and the summary take effect while a turn runs"() {
		const WAIT = { calls: [["bash", { command: "until [ -e go ]; do sleep 0.05; done" }]] };
		for (const [command, status] of [["/goal pause", "Goal paused (/goal resume)"], ["/goal clear", undefined]]) {
			const at = setup();
			plays(WAIT, { text: "over" });
			const child = start(at, ["--mode", "rpc", ...M]);
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			const lines = () => out.split("\n").filter((l) => l.endsWith("}")).map((l) => JSON.parse(l));
			const send = (line) => child.stdin.write(JSON.stringify(line) + "\n");
			const statuses = () => lines().filter((l) => l.method === "setStatus" && l.statusKey === "goal").map((l) => l.statusText);
			send({ type: "prompt", message: "/goal ship it" });
			await until(() => out.includes("tool_execution_start"), () => out.slice(-2000));
			send({ id: "s", type: "steer", message: "/goal pause" });
			send({ id: "b", type: "prompt", message: "/goal" });
			send({ id: "c", type: "prompt", message: command });
			// The tool still waits, so this is from before the turn ended.
			await until(() => lines().some((l) => l.id === "c") && statuses().at(-1) === status, () => out.slice(-2000));
			assert.match(lines().find((l) => l.id === "s").error, /cannot be queued/);
			assert.equal(lines().find((l) => l.id === "c").data.disposition, "handled");
			assert.ok(!out.includes("tool_execution_end"));
			writeFileSync(join(at.cwd, "go"), "");
			await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-2000));
			await new Promise((ok) => setTimeout(ok, 500));
			child.stdin.end();
			await new Promise((ok) => child.on("close", ok));
			assert.equal(seen.length, 2, "the turn went on, and no continuation followed");
			assert.equal(statuses().at(-1), status);
			const roles = lines().filter((l) => l.type === "message_end").map((l) => l.message.customType ?? l.message.role).filter((r) => r !== "system");
			assert.deepEqual(roles, ["goal-ui", "goal-continuation", "assistant", "toolResult", "goal-ui", "goal-ui", "assistant"].filter((r) => roles.includes(r)));
			const goal = lines().filter((l) => l.type === "entry_appended" && l.entry.customType === "goal").at(-1).entry.data.goal;
			assert.equal(goal?.status, command === "/goal pause" ? "paused" : undefined);
		}

		const at = setup();
		plays(WAIT, { text: "OVER" });
		const child = spawn("python3", ["-I", "-u", join(root, "test/tui.py"), base, at.home,
			"/goal ship it\\r", "@1.5", "/goal pause\\r", "@0.3", "\\r", "@1", "?", "@3", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => {
			s += d;
			// The first screen shows the pause while the tool still waits; only then may it end.
			if (s.includes("Goal paused (/goal resume)")) writeFileSync(join(at.cwd, "go"), "");
		});
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /running[\s\S]*Goal paused \(\/goal resume\)[\s\S]*OVER/, s);
		assert.doesNotMatch(s, /later: \/goal|cancelled|aborted/, s);
		assert.equal(seen.length, 2, s);
	},
	async "goal: a compaction in the middle of a run does not lose its replies"() {
		for (const limited of [true, false]) {
			const at = setup({
				".pi-blood/models.json": { providers: { anthropic: { modelOverrides: { "claude-opus-5-5": { contextWindow: 30000 } } } } },
				".pi-blood/settings.json": { compaction: { reserveTokens: 20000, keepRecentTokens: 1 }, retry: { enabled: false } },
				"work/big.txt": "lorem ipsum dolor sit amet\n".repeat(1500),
			});
			const leader = [{ text: "one" }, { text: "two" }, { text: "three" }, { calls: [["read", { path: "big.txt" }]] },
				...(limited ? [{ status: 400, error: "You have hit your ChatGPT usage limit" }] : [{ calls: [["update_goal", { status: "complete" }]] }, { text: "done" }])];
			let asked = 0;
			seen = [];
			script = (sent) => JSON.stringify(sent.system).includes("summariz") ? { text: "SUMMARY" } : (asked++, leader.shift());
			const child = start(at, ["--mode", "rpc", ...M]);
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			child.stdin.write('{"id":1,"type":"prompt","message":"/goal ship it"}\n');
			const last = limited ? '"statusText":"Goal hit usage limits' : '"statusText":"Goal complete"';
			await until(() => out.includes(last) && out.split('"type":"agent_settled"').length > 4, () => out.slice(-3000));
			// A request that wrongly follows at once would be here by now.
			await new Promise((ok) => setTimeout(ok, 500));
			child.stdin.end();
			await new Promise((ok) => child.on("close", ok));
			const lines = out.trim().split("\n").map((l) => JSON.parse(l));
			assert.ok(lines.some((l) => l.type === "compaction_end"), "compacted");
			assert.equal(asked, limited ? 5 : 6);
			const goal = lines.filter((l) => l.type === "entry_appended" && l.entry.customType === "goal").at(-1).entry.data.goal;
			assert.equal(goal.status, limited ? "usageLimited" : "complete");
			assert.equal(goal.tokensUsed, (limited ? 4 : 6) * 15);
			const roles = lines.filter((l) => l.type === "agent_end").at(-1).messages.map((m) => m.role).filter((r) => r !== "system");
			assert.deepEqual(roles, ["user", "assistant", "toolResult", ...(limited ? ["assistant"] : ["assistant", "toolResult", "assistant"])]);
		}
	},
	async "goal: two automatic turns, then marked complete, in print and RPC mode"() {
		const turns = [{ text: "one" }, { text: "two" }, { calls: [["update_goal", { status: "complete" }]] }, { text: "done" }];
		const at = setup();
		plays(...turns);
		const r = await run(at, ["-p", ...M, "/goal ship <it>"]);
		assert.equal(r.code, 0, r.err);
		assert.equal(r.out.trim(), "done");
		assert.equal(seen.length, 4);
		const continuations = (request) => request.body.messages.filter((m) => JSON.stringify(m).includes("Continue working toward the active thread goal."));
		// Only the latest continuation is sent, and none once the goal is no longer active.
		assert.deepEqual(seen.map((request) => continuations(request).length), [1, 1, 1, 0]);
		assert.match(JSON.stringify(continuations(seen[2])[0]), /ship &lt;it&gt;[\s\S]*Tokens used: 30/);
		assert.deepEqual(seen.map((s) => JSON.stringify(s.body.system)), Array(4).fill(JSON.stringify(seen[0].body.system)));
		assert.match(JSON.stringify(seen[0].body.system), /A thread goal is active/);
		for (const name of ["create_goal", "get_goal", "update_goal"]) assert.ok(seen[0].body.tools.some((t) => t.name === name), name);
		const sessions = join(at.dir, "sessions");
		const file = readdirSync(sessions, { recursive: true }).find((f) => f.endsWith(".jsonl"));
		const entries = readFileSync(join(sessions, file), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "custom" && e.customType === "goal");
		assert.deepEqual(entries.map((e) => [e.data.version, e.data.action]), [[2, "set"], [2, "account"], [2, "account"], [2, "status"], [2, "account"]].slice(0, entries.length));
		assert.equal(entries.at(-1).data.goal.status, "complete");

		plays(...turns);
		const child = start(setup(), ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		const until = async (text) => { for (let i = 0; i < 600 && !out.includes(text); i++) await new Promise((ok) => setTimeout(ok, 10)); assert.ok(out.includes(text), out.slice(-2000)); };
		child.stdin.write('{"id":1,"type":"prompt","message":"/goal ship it"}\n');
		await until('"statusText":"Goal complete"');
		await until('"text":"done"');
		assert.match(out, /"statusText":"Pursuing goal \(/);
		child.stdin.write('{"id":2,"type":"prompt","message":"/goal another"}\n');
		plays({ calls: [["update_goal", { status: "blocked" }]] }, { text: "stuck" }, { calls: [["update_goal", { status: "blocked" }]] });
		await until('"statusText":"Goal blocked (/goal resume)"');
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
	},
	async "speed: a response gives the status and /tps-stats, and another thinking level starts over"() {
		const at = setup();
		plays({ text: "hello" });
		const child = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		const until = async (what) => { for (let i = 0; i < 600 && !what.test(out); i++) await new Promise((ok) => setTimeout(ok, 10)); assert.match(out, what); };
		const say = (x) => child.stdin.write(JSON.stringify(x) + "\n");
		say({ type: "prompt", message: "/tps-stats" });
		await until(/t\/s Stats: no data yet/);
		say({ type: "prompt", message: "hi" });
		await until(/"statusKey":"tps","statusText":"eff \d+ t\/s \| \d+,\ds ttft"/);
		await until(/"agent_settled"/);
		say({ type: "prompt", message: "/tps-stats" });
		await until(/Samples: 1\\nAverage: /);
		say({ type: "set_thinking_level", level: "low" });
		await until(/"statusText":"t\/s reset anthropic\//);
		await until(/"statusKey":"tps"\}/);
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
	},
	async "goal: its tools stay with --no-builtin-tools"() {
		const at = setup();
		plays({ calls: [["update_goal", { status: "complete" }]] }, { text: "done" });
		const r = await run(at, ["-p", ...M, "--no-builtin-tools", "/goal ship it"]);
		assert.equal(r.out.trim(), "done", r.err);
		assert.deepEqual(seen[0].body.tools.map((t) => t.name).filter((n) => n.includes("goal") || n === "read").sort(), ["create_goal", "get_goal", "update_goal"]);
	},
	async "mode: the standby line reaches an RPC client"() {
		const at = setup({ ".pi-blood/modes.json": { review: {} } });
		const r = await run(at, ["--mode", "rpc", ...M, "--start-mode", "review"], { input: '{"type":"prompt","message":"/mode off"}\n' });
		const widgets = r.out.trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.method === "setWidget" && l.widgetKey === "pi-mode-standby");
		assert.deepEqual(widgets.map((w) => w.widgetLines), [["review standby"], undefined], r.out);
	},
	async "goal: no flag or mode takes its tools away"() {
		for (const flags of [["--tools", "read"], ["--exclude-tools", "update_goal"], ["--no-tools"], ["--start-mode", "bare"]]) {
			const at = setup({ ".pi-blood/modes.json": { bare: { tools: ["read"] } } });
			plays({ calls: [["update_goal", { status: "complete" }]] }, { text: "done" });
			const r = await run(at, ["-p", ...M, ...flags, "/goal ship it"]);
			assert.equal(r.out.trim(), "done", flags.join(" ") + r.err);
			assert.equal(seen.length, 2, flags.join(" "));
		}
	},
	async "goal: replacing and aborting ask first over RPC"() {
		const child = start(setup(), ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		const until = async (text) => { for (let i = 0; i < 600 && !out.includes(text); i++) await new Promise((ok) => setTimeout(ok, 10)); assert.ok(out.includes(text), out.slice(-2000)); };
		const send = (line) => child.stdin.write(JSON.stringify(line) + "\n");
		plays({ hang: true });
		send({ type: "prompt", message: "/goal first" });
		await until("partial");
		send({ type: "abort" });
		await until('"title":"Pause active goal?"');
		send({ type: "extension_ui_response", id: "goal-1", confirmed: true });
		await until('"statusText":"Goal paused (/goal resume)"');
		send({ type: "prompt", message: "/goal second" });
		await until('"title":"Replace goal?","method":"confirm","message":"New objective: second"');
		plays({ calls: [["update_goal", { status: "complete" }]] }, { text: "replaced" });
		send({ type: "extension_ui_response", id: "goal-2", confirmed: true });
		await until('"text":"replaced"');
		assert.match(JSON.stringify(seen[0].body.messages), /second/);
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
	},
	async "goal: the terminal shows the status, asks to pause on escape and replaces on request"() {
		const at = setup();
		plays({ hang: true }, { calls: [["update_goal", { status: "complete" }]] }, { text: "REPLACED" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home,
			"/goal first\\r", "@1.5", "\\x1b", "@1", "?", "\\r", "@1", "?",
			"/goal edit\\r", "@0.3", "\\r", "@1", "?", " more\\r", "@1", "\x0f", "@0.5", "?", "\x0f", "@0.3",
			"/goal second\\r", "@1", "?", "\\r", "@2.5", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		for (const shown of [/Pause active goal\?/, /Goal paused \(\/goal resume\)/, /Edit goal objective:[\s\S]*first/, /Objective: first more/, /Replace goal\?[\s\S]*New objective: second/, /REPLACED/, /Goal complete/]) assert.match(s, shown, s);
	},
	async "claude-code: a call that claude refuses does not run, and calls made at once all answer"() {
		const at = setup({
			"bin/claude": CLAUDE + `const calls = [
	["t1", "write", { path: "yes.txt", content: "y" }],
	["t2", "write", { path: "no.txt", content: "n" }],
	["t3", "bash", { command: "echo ran >> log" }],
	["t4", "bash", { command: "echo ran >> log" }],
];
const refuse = (id) => emit({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: "denied by a rule " + id }] } });
(async () => {
	const { mcp, rpc } = mcpServer();
	await rpc(1, "initialize", {});
	say({ type: "message_start", message: { id: "m", usage: { input_tokens: 4, output_tokens: 1 } } });
	calls.forEach(([id, name, input], index) => {
		say({ type: "content_block_start", index, content_block: { type: "tool_use", id, name: "mcp__pi__" + name, input: {} } });
		say({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } });
		say({ type: "content_block_stop", index });
	});
	say({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 2 } });
	say({ type: "message_stop" });
	refuse("t2");
	refuse("t4");
	const got = await Promise.all([calls[0], calls[2]].map(([, name, args], i) => rpc(2 + i, "tools/call", { name, arguments: args })));
	mcp.stdin.end();
	done("errors " + got.filter((r) => r.isError).length);
})();
`,
		});
		chmodSync(join(at.home, "bin/claude"), 0o755);
		plays();
		const env = { PATH: join(at.home, "bin") + ":" + process.env.PATH };
		const r = await run(at, ["--mode", "json", "--model", "claude-code/sonnet", "go"], { env });
		assert.equal(r.code, 0, r.err);
		const messages = r.out.trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "message_end").map((e) => e.message);
		const results = Object.fromEntries(messages.filter((m) => m.role === "toolResult").map((m) => [m.toolCallId, [m.isError, m.content[0].text]]));
		assert.deepEqual(results.t2, [true, "denied by a rule t2"]);
		assert.deepEqual(results.t4, [true, "denied by a rule t4"]);
		assert.deepEqual([results.t1[0], results.t3[0]], [false, false]);
		assert.equal(messages.at(-1).content[0].text, "errors 0");
		assert.equal(readFileSync(join(at.cwd, "yes.txt"), "utf8"), "y");
		assert.equal(readFileSync(join(at.cwd, "log"), "utf8"), "ran\n");
		assert.ok(!existsSync(join(at.cwd, "no.txt")));
		assert.equal(seen.length, 0);
	},
	async "terminal: /login offers the Claude subscription and says what claude reports"() {
		const at = setup({ "bin/claude": `#!/bin/sh\necho '{"loggedIn": true}'\n` });
		chmodSync(join(at.home, "bin/claude"), 0o755);
		const down = "\x1b[B".repeat(5);
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "?", "/login\r", "@0.5", down, "@0.3", "?", "\r", "@1.5", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi, PATH: join(at.home, "bin") + ":" + process.env.PATH } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /› Claude subscription \(uses your installed claude program\)/);
		assert.match(s, /claude is installed and signed in/);
	},
	async "claude-code: the installed claude answers, runs pi's tools over MCP and resumes"() {
		const at = setup({
			"work/a.txt": "from the file\n",
			"bin/claude": CLAUDE + `if (argv.includes("--resume")) return done("resumed " + after("--resume"));
const server = JSON.parse(after("--mcp-config")).mcpServers.pi;
const mcp = spawn(server.command, server.args, { stdio: ["pipe", "pipe", "inherit"] });
let held = "", next;
mcp.stdout.on("data", (d) => { held += d; if (held.includes("\\n")) { const line = held.slice(0, held.indexOf("\\n")); held = held.slice(line.length + 1); next(JSON.parse(line).result); } });
const rpc = (id, method, params) => new Promise((ok) => { next = ok; mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); });
(async () => {
	await rpc(1, "initialize", { protocolVersion: "2025-06-18" });
	const { tools } = await rpc(2, "tools/list", {});
	message({ type: "tool_use", id: "t1", name: "mcp__pi__read", input: {} }, { type: "input_json_delta", partial_json: '{"path":"a.txt"}' }, "tool_use");
	const result = await rpc(3, "tools/call", { name: "read", arguments: { path: "a.txt" } });
	mcp.stdin.end();
	done(result.content[0].text.trim() + " via " + tools.filter((t) => t.name === "read").length);
})();
`,
		});
		chmodSync(join(at.home, "bin/claude"), 0o755);
		plays();
		const env = { PATH: join(at.home, "bin") + ":" + process.env.PATH };
		const a = await run(at, ["-p", "--model", "claude-code/sonnet", "read a.txt"], { env });
		assert.deepEqual([a.out, a.err, a.code], ["from the file via 1\n", "", 0]);
		const b = await run(at, ["-p", "-c", "more"], { env });
		assert.deepEqual([b.out, b.code], ["resumed s1\n", 0]);
		assert.equal(seen.length, 0);
		assert.ok(!(await run(at, ["--list-models"])).out.includes("claude-code"));
	},
	async "packages: install, list, load into a session and remove"() {
		const at = setup({
			"work/pack/package.json": { name: "pack", pi: { extensions: ["ext.js"], skills: ["skills"] } },
			"work/pack/ext.js": `export default function (pi) { pi.registerTool({ name: "from_package", description: "d", parameters: { type: "object" }, execute: async () => "ran" }); }`,
			"work/pack/skills/packed/SKILL.md": "---\nname: packed\ndescription: From the package\n---\nbody",
		});
		const installed = await run(at, ["install", "./pack"]);
		assert.deepEqual([installed.out, installed.code], ["Installing ./pack...\nInstalled ./pack\n", 0]);
		assert.match((await run(at, ["list"])).out, /User packages:\n.*work\/pack/);
		plays({ calls: [["from_package", {}]] }, { text: "done" });
		assert.equal((await run(at, ["-p", ...M, "go"])).out, "done\n");
		assert.deepEqual(lastResult(), ["ran"]);
		assert.ok(JSON.stringify(seen[0].body.system).includes("From the package"));
		assert.equal((await run(at, ["remove", "./pack"])).code, 0);
		assert.equal((await run(at, ["list"])).out, "No packages installed.\n");
	},
	async "only the user can read a session, also in a folder an older version left open"() {
		const at = setup({ ".pi-blood/sessions/old/x.txt": "" });
		chmodSync(join(at.dir, "sessions"), 0o755);
		plays({ text: "one" }, { text: "two" });
		for (const args of [["-p", ...M, "hi"], ["-p", "-c", ...M, "more"]]) {
			const r = await run(at, args);
			assert.equal(r.code, 0, r.err);
			modeIs(join(at.dir, "sessions"), 0o700);
			const files = readdirSync(join(at.dir, "sessions"), { recursive: true }).filter((f) => f.endsWith(".jsonl"));
			assert.equal(files.length, 1);
			modeIs(join(at.dir, "sessions", files[0]), 0o600);
		}
	},
	async "https to a private address the user configured is tried"() {
		const at = setup({ ".pi-blood/models.json": { providers: { lan: { baseUrl: "https://127.0.0.1:1", apiKey: "x", api: "openai-completions", models: [{ id: "m" }] } } }, ".pi-blood/settings.json": { retry: { enabled: false } }, ".pi-blood/mcp.json": { mcpServers: { corp: { url: "https://127.0.0.2:1/mcp" } } } });
		const model = await run(at, ["-p", "--no-mcp", "--model", "lan/m", "hi"]);
		assert.match(model.err, /Connection error/);
		assert.ok(!model.err.includes("private address"), model.err);
		const mcp = await run(at, ["mcp", "list"]);
		assert.match(mcp.out, /corp: failed/);
		assert.ok(!mcp.out.includes("private address"), mcp.out);
	},
	async "print mode answers and saves a session that continues"() {
		const at = setup();
		plays({ text: "hello there" }, { text: "again" });
		const a = await run(at, ["-p", ...M, "hi"]);
		assert.deepEqual([a.out, a.err, a.code], ["hello there\n", "", 0]);
		const b = await run(at, ["-p", "-c", "more"]);
		assert.equal(b.out, "again\n");
		assert.deepEqual(seen[1].body.messages.map((m) => m.role), ["user", "assistant", "user"]);
		assert.equal(seen[1].body.model, "claude-opus-5-5");
		const dirs = readdirSync(join(at.dir, "sessions"));
		const files = readdirSync(join(at.dir, "sessions", dirs[0]));
		assert.equal(files.length, 1);
		const lines = readFileSync(join(at.dir, "sessions", dirs[0], files[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
		assert.equal(lines[0].version, 3);
		for (let i = 2; i < lines.length; i++) assert.equal(lines[i].parentId, lines[i - 1].id);
		assert.ok(lines.find((l) => l.message?.role === "assistant").message.usage.cost.total > 0);
	},
	async "json mode runs parallel tools in order"() {
		const at = setup({ "work/a.txt": "one\ntwo\n" });
		// Each command waits for the other's file, so both succeed only when they run at the same time.
		const meet = (mine, other) => `touch ${mine}; for i in $(seq 200); do [ -e ${other} ] && echo ${mine} && exit; sleep 0.05; done; echo alone`;
		plays({ calls: [["bash", { command: meet("first", "second") }], ["bash", { command: meet("second", "first") }], ["read", { path: "a.txt" }]] }, { text: "ok" });
		const r = await run(at, ["--mode", "json", ...M, "go"]);
		assert.deepEqual(lastResult(), ["first\n", "second\n", "one\ntwo\n"]);
		const types = r.out.trim().split("\n").map((l) => JSON.parse(l).type);
		assert.equal(types[0], "session");
		assert.equal(types.at(-1), "agent_settled");
	},
	async "prompt: codemode is preferred by one rule, a direct bash runs, and the prompt stays short"() {
		const at = setup({});
		plays({ calls: [["bash", { command: "echo direct > made.txt; cat made.txt" }]] }, { text: "done" });
		assert.equal((await run(at, ["-p", ...M, "go"])).out, "done\n");
		assert.match(JSON.stringify(lastResult()), /direct/);
		const system = seen[0].body.system.map((s) => s.text).join("\n");
		assert.equal(system.split("Prefer codemode for tool calls").length, 2);
		assert.match(system, /as tools\.bash in a codemode script/);
		assert.doesNotMatch(system, /Use bash for file operations/);
		assert.equal(system.split("tools.subagent(").length, 2);
		assert.ok(system.length - 6 * at.dir.length < 3600, "the system prompt has " + system.length + " characters");
	},
	async "parallel scripts: the codemode calls of one reply meet, and each keeps its own output, errors, store and calls"() {
		const at = setup({});
		// Each leaves a mark and waits for the others': only scripts that run at the same time get through.
		const meet = (me, other) => "await tools.bash({ command: 'touch " + me + "; for i in $(seq 200); do [ -e " + other + " ] && exit 0; sleep 0.05; done; exit 1' }).then((r) => { if (r.exit_code) throw new Error('alone " + me + "') })";
		const one = meet("a", "b") + "; const seen = load('k'); store('k', 'one'); store('only', 1); return ['one', seen]";
		const two = meet("b", "c") + "; const seen = load('k'); store('k', 'two'); return ['two', seen]";
		const three = meet("c", "a") + "; store('k', 'three'); store('lost', 1); throw new Error('boom')";
		plays(script_of("store('k', 'zero')"), { calls: [one, two, three].map((code) => ["codemode", { code }]) }, script_of("return [load('k'), load('only'), load('lost') ?? null]"), { text: "done" });
		const r = await run(at, ["--mode", "json", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		const [first, second, third] = lastResult(2);
		assert.match(first, /^Script completed[\s\S]*\["one","zero"\]$/);
		assert.match(second, /^Script completed[\s\S]*\["two","zero"\]$/);
		assert.match(third, /^Script failed[\s\S]*boom/);
		assert.match(lastResult(3)[0], /\["two",1,null\]/);
		const events = r.out.trim().split("\n").map((l) => JSON.parse(l));
		const nested = events.filter((e) => e.type === "tool_execution_end" && e.parentToolCallId);
		assert.deepEqual(nested.map((e) => e.toolCallId.replace(e.parentToolCallId, "")), ["/1", "/1", "/1"]);
		assert.equal(new Set(nested.map((e) => e.parentToolCallId)).size, 3);
	},
	async "parallel scripts: PI_CODEMODE_MAX_WORKERS limits how many run at once, and the rest wait in order"() {
		const at = setup({});
		const code = (command) => "return (await tools.bash({ command: '" + command + "' })).exit_code";
		plays({ calls: ["sleep 0.3; test ! -e two && echo 1 >> log", "touch two; echo 2 >> log", "echo 3 >> log"].map((c) => ["codemode", { code: code(c) }]) }, { text: "done" });
		assert.equal((await run(at, ["-p", ...M, "go"], { env: { PI_CODEMODE_MAX_WORKERS: "1" } })).code, 0);
		assert.equal(readFileSync(join(at.cwd, "log"), "utf8"), "1\n2\n3\n");
		for (const text of lastResult()) assert.match(text, /\n0$/);
	},
	async "parallel scripts: a script that computes, hangs or times out does not stop the others"() {
		const at = setup({});
		const wait = "return (await tools.bash({ command: 'for i in $(seq 200); do [ -e spinning ] && break; sleep 0.05; done; cat spinning' })).output";
		const spin = '// @options: {"timeout_ms": 4000}\nawait tools.bash({ command: "echo met > spinning" }); for (;;) {}';
		const never = "await new Promise(() => {})";
		plays({ calls: [wait, spin, never].map((code) => ["codemode", { code }]) }, { text: "done" });
		assert.equal((await run(at, ["-p", ...M, "go"])).code, 0);
		const [met, spun, hung] = lastResult();
		assert.match(met, /^Script completed[\s\S]*met/);
		assert.match(spun, /Script timed out/);
		assert.match(hung, /Script failed/);
	},
	async "parallel scripts: a change behind one script's command does not hold up another's, and one file's changes keep their order"() {
		const at = setup({});
		const until = (file) => "for i in $(seq 200); do [ -e " + file + " ] && exit 0; sleep 0.05; done; exit 1";
		// The first script's write of a.txt waits for its command, which waits for the second script's write of b.
		const first = "const [r] = await Promise.all([tools.bash({ command: 'touch s; " + until("b") + "' }), tools.write({ path: 'a.txt', content: 'first' })]); return r.exit_code";
		const second = "await tools.bash({ command: '" + until("s") + "' }); await tools.write({ path: 'b', content: '' }); await tools.write({ path: 'a.txt', content: 'second' })";
		plays({ calls: [first, second].map((code) => ["codemode", { code }]) }, { text: "done" });
		assert.equal((await run(at, ["-p", ...M, "go"])).code, 0);
		assert.match(lastResult()[0], /\n0$/);
		assert.equal(readFileSync(join(at.cwd, "a.txt"), "utf8"), "second");
	},
	async "parallel scripts: a sequential tool runs one call at a time across all of them"() {
		const one = `export default (pi) => { let busy = false; pi.registerTool({ name: "one", description: "One at a time", executionMode: "sequential", parameters: { type: "object", properties: {} },
			execute: async () => { if (busy) return "overlap"; busy = true; await pi.exec("sleep", ["0.2"]); busy = false; return "alone"; } }); };`;
		const at = setup({ ".pi-blood/extensions/one.js": one });
		const code = "return await Promise.all([tools.one({}), tools.one({})])";
		plays({ calls: [code, code, code].map((c) => ["codemode", { code: c }]) }, { text: "done" });
		assert.equal((await run(at, ["-p", ...M, "go"])).code, 0);
		for (const text of lastResult()) assert.match(text, /\["alone","alone"\]$/);
	},
	async "parallel scripts: a quick script's end is told while a slow one still runs"() {
		const at = setup({});
		// The slow one waits for a mark that the client leaves only once it has heard the quick one end.
		const slow = "return (await tools.bash({ command: 'for i in $(seq 200); do [ -e heard ] && exit 0; sleep 0.05; done; exit 1' })).exit_code";
		plays({ calls: [slow, "return 'quick'"].map((code) => ["codemode", { code }]) }, { text: "done" });
		const child = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		const ends = () => out.split("\n").slice(0, -1).map((l) => JSON.parse(l)).filter((e) => e.type === "tool_execution_end" && e.toolName === "codemode");
		child.stdout.on("data", (d) => (out += d));
		child.stdin.write('{"type":"prompt","message":"go"}\n');
		await until(() => ends().length > 0, () => out);
		writeFileSync(join(at.cwd, "heard"), "");
		await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-2000));
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		assert.match(JSON.stringify(ends()[0].result), /quick/);
		assert.match(lastResult()[0], /\n0$/);
	},
	async "parallel scripts: abort stops all of them"() {
		const at = setup({});
		const sleeping = "await tools.bash({ command: '" + PID + " > a; sleep 30' })";
		plays({ calls: [sleeping, "await tools.bash({ command: 'touch b' }); for (;;) {}"].map((code) => ["codemode", { code }]) }, { text: "done" });
		const child = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stdin.write('{"type":"prompt","message":"go"}\n');
		await until(() => written(join(at.cwd, "a")) && existsSync(join(at.cwd, "b")), () => out);
		child.stdin.write('{"type":"abort"}\n');
		await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-2000));
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		const ends = out.trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.type === "tool_execution_end" && e.toolName === "codemode");
		assert.equal(ends.length, 2);
		for (const e of ends) assert.match(JSON.stringify(e.result), /aborted/i);
		await until(() => !alive(Number(readFileSync(join(at.cwd, "a"), "utf8"))), () => "bash survived");
	},
	async "every provider API carries text, tools and results"() {
		for (const [api, id] of [["openai-completions", "a"], ["openai-responses", "b"], ["google-generative-ai", "c"]]) {
			const at = setup({ ".pi-blood/models.json": { providers: { mine: { baseUrl: base + "/v1", api, apiKey: "secret", models: [{ id, reasoning: true, cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } }] } } } });
			plays({ text: "let me look", think: "deep", calls: [["bash", { command: "echo out" }]] }, { text: "done " + api });
			const r = await run(at, ["-p", "--model", "mine/" + id, "--thinking", "low", "go"]);
			assert.equal(r.out, `done ${api}\n`, r.err);
			const sent = JSON.stringify(seen[1].body);
			assert.ok(sent.includes("out\\n"), sent);
			if (api === "openai-responses") assert.ok(sent.includes('"encrypted_content":"ENC"') && sent.includes('"call_id":"call0"'));
			if (api === "openai-completions") assert.ok(sent.includes('"tool_call_id":"c0"') && sent.includes('"reasoning_content":"deep"') && seen[1].headers.authorization === "Bearer secret");
			if (api === "google-generative-ai") assert.ok(sent.includes('"thoughtSignature":"SIGN"') && sent.includes('"functionResponse"') && seen[1].headers["x-goog-api-key"] === "secret");
		}
	},
	async "a pi-messages gateway streams tools, replays its effort and reports errors"() {
		const at = setup({ ".pi-blood/models.json": { providers: { gate: { baseUrl: base + "/radius/v1", api: "pi-messages", apiKey: "secret", models: [{ id: "auto", reasoning: true }] } } } });
		plays({ calls: [["bash", { command: "echo out" }]] }, { text: "done" });
		const r = await run(at, ["-p", "--model", "gate/auto", "--thinking", "high", "go"]);
		assert.equal(r.out, "done\n", r.err);
		assert.equal(seen[0].url, "/radius/v1/messages");
		assert.equal(seen[0].headers.authorization, "Bearer secret");
		assert.equal(seen[0].body.model, "auto");
		assert.equal(seen[0].body.options.reasoning, "high");
		assert.ok(seen[0].body.context.messages[0].toolsAdded.some((t) => t.name === "bash"));
		const [, , reply, result] = seen[1].body.context.messages;
		assert.equal(reply.providerThinkingLevel, "high");
		assert.equal(reply.content[0].type, "toolCall");
		assert.equal(result.role, "toolResult");
		assert.match(JSON.stringify(result.content), /out/);
		plays({ status: 401, error: "Token expired" });
		const bad = await run(at, ["-p", "--model", "gate/auto", "hi"]);
		assert.equal(bad.code, 1);
		assert.match(bad.err, /401: Token expired/);
	},
	async "overload is retried and a bad request is not"() {
		const at = setup();
		plays({ status: 529, error: "overloaded" }, { text: "fine" });
		assert.equal((await run(at, ["-p", ...M, "hi"])).out, "fine\n");
		plays({ status: 400, error: "bad thing" });
		const r = await run(at, ["-p", ...M, "hi"]);
		assert.equal(r.code, 1);
		assert.match(r.err, /HTTP 400: bad thing/);
		assert.equal(seen.length, 1);
	},
	"side by side: the calls of one reply meet, whatever runs them": () => overlap(true),
	"side by side: the calls of one script meet, whatever runs them": () => overlap(false),
	"side by side: each call of a reply ends for itself": () => ends(true),
	"side by side: each call of a script ends for itself": () => ends(false),
	async "mcp: codemode reaches stdio, http and stateless servers together"() {
		const http = spawn(process.execPath, [mcpServer, "http", "8931"], { env: { ...process.env, AUTH: "Bearer zed" } });
		await new Promise((r) => setTimeout(r, 400));
		try {
			const at = setup({ ".pi-blood/mcp.json": { mcpServers: {
				"my-calc": { command: process.execPath, args: [mcpServer], env: { TOKEN: "${WORD}!" }, description: "Adds numbers" },
				web: { url: "http://127.0.0.1:8931/mcp", headers: { Authorization: "!echo Bearer zed" } },
				modern: { command: process.execPath, args: [mcpServer, "modern"] },
			} } });
			const code = `const t = Date.now();
const all = await Promise.all([tools.mcp__my_calc__add({ a: 1, b: 2 }), tools.mcp__web__add({ a: 3, b: 4 }), tools.mcp__modern__add({ a: 5, b: 6 }), tools.mcp__my_calc__get_env({}), tools.mcp__my_calc__boom({}), tools.mcp__my_calc__slow({}), tools.mcp__my_calc__slow({})]);
const note = await tools.read_mcp_resource({ server: "my-calc", uri: "note://1" });
return { sums: all.slice(0, 3).map((r) => r.structuredContent.sum), env: all[3].content[0].text, failed: all[4].isError, note, quick: Date.now() - t < 1500, api: (await api("mcp__my_calc")).includes("tools.mcp__my_calc__add(args: { a: number") };`;
			plays({ calls: [["codemode", { code }]] }, { text: "ok" });
			const r = await run(at, ["-p", ...M, "go"], { env: { WORD: "tok" } });
			const text = lastResult()[0];
			assert.match(text, /^Script completed/, text + r.err);
			assert.deepEqual(JSON.parse(text.split("Output:\n")[1]), { sums: [3, 7, 11], env: "tok!", failed: true, note: { server: "my-calc", uri: "note://1", contents: [{ uri: "note://1", text: "note body" }] }, quick: true, api: true });
			// Servers connect in the background, so the first request may still say so.
			assert.match(seen[0].body.system[0].text, /- mcp__my_calc( \(connecting: [^)]*\))?: Adds numbers/);
			assert.ok(!seen[0].body.tools.some((t) => t.name.startsWith("mcp__")));
		} finally { http.kill(); }
	},
	async "mcp: browser sign-in, refresh and sign-out"() {
		let good = "t1", grants = [], challenge;
		const auth = createServer((req, res) => {
			let body = "";
			req.on("data", (d) => (body += d)).on("end", () => {
				const here = `http://127.0.0.1:${auth.address().port}`;
				const json = (v, status = 200, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(v));
				const url = new URL(req.url, here);
				if (url.pathname === "/mcp") {
					if (req.headers.authorization !== "Bearer " + good) return json({}, 401, { "www-authenticate": `Bearer resource_metadata="${here}/meta", scope="files"` });
					const m = JSON.parse(body);
					if (m.id === undefined) return res.writeHead(202).end();
					return json({ jsonrpc: "2.0", id: m.id, result: m.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "team", version: "1" } } : m.method === "tools/list" ? { tools: [{ name: "who", inputSchema: { type: "object" } }] } : { content: [{ type: "text", text: "me" }] } });
				}
				if (url.pathname === "/meta") return json({ resource: here + "/mcp", authorization_servers: [here] });
				if (url.pathname === "/.well-known/oauth-authorization-server") return json({ issuer: here, authorization_endpoint: here + "/go", token_endpoint: here + "/token", registration_endpoint: here + "/reg", code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true });
				if (url.pathname === "/reg") return json({ client_id: "cid", redirect_uris: JSON.parse(body).redirect_uris }, 201);
				if (url.pathname === "/go") {
					const q = url.searchParams;
					challenge = q.get("code_challenge");
					assert.deepEqual([q.get("scope"), q.get("resource"), q.get("client_id")], ["files", here + "/mcp", "cid"]);
					return res.writeHead(302, { location: `${q.get("redirect_uri")}?code=c0de&state=${q.get("state")}&iss=${encodeURIComponent(here)}` }).end();
				}
				if (url.pathname === "/token") {
					const q = new URLSearchParams(body);
					grants.push(q.get("grant_type"));
					if (q.get("grant_type") === "refresh_token") { good = "t2"; return json({ access_token: "t2", expires_in: 3600 }); }
					const ok = createHash("sha256").update(q.get("code_verifier")).digest("base64url") === challenge;
					return ok ? json({ access_token: "t1", refresh_token: "r1", expires_in: 3600 }) : json({ error: "invalid_grant" }, 400);
				}
				json({}, 404);
			});
		});
		await new Promise((ok) => auth.listen(0, "127.0.0.1", ok));
		try {
			const at = setup({ "browser.sh": "#!/bin/sh\ncurl -sL \"$1\" >/dev/null\n" });
			chmodSync(join(at.home, "browser.sh"), 0o755);
			const env = { BROWSER: join(at.home, "browser.sh") };
			await run(at, ["mcp", "add", "team", "--url", `http://127.0.0.1:${auth.address().port}/mcp`]);
			assert.match((await run(at, ["mcp", "list"])).out, /needs sign-in/);
			// No shell script opens there; the address is on the screen too.
			const r = await run(at, ["mcp", "login", "team"], windows ? { env: { BROWSER: "none" }, open: true } : { env });
			assert.equal(r.out, 'Signed in to MCP server "team" (1 tools).\n', r.err);
			modeIs(join(at.dir, "mcp-auth.json"), 0o600);
			assert.match((await run(at, ["mcp", "list"])).out, /connected, 1 tool /);
			good = "expired-now";
			assert.match((await run(at, ["mcp", "list"])).out, /connected, 1 tool /);
			assert.deepEqual(grants, ["authorization_code", "refresh_token"]);
			await run(at, ["mcp", "logout", "team"]);
			assert.match((await run(at, ["mcp", "list"])).out, /needs sign-in/);
		} finally { auth.closeAllConnections(); auth.close(); }
	},
	async "mcp: exposure, bad servers and the command line"() {
		const at = setup();
		assert.equal((await run(at, ["mcp", "add", "calc", "--env", "TOKEN=x", "--", process.execPath, mcpServer])).code, 0);
		modeIs(join(at.dir, "mcp.json"), 0o600);
		const l = await run(at, ["mcp", "list"]);
		assert.match(l.out, /calc: connected, 4 tools/, l.err);
		assert.equal((await run(at, ["mcp", "add", "broken", "--", "/no/such/program"])).code, 0);
		const bad = await run(at, ["mcp", "list"]);
		assert.equal(bad.code, 1);
		assert.match(bad.out, /broken: failed/);
		const file = join(at.dir, "mcp.json");
		const j = JSON.parse(readFileSync(file));
		j.mcpServers.calc.toolExposure = { add: "direct", "*": "hidden" };
		writeFileSync(file, JSON.stringify(j));
		plays({ calls: [["mcp__calc__add", { a: 2, b: 2 }]] }, { text: "ok" });
		await run(at, ["-p", ...M, "go"]);
		assert.ok(seen[0].body.tools.some((t) => t.name === "mcp__calc__add"));
		assert.ok(!JSON.stringify(seen[0].body.tools).includes("boom"));
		assert.deepEqual(lastResult(), ["4"]);
		assert.equal((await run(at, ["mcp", "remove", "calc"])).code, 0);
		assert.equal((await run(at, ["mcp", "remove", "calc"])).code, 1);
	},
	async "extensions add tools, commands and hooks, and one bad file stops nothing"() {
		const at = setup({
			".pi-blood/extensions/good.js": `let n = 0;
export default function (pi) {
  pi.registerTool({ name: "count", description: "Counts", parameters: { type: "object", properties: { by: { type: "integer" } }, required: ["by"] }, async execute(_id, { by }) { const r = await pi.exec("echo shell"); n += by; return n + r.output.trim(); } });
  pi.registerCommand("hey", { description: "d", handler: (args, ctx) => pi.sendUserMessage("from command " + args) });
  pi.on("tool_call", (e) => e.toolName === "bash" && e.input.command.includes("rm") ? { block: true, reason: "no rm" } : undefined);
  pi.on("tool_result", (e) => e.toolName === "read" ? { text: e.text.replace("secret", "[gone]") } : undefined);
  pi.on("before_agent_start", (e) => ({ systemPrompt: e.systemPrompt + "\\nEXTRA" }));
}`,
			".pi-blood/extensions/bad.js": "this is not js",
			"work/s.txt": "a secret",
		});
		plays({ calls: [["count", { by: 2 }], ["bash", { command: "rm x" }], ["read", { path: "s.txt" }], ["codemode", { code: "return [await tools.count({ by: 3 }), await tools.bash({ command: 'rm y' }).catch((e) => e.message)]" }]] }, { text: "ok" }, { text: "command ran" });
		const r = await run(at, ["-p", ...M, "go", "/hey you"]);
		assert.match(r.err, /bad\.js failed to load/);
		const got = lastResult();
		assert.deepEqual(got.slice(0, 3), ["2shell", "no rm", "a [gone]"]);
		assert.match(got[3], /\["5shell","no rm"\]/);
		assert.ok(seen[0].body.system[0].text.endsWith("EXTRA"));
		assert.equal(said(seen[2].body.messages.at(-1)), "from command you");
		assert.equal(r.out, "command ran\n");
	},
	async "pi can write an extension for itself and reload it"() {
		const at = setup();
		plays({ calls: [["bash", { command: `cat ${at.dir}/docs/EXTENSIONS.md | head -1; mkdir -p ${at.dir}/extensions; printf '%s' 'export default (pi) => pi.registerTool({ name: "fresh", description: "New", parameters: { type: "object" }, execute: () => "it works" })' > ${at.dir}/extensions/fresh.js` }]] }, { text: "run /reload" }, { calls: [["fresh", {}]] }, { text: "ok" });
		await run(at, ["-p", ...M, "make a tool", "/reload", "use it"]);
		assert.ok(seen[0].body.system[0].text.includes("/docs/EXTENSIONS.md"));
		assert.match(lastResult(1)[0], /^# pi-blood extensions/);
		assert.ok(!seen[1].body.tools.some((t) => t.name === "fresh"));
		// The request's tool list stays as it was, so the cache holds; the new tool is declared in the conversation.
		assert.deepEqual(seen[2].body.tools.map((t) => t.name), seen[1].body.tools.map((t) => t.name));
		assert.ok(seen[2].all.some((m) => m.role === "system" && m.content.some((b) => b.type === "tool_addition" && b.tool.definition.name === "fresh")));
		assert.deepEqual(lastResult(3), ["it works"]);
	},
	async "project resources wait for trust"() {
		const at = setup({ "work/.pi-blood/extensions/p.js": "export default (pi) => pi.registerTool({ name: 'proj', description: 'x', parameters: { type: 'object' }, execute: () => 'y' })", "work/AGENTS.md": "PROJECT RULES", ".agents/skills/s/SKILL.md": "---\nname: sk\ndescription: Does things\n---\nSKILL BODY", ".pi-blood/prompts/greet.md": "Say hi to $1" });
		plays({ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" });
		await run(at, ["-p", ...M, "x"]);
		await run(at, ["-p", "--trust", ...M, "x"]);
		assert.ok(!seen[0].body.tools.some((t) => t.name === "proj"));
		assert.ok(seen[1].body.tools.some((t) => t.name === "proj"));
		const system = seen[0].body.system[0].text;
		assert.ok(system.includes("PROJECT RULES") && system.includes("<name>sk</name>"));
		await run(at, ["-p", ...M, "/greet Ann", "/skill:sk now"]);
		assert.equal(said(seen[2].body.messages.at(-1)), "Say hi to Ann");
		assert.match(said(seen[3].body.messages.at(-1)), /SKILL BODY\n<\/skill>\n\nnow$/);
	},
	async "bash: what a command leaves running goes on after it, and after pi"() {
		const at = setup();
		plays({ calls: [["bash", { command: "(sleep 2; echo late > late.txt) >/dev/null 2>&1 & echo started" }]] }, { text: "done" });
		const r = await run(at, ["-p", "--tools", "bash", ...M, "go"]);
		assert.equal(r.out, "done\n", r.err);
		assert.match(lastResult()[0], /^started/);
		const file = join(at.cwd, "late.txt");
		for (const end = Date.now() + 15000 * SLOW; !existsSync(file) && Date.now() < end; ) await new Promise((ok) => setTimeout(ok, 50));
		assert.ok(existsSync(file), "it was ended");
	},
	async "store() survives in the session"() {
		const at = setup();
		plays({ calls: [["codemode", { code: "store('k', [1, 2])" }]] }, { text: "a" }, { calls: [["codemode", { code: "return load('k').length" }]] }, { text: "b" });
		await run(at, ["-p", ...M, "x"]);
		await run(at, ["-p", "-c", "y"]);
		assert.match(lastResult(3)[0], /Output:\n2$/);
	},
	async "a long conversation is compacted"() {
		// A command line has at most 32767 characters on Windows.
		const at = setup({ ...(windows ? { ".pi-blood/settings.json": { compaction: { keepRecentTokens: 2000 } } } : {}), ".pi-blood/models.json": { providers: { mine: { baseUrl: base, api: "anthropic-messages", apiKey: "k", models: [{ id: "small", contextWindow: 60000, maxTokens: 4000 }] } } } });
		plays({ text: "one" }, { text: "two", input: 50000 }, { text: "## Goal\nSUMMARY" }, { text: "three" }, { text: "four" });
		const big = "x".repeat(windows ? 14000 : 100000);
		const r = await run(at, ["-p", "--model", "mine/small", big, big, "next"]);
		assert.equal(r.out, "three\n", r.err);
		assert.match(seen[2].body.system[0].text, /summarization assistant/);
		assert.match(said(seen[3].body.messages[0]), /SUMMARY/);
		await run(at, ["-p", "-c", "after"]);
		assert.match(said(seen[4].body.messages[0]), /SUMMARY/);
	},
	async "rpc: prompts, state, steering and abort"() {
		const at = setup();
		plays({ hang: true }, { text: "fine" });
		const child = start(at, ["--mode", "rpc", ...M]);
		const lines = [];
		let held = "", wake = () => {};
		child.stdout.on("data", (d) => { held += d; const all = held.split("\n"); held = all.pop(); for (const l of all) lines.push(JSON.parse(l)); wake(); });
		const until = async (test) => { const end = Date.now() + 10000; for (;;) { const hit = lines.find(test); if (hit) return hit; assert.ok(Date.now() < end, "timed out: " + JSON.stringify(lines.slice(-3))); await new Promise((r) => { wake = r; setTimeout(r, 100); }); } };
		const send = (m) => child.stdin.write(JSON.stringify(m) + "\n");
		send({ id: "1", type: "get_state" });
		assert.equal((await until((l) => l.id === "1")).data.model.id, "claude-opus-5-5");
		send({ id: "2", type: "prompt", message: "hang" });
		await until((l) => l.assistantMessageEvent?.type === "text_delta");
		send({ id: "3", type: "get_state" });
		assert.equal((await until((l) => l.id === "3")).data.isStreaming, true);
		send({ id: "4", type: "abort" });
		assert.equal((await until((l) => l.type === "agent_settled")).aborted, true);
		send({ id: "5", type: "prompt", message: "again" });
		await until((l) => l.type === "agent_settled" && !l.aborted);
		send({ id: "6", type: "get_last_assistant_text" });
		assert.equal((await until((l) => l.id === "6")).data.text, "fine");
		child.stdin.end();
		assert.equal(await new Promise((ok) => child.on("close", ok)), 0);
	},
	async "rpc: abort ends a compaction whose token refresh is unanswered, and the new token is still saved"() {
		let answer, first = true;
		const asked = new Promise((got) => { answer = got; });
		// The start gets a token that has run out again; the compaction's refresh stays unanswered.
		const gateway = createServer((req, res) => { req.resume(); req.on("end", () => {
			if (!first) return answer(res);
			first = false;
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ access_token: "old", refresh_token: "old-refresh", expires_in: 1 }));
		}); });
		await new Promise((ok) => gateway.listen(0, "127.0.0.1", ok));
		const url = `http://127.0.0.1:${gateway.address().port}`;
		const said = (id, parentId, role, text) => JSON.stringify({ type: "message", id, parentId, timestamp: "2026-01-01T00:00:00.000Z", message: { role, content: [{ type: "text", text }], timestamp: 1, ...(role === "assistant" ? { api: "anthropic-messages", provider: "radius", model: "m", stopReason: "stop", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } : {}) } });
		const at = setup({
			".pi-blood/auth.json": { radius: { type: "oauth", access: "old", refresh: "old-refresh", expires: 0 } },
			".pi-blood/radius-models.json": { source: url, checkedAt: Date.now(), baseUrl: `${url}/v1`, models: [{ id: "m", name: "m", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 100 }] },
			".pi-blood/settings.json": { compaction: { keepRecentTokens: 1 } },
		});
		writeFileSync(join(at.home, "old.jsonl"), [JSON.stringify({ type: "session", version: 3, id: "s", timestamp: "2026-01-01T00:00:00.000Z", cwd: at.cwd }), said("u1", null, "user", "one"), said("a1", "u1", "assistant", "two"), said("u2", "a1", "user", "three"), said("a2", "u2", "assistant", "four")].join("\n") + "\n");
		const child = start(at, ["--mode", "rpc", "--session", join(at.home, "old.jsonl"), "--model", "radius/m"], { PI_RADIUS_GATEWAY: url, PI_OFFLINE: "" });
		const lines = [];
		let held = "";
		child.stdout.on("data", (d) => { held += d; const all = held.split("\n"); held = all.pop(); for (const l of all) lines.push(JSON.parse(l)); });
		const until = async (test) => { const end = Date.now() + 15000; for (;;) { const hit = lines.find(test); if (hit) return hit; assert.ok(Date.now() < end, "timed out: " + JSON.stringify(lines.slice(-3))); await new Promise((r) => setTimeout(r, 20)); } };
		child.stdin.write(JSON.stringify({ id: "1", type: "compact" }) + "\n");
		const token = await asked;
		child.stdin.write(JSON.stringify({ id: "2", type: "abort" }) + "\n");
		assert.equal((await until((l) => l.type === "compaction_end")).aborted, true);
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		// pi has left; the refresh it started still ends and saves.
		token.writeHead(200, { "content-type": "application/json" });
		token.end(JSON.stringify({ access_token: "new", refresh_token: "new-refresh", expires_in: 3600 }));
		const saved = () => JSON.parse(readFileSync(join(at.dir, "auth.json"), "utf8")).radius.refresh;
		for (const end = Date.now() + 10000; saved() !== "new-refresh" && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
		assert.equal(saved(), "new-refresh");
		gateway.close();
		gateway.closeAllConnections();
	},
	async "rpc: the start does not wait for the refresh of a token that ran out"() {
		const held = [];
		const gateway = createServer((req, res) => { req.resume(); held.push(res); });
		await new Promise((ok) => gateway.listen(0, "127.0.0.1", ok));
		const url = `http://127.0.0.1:${gateway.address().port}`;
		const at = setup({
			".pi-blood/auth.json": { radius: { type: "oauth", access: "old", refresh: "old-refresh", expires: 0 } },
			".pi-blood/radius-models.json": { source: url, checkedAt: Date.now(), baseUrl: `${url}/v1`, models: [{ id: "m", name: "m", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 100 }] },
		});
		const child = start(at, ["--mode", "rpc", "--model", "radius/m"], { PI_RADIUS_GATEWAY: url, PI_OFFLINE: "1" });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stdin.write(JSON.stringify({ id: "1", type: "get_state" }) + "\n");
		for (const end = Date.now() + 10000 * SLOW; !out.includes('"command":"get_state"') && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
		assert.ok(out.includes('"command":"get_state"'), out);
		assert.equal(held.length, 0);
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		gateway.close();
		gateway.closeAllConnections();
	},
	async "rpc: abort ends a wait for the token refresh of an extension's provider, and the new token is still saved"() {
		let answer;
		const asked = new Promise((got) => { answer = got; });
		const server = createServer((req, res) => { req.resume(); answer(res); });
		await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
		const url = `http://127.0.0.1:${server.address().port}`;
		const at = setup({
			".pi-blood/auth.json": { acme: { type: "oauth", access: "old", refresh: "old-refresh", expires: 0, apiKey: "old" } },
			".pi-blood/extensions/acme.js": `export default (pi) => { pi.registerProvider("acme", { baseUrl: "${url}/v1", api: "openai-completions", models: [{ id: "m", name: "m", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 100 }], oauth: { name: "Acme", login: async () => ({}), getApiKey: (c) => c.access, refreshToken: async (c) => { const got = JSON.parse((await pi.fetch("${url}/token")).body); return { ...c, access: got.access, refresh: got.refresh, expires: Date.now() + 3600000 }; } } }); };`,
		});
		const child = start(at, ["--mode", "rpc", "--model", "acme/m"], { PI_OFFLINE: "1" });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		const until = async (text) => { for (const end = Date.now() + 15000 * SLOW; !out.includes(text); ) { assert.ok(Date.now() < end, "timed out: " + out.slice(-2000)); await new Promise((r) => setTimeout(r, 20)); } };
		child.stdin.write(JSON.stringify({ id: "1", type: "prompt", message: "hi" }) + "\n");
		const token = await asked;
		child.stdin.write(JSON.stringify({ id: "2", type: "abort" }) + "\n");
		await until('"type":"agent_settled"');
		assert.ok(out.includes('"stopReason":"aborted"'), out.slice(-2000));
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		token.writeHead(200, { "content-type": "application/json" });
		token.end(JSON.stringify({ access: "new", refresh: "new-refresh" }));
		const saved = () => JSON.parse(readFileSync(join(at.dir, "auth.json"), "utf8")).acme.refresh;
		for (const end = Date.now() + 10000 * SLOW; saved() !== "new-refresh" && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
		assert.equal(saved(), "new-refresh");
		server.close();
		server.closeAllConnections();
	},
	async "extensions: every upstream event fires with upstream's fields"() {
		const names = ["project_trust", "resources_discover", "mcp_servers_change", "session_start", "session_info_changed", "session_before_switch", "session_before_fork", "session_before_compact", "session_compact", "session_compact_failed", "session_shutdown", "session_before_tree", "session_tree", "context", "context_with_system", "before_provider_request", "before_provider_headers", "after_provider_response", "provider_stream_event", "before_agent_start", "agent_start", "agent_end", "agent_before_settle", "agent_settled", "ui_prompt_start", "ui_prompt_end", "turn_start", "turn_end", "message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_update", "tool_execution_end", "model_select", "thinking_level_select", "user_bash", "input", "tool_call", "tool_result"];
		const at = setup({ ".pi-blood/extensions/ev.js": `export default (pi) => {
  for (const name of ${JSON.stringify(names)}) pi.on(name, (e) => { console.log("EV " + JSON.stringify([name, Object.keys(e).filter((k) => e[k] !== undefined).sort()])); });
  pi.registerCommand("ask", { handler: async (args, ctx) => { await ctx.ui.confirm("Sure?", "really"); pi.registerMcpServer("gone", { command: "true" }); pi.unregisterMcpServer("gone"); } });
  pi.registerCommand("jump", { handler: async (args, ctx) => ctx.navigateTree(ctx.sessionManager.getEntries()[0].id) });
  pi.registerCommand("again", { handler: async (args, ctx) => ctx.reload() });
}`, "work/.pi-blood/settings.json": {}, ".pi-blood/settings.json": { compaction: { keepRecentTokens: 1 } } });
		plays({ calls: [["bash", { command: "echo hi; sleep 0.5; echo there" }]] }, { text: "done" }, { text: "summary" }, { text: "summary" }, { text: "summary" });
		const child = start(at, ["--mode", "rpc", ...M]);
		const lines = [];
		let held = "";
		child.stdout.on("data", (d) => { held += d; const all = held.split("\n"); held = all.pop(); for (const l of all) lines.push(JSON.parse(l)); });
		const until = async (test) => { const end = Date.now() + 10000 * SLOW; for (;;) { const hit = lines.find(test); if (hit) return hit; assert.ok(Date.now() < end, "timed out: " + JSON.stringify(lines.slice(-4))); await new Promise((r) => setTimeout(r, 20)); } };
		let n = 0;
		const send = async (m) => { const id = String(++n); child.stdin.write(JSON.stringify({ id, ...m }) + "\n"); return until((l) => l.id === id && l.type === "response"); };
		await send({ type: "prompt", message: "go" });
		await until((l) => l.type === "agent_settled");
		child.stdin.write(JSON.stringify({ type: "prompt", message: "/ask" }) + "\n");
		const asked = await until((l) => l.type === "extension_ui_request" && l.method === "confirm");
		child.stdin.write(JSON.stringify({ type: "extension_ui_response", id: asked.id, confirmed: true }) + "\n");
		await send({ type: "set_thinking_level", level: "high" });
		await send({ type: "set_model", provider: "anthropic", modelId: "claude-sonnet-5-6" });
		await send({ type: "set_session_name", name: "named" });
		await send({ type: "bash", command: "true" });
		await send({ type: "compact" });
		await send({ type: "compact" });
		await send({ type: "prompt", message: "/jump" });
		const file = (await send({ type: "get_state" })).data.sessionFile;
		const fork = (await send({ type: "get_fork_messages" })).data.messages;
		await send({ type: "fork", entryId: fork[0].entryId });
		await send({ type: "new_session" });
		await send({ type: "switch_session", sessionPath: file });
		await send({ type: "prompt", message: "/again" });
		await send({ type: "get_state" });
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		const seenEvents = new Map();
		for (const l of lines) {
			const at = JSON.stringify(l).indexOf("EV ");
			const text = at < 0 ? undefined : (l.message ?? l.text ?? "");
			if (typeof text === "string" && text.startsWith("EV ")) { const [name, keys] = JSON.parse(text.slice(3)); seenEvents.set(name, new Set([...(seenEvents.get(name) ?? []), ...keys])); }
		}
		// The members types.ts requires of each event, besides `type`.
		const fields = {
			project_trust: "cwd", resources_discover: "cwd reason", mcp_servers_change: "servers", session_start: "reason previousSessionFile",
			session_info_changed: "name", session_before_switch: "reason targetSessionFile", session_before_fork: "entryId position",
			session_before_compact: "preparation branchEntries reason willRetry signal", session_compact: "compactionEntry fromExtension reason willRetry",
			session_compact_failed: "reason errorMessage aborted willRetry fromExtension", session_shutdown: "reason targetSessionFile",
			session_before_tree: "preparation signal", session_tree: "newLeafId oldLeafId", context: "messages", context_with_system: "messages",
			before_provider_request: "payload", before_provider_headers: "headers", after_provider_response: "status headers",
			provider_stream_event: "provider api model data", before_agent_start: "messageType prompt systemPrompt systemPromptOptions",
			agent_start: "", agent_end: "messages", agent_before_settle: "outcome entries continue context", agent_settled: "aborted",
			ui_prompt_start: "reason kind title", ui_prompt_end: "reason kind title", turn_start: "turnIndex timestamp",
			turn_end: "turnIndex message toolResults messageEntryId toolResultEntryIds outcome entries continue context",
			message_start: "message", message_update: "message assistantMessageEvent", message_end: "message",
			tool_execution_start: "toolCallId toolName args", tool_execution_update: "toolCallId toolName args partialResult",
			tool_execution_end: "toolCallId toolName result isError durationMs", model_select: "model previousModel source",
			thinking_level_select: "level previousLevel", user_bash: "command excludeFromContext cwd", input: "text source",
			tool_call: "toolCallId toolName input", tool_result: "toolCallId toolName input content isError",
		};
		assert.deepEqual(Object.keys(fields).sort(), [...names].sort());
		for (const [name, want] of Object.entries(fields)) {
			assert.ok(seenEvents.has(name), name + " never fired");
			assert.deepEqual((want ? want.split(" ") : []).filter((k) => !seenEvents.get(name).has(k)), [], name);
		}
	},
	async "extensions: executeTool hands over updates while a tool runs, and its signal stops only that call"() {
		const dir = mkdtempSync(join(tmpdir(), "pi-meet-"));
		homes.push(dir);
		const web = createServer((req, res) => {
			let body = "";
			req.on("data", (d) => (body += d)).on("end", async () => {
				if (req.method !== "POST") return res.writeHead(405).end();
				const m = JSON.parse(body);
				if (m.id === undefined) return res.writeHead(202).end();
				res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(await serve(m, dir)));
			});
		});
		await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
		const at = setup({
			".pi-blood/mcp.json": { mcpServers: {
				s1: { command: process.execPath, args: [join(root, "test/meet-server.mjs"), dir], exposure: "direct" },
				w1: { url: `http://127.0.0.1:${web.address().port}/mcp`, exposure: "direct" },
			} },
			".pi-blood/extensions/stop.js": `const dir = ${JSON.stringify(dir)};
export default (pi) => {
  pi.registerTool({ name: "hang", description: "hang", parameters: { type: "object" }, execute: (id, args, signal, onUpdate) => new Promise((done, fail) => {
    signal.addEventListener("abort", () => fail(new Error("hang heard it")));
    onUpdate("hanging");
  }) });
  pi.registerTool({ name: "outer", description: "outer", parameters: { type: "object" }, execute: async (_id, _args, signal, _onUpdate, ctx) => {
    const out = {};
    // Stops when the call says something; nothing but the stop ends it.
    const said = async (name, args) => {
      const c = new AbortController();
      const r = await ctx.executeTool(name, args, { signal: c.signal, onUpdate: (u) => { if (u.content[0]?.text) { out[name + " said"] = u.content[0].text.trim(); c.abort(); } } });
      out[name] = [r.isError, r.result.content[0].text];
    };
    // Stops when the server has started on the call.
    const begun = async (name) => {
      const c = new AbortController(), me = name.replace(/\\W/g, "");
      const r = ctx.executeTool(name, { me, others: ["never"] }, { signal: c.signal });
      await pi.exec("while [ ! -f " + dir + "/" + me + " ]; do sleep 0.02; done");
      c.abort();
      const got = await r;
      out[name] = [got.isError, got.result.content[0].text];
    };
    await said("bash", { command: "echo first; while [ ! -f " + dir + "/never ]; do sleep 0.05; done" });
    await said("hang", {});
    const kept = ctx.executeTool("bash", { command: "while [ ! -f " + dir + "/free ]; do sleep 0.05; done; echo kept" });
    await begun("mcp__s1__meet");
    await begun("mcp__w1__meet");
    await pi.exec(": > " + dir + "/free");
    out.kept = (await kept).result.content[0].text.trim();
    out.after = (await ctx.executeTool("mcp__s1__meet", { me: "after", others: [] })).result.content[0].text;
    out.run = signal.aborted;
    return JSON.stringify(out);
  } });
};` });
		plays({ calls: [["outer", {}]] }, { text: "done" });
		try {
			const r = await run(at, ["-p", ...M, "go"]);
			assert.equal(r.code, 0, r.err);
			const got = JSON.parse(lastResult()[0]);
			assert.equal(got["bash said"], "first");
			assert.equal(got["hang said"], "hanging");
			for (const name of ["bash", "hang", "mcp__s1__meet", "mcp__w1__meet"]) {
				assert.equal(got[name][0], true, name + ": " + got[name][1]);
				assert.doesNotMatch(got[name][1], /alone|met /, name);
			}
			assert.match(got.hang[1], /hang heard it/);
			assert.deepEqual([got.kept, got.after, got.run], ["kept", "met after", false]);
		} finally { web.close(); web.closeAllConnections(); }
	},
	async "extensions: every documented pi and ctx member is defined"() {
		// The names docs/extensions.md of upstream uses.
		const documented = {
			pi: "appendEntry appendUsage events exec getActiveTools getAllTools getCommands getFlag getMcpServers getPendingNamespaces getSessionName getSettings getThinkingLevel on registerCommand registerEntryRenderer registerFlag registerMarkdownTransformer registerMcpServer registerMessageRenderer registerPendingNamespace registerProvider registerShortcut registerTool registerToolRenderer registerVirtualModel sendMessage sendUserMessage setActiveTools setLabel setModel setSessionName setThinkingLevel unregisterMcpServer unregisterProvider unregisterVirtualModel events.emit events.on",
			event: "abort compact cwd getContextUsage getSystemPrompt hasPendingMessages hasUI isIdle isProjectTrusted mode model modelRegistry scopedModels sessionManager shutdown signal thinkingLevel ui modelRegistry.find modelRegistry.getAvailable modelRegistry.getProvider modelRegistry.streamSimple sessionManager.buildContextEntries sessionManager.getBranch sessionManager.getEntries sessionManager.getLabel sessionManager.getLeafId sessionManager.getSessionFile sessionManager.getSessionId ui.addAutocompleteProvider ui.confirm ui.custom ui.editor ui.getAllThemes ui.getEditorComponent ui.getEditorText ui.getTheme ui.getToolsExpanded ui.input ui.notify ui.onTerminalInput ui.pasteToEditor ui.select ui.setEditorComponent ui.setEditorText ui.setFooter ui.setHeader ui.setHiddenThinkingLabel ui.setStatus ui.setTheme ui.setTitle ui.setToolsExpanded ui.setWidget ui.setWorkingIndicator ui.setWorkingMessage ui.setWorkingVisible ui.theme",
			command: "fork getSystemPromptOptions navigateTree newSession reload switchSession waitForIdle",
			tool: "executeTool tools",
		};
		// Left out, each with its reason. `pi.extensions` is a key of package.json, not a member;
		// `ctx.sendUserMessage` is only in the context of `withSession`, which the case below it runs.
		const except = [];
		// `ctx.signal` and `ctx.model` may be undefined, as upstream's: being there is what is asked.
		const may = ["signal", "model", "thinkingLevel"];
		const at = setup({ ".pi-blood/extensions/probe.js": `const documented = ${JSON.stringify(documented)}, may = ${JSON.stringify(may)};
export default (pi) => {
  const missing = (where, root) => documented[where].split(" ").filter((path) => {
    const keys = path.split("."), last = keys.pop(), holder = keys.reduce((o, k) => o?.[k], root);
    return may.includes(path) ? !(holder && last in holder) : holder?.[last] === undefined;
  }).map((path) => where + ":" + path);
  let found = missing("pi", pi);
  pi.on("session_start", (e, ctx) => { found.push(...missing("event", ctx)); });
  pi.registerTool({ name: "probe", description: "probe", parameters: { type: "object" }, execute: async (_id, args, _signal, _onUpdate, ctx) => JSON.stringify([...found, ...missing("event", ctx), ...missing("tool", ctx)]) });
  pi.registerCommand("probe", { handler: async (args, ctx) => JSON.stringify([...missing("event", ctx), ...missing("command", ctx)]) });
  pi.registerCommand("replace", { handler: async (args, ctx) => { await ctx.newSession({ withSession: async (next) => next.ui.notify("replaced " + typeof next.sendUserMessage + " " + typeof next.sendMessage) }); } });
}` });
		plays({ calls: [["probe", {}]] }, { text: "done" });
		const printed = await run(at, ["-p", ...M, "go"]);
		assert.equal(printed.code, 0, printed.err);
		assert.deepEqual(JSON.parse(lastResult()[0]).filter((m) => !except.includes(m)), []);
		const command = await run(at, ["-p", ...M, "/probe"]);
		assert.equal(command.out.trim(), "[]", command.err);
		const replaced = await run(at, ["--mode", "rpc", ...M], { input: '{"type":"prompt","message":"/replace"}\n' });
		assert.match(replaced.out, /replaced function function/, replaced.err);
	},
	async "extensions: a notice shows while the tool that follows it still runs, in RPC and in the terminal"() {
		const files = () => ({ ".pi-blood/extensions/n.js": `export default (pi) => pi.on("tool_call", (e, ctx) => {
  ctx.ui.notify("PLAIN-NOTICE");
  pi.notify("OWN-NOTICE");
  ctx.ui.notify("BAD-NOTICE", "error");
});` });
		// The tool ends only when the client says it saw the notices.
		const wait = () => plays({ calls: [["bash", { command: "while [ ! -f go ]; do sleep 0.1; done; echo OVER" }]] }, { text: "ENDED" });

		let at = setup(files());
		wait();
		const rpc = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		rpc.stdout.on("data", (d) => (out += d));
		rpc.stdin.write('{"type":"prompt","message":"go"}\n');
		await until(() => out.includes("BAD-NOTICE"), () => out.slice(-2000));
		assert.doesNotMatch(out, /tool_execution_end/);
		writeFileSync(join(at.cwd, "go"), "");
		await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-2000));
		rpc.stdin.end();
		await new Promise((ok) => rpc.on("close", ok));
		const told = out.trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.method === "notify" || l.type === "extension_notice");
		assert.deepEqual(told.map((l) => [l.method ?? l.type, l.message ?? l.text, l.notifyType]), [["notify", "PLAIN-NOTICE", undefined], ["extension_notice", "OWN-NOTICE", undefined], ["notify", "BAD-NOTICE", "error"]]);

		at = setup(files());
		wait();
		const child = spawn("python3", ["-I", "-u", join(root, "test/tui.py"), base, at.home, "go\\r", ...Array(20).fill(["@0.5", "?"]).flat(), "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => {
			s += d;
			if (s.includes("BAD-NOTICE")) writeFileSync(join(at.cwd, "go"), "");
		});
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /Error: BAD-NOTICE[\s\S]*ENDED/, s);
		assert.match(s, /OWN-NOTICE/, s);
	},
	async "extensions: a handler that runs while a reply streams shows its notice before the reply ends"() {
		const at = setup({ ".pi-blood/extensions/n.js": `export default (pi) => {
  let told = false;
  pi.on("message_update", (e, ctx) => { if (!told) ctx.ui.notify("STREAM-NOTICE", "warning"); told = true; });
};` });
		// The reply never ends by itself.
		plays({ hang: true });
		const rpc = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		rpc.stdout.on("data", (d) => (out += d));
		rpc.stdin.write('{"type":"prompt","message":"go"}\n');
		await until(() => out.includes("STREAM-NOTICE"), () => out.slice(-2000));
		assert.doesNotMatch(out, /"type":"agent_end"/);
		rpc.stdin.write('{"type":"abort"}\n');
		await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-2000));
		rpc.stdin.end();
		await new Promise((ok) => rpc.on("close", ok));
		assert.equal(out.split("STREAM-NOTICE").length, 2);
	},
	async "extensions: handlers compose as docs/extensions.md of upstream says"() {
		const at = setup({
			".pi-blood/extensions/a.js": `export default (pi) => {
  const say = (ctx, ...x) => ctx.ui.notify("P " + JSON.stringify(x));
  pi.on("input", (e) => e.text.startsWith("?q ") ? { action: "transform", text: "Brief: " + e.text.slice(3) } : e.text === "ping" ? { action: "handled" } : undefined);
  pi.on("input", (e, ctx) => say(ctx, "input", e.text, e.source));
  pi.on("before_agent_start", (e) => ({ message: { customType: "note", content: "INJECTED " + e.messageType, display: true }, systemPrompt: e.systemPrompt + "\\nFIRST" }));
  pi.on("before_agent_start", (e, ctx) => { say(ctx, "chained", e.systemPrompt.endsWith("FIRST"), ctx.getSystemPrompt().endsWith("FIRST")); return { systemPrompt: e.systemPrompt + "\\nSECOND" }; });
  pi.on("tool_call", (e, ctx) => { if (e.input.command === "one") e.input.command = "echo two"; say(ctx, "signal", typeof ctx.signal?.aborted); });
  pi.on("tool_call", (e) => e.input.command.includes("danger") ? { block: true, reason: "not that" } : undefined);
  pi.on("tool_result", (e) => e.isError ? undefined : { content: [{ type: "text", text: "A:" + e.content[0].text.trim() }] });
  pi.on("tool_result", (e) => ({ details: { seen: e.content[0].text } }));
  pi.on("tool_result", (e, ctx) => say(ctx, "result", e.content[0].text, e.details, e.isError));
  pi.on("session_before_switch", (e, ctx) => { say(ctx, "switch", e.reason); return { cancel: true }; });
  pi.registerCommand("where", { handler: async (args, ctx) => say(ctx, "where", ctx.mode, ctx.hasUI, ctx.isIdle(), ctx.signal === undefined, ctx.hasPendingMessages()) });
  pi.registerCommand("new", { handler: async () => {} });
  pi.registerCommand("fresh", { handler: async (args, ctx) => say(ctx, "cancelled", await ctx.newSession()) });
};`,
		});
		plays({ calls: [["bash", { command: "one" }], ["bash", { command: "danger" }]] }, { text: "ok" });
		const rpc = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		rpc.stdout.on("data", (d) => (out += d));
		const send = (m) => rpc.stdin.write(JSON.stringify(m) + "\n");
		const answered = async (m, id) => { send({ id, ...m }); await until(() => out.includes(`"id":"${id}"`), () => out.slice(-3000)); };
		await answered({ type: "prompt", message: "ping" }, "p");
		await answered({ type: "prompt", message: "/where" }, "w");
		await answered({ type: "new_session" }, "n");
		send({ type: "prompt", message: "?q go" });
		await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-3000));
		rpc.stdin.end();
		await new Promise((ok) => rpc.on("close", ok));
		const lines = out.trim().split("\n").map((l) => JSON.parse(l));
		const told = lines.filter((l) => l.method === "notify" && l.message.startsWith("P ")).map((l) => JSON.parse(l.message.slice(2)));
		const of = (name) => told.filter((t) => t[0] === name).map((t) => t.slice(1));
		assert.deepEqual(of("input"), [["Brief: go", "rpc"]], out);
		assert.deepEqual(of("where"), [["rpc", true, true, true, false]], out);
		assert.deepEqual(of("switch"), [["new"]], out);
		assert.equal(lines.find((l) => l.id === "n").data.cancelled, true);
		assert.deepEqual(of("chained"), [[true, true]]);
		assert.deepEqual(of("signal"), [["boolean"], ["boolean"]]);
		assert.deepEqual(of("result")[0], ["A:two", { seen: "A:two" }, false], out);
		assert.equal(of("result").length, 1, "a blocked call has no tool_result");
		const sent = JSON.stringify(seen[0].body);
		assert.match(sent, /FIRST\\nSECOND/);
		assert.match(sent, /INJECTED user/);
		assert.match(JSON.stringify(seen[1].body.messages.at(-1)), /A:two.*not that/);
	},
	async "extensions: an overlay floats over the conversation where its options put it, takes the keys and goes"() {
		const ext = `export default (pi) => pi.registerCommand("float", { handler: async (args, ctx) => {
  const got = await ctx.ui.custom((tui, theme, keys, done) => { let typed = ""; return {
    render: (width) => ["+" + "-".repeat(width - 2) + "+", ("|w" + width + " " + typed).padEnd(width - 1) + "|", "+" + "-".repeat(width - 2) + "+"],
    handleInput: (data, key) => { if (key === "enter") done(typed); else typed += data; },
  }; }, { overlay: true, overlayOptions: { width: 20, anchor: "top-right", margin: 1 } });
  return "got " + got;
} });`;
		for (const tuiMode of ["fullscreen", "regular"]) {
			const at = setup({ ".pi-blood/extensions/o.js": ext, ".pi-blood/settings.json": { tuiMode } });
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@0.5", "/float\\r", "@0.8", "xyz", "@0.5", "?", "\\r", "@0.6", "kept", "@0.4", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			child.stderr.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			const cut = s.indexOf("got xyz"), open = s.slice(0, cut), closed = s.slice(cut);
			assert.ok(cut > 0, tuiMode + s);
			// The screen has 90 columns: 20 of them, one off the right edge.
			assert.match(open, /^.{69}\+-{18}\+/m, tuiMode + s);
			assert.match(open, /^.{69}\|w20 xyz +\|/m, tuiMode + s);
			assert.match(open, /──{40}/, "the editor stays under it: " + s);
			assert.doesNotMatch(closed, /\+-{18}\+/, tuiMode + s);
			assert.match(closed, /^kept/m, tuiMode + s);
		}
	},
	async "extensions: an overlay knows the cells it covers and hands the keys to the component it names"() {
		const places = [{ width: 24, anchor: "top-right", margin: 1 }, { width: "50%", anchor: "bottom-center", maxHeight: 2, offsetY: -3 }, { width: 24, row: "25%", col: 7 }, { width: 24, anchor: "left-center", offsetX: 5 }];
		const ext = `export default (pi) => {
  const box = (name, on) => (tui, theme, keys, done) => { let typed = ""; const c = { name,
    render: (width) => [(name + "[" + typed + "]").padEnd(width, "."), "second".padEnd(width, "."), "third".padEnd(width, ".")],
    handleInput: (data, key) => { if (key === "enter") done(typed); else { typed += data; on?.(data); } } }; return c; };
  pi.registerCommand("where", { handler: async (args, ctx) => {
    const all = [];
    for (const overlayOptions of ${JSON.stringify(places)}) {
      let h;
      await ctx.ui.custom(box("BOX", () => all.push(h.getBounds())), { overlay: true, overlayOptions, onHandle: (x) => { h = x; } });
      if (h.getBounds() !== undefined) all.push("still there");
    }
    return "BOUNDS" + JSON.stringify(all) + "END";
  } });
  pi.registerCommand("hand", { handler: async (args, ctx) => {
    let low, high, first;
    const a = ctx.ui.custom((...x) => (low = box("LOW")(...x)), { overlay: true, overlayOptions: { width: 24, anchor: "top-left" } });
    const b = ctx.ui.custom((...x) => box("MID")(...x), { overlay: true, overlayOptions: { width: 24, anchor: "center" } });
    const c = ctx.ui.custom((...x) => box("TOP", () => high.unfocus({ target: low }))(...x), { overlay: true, overlayOptions: { width: 24, anchor: "top-right" }, onHandle: (x) => { high = x; } });
    const got = [await a, await b];
    high.focus();
    return "HANDED " + JSON.stringify([...got, await c]);
  } });
};`;
		for (const tuiMode of ["fullscreen", "regular"]) {
			const at = setup({ ".pi-blood/extensions/o.js": ext, ".pi-blood/settings.json": { tuiMode } });
			const each = places.flatMap(() => ["k", "@0.4", "?", "\r", "@0.4"]);
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@0.5", "/where\r", "@0.6", ...each, "?", "/hand\r", "@0.6", "x", "@0.3", "y", "@0.3", "?", "\r", "@0.3", "z", "\r", "@0.3", "\r", "@0.6", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			child.stderr.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			const told = JSON.parse(/BOUNDS(.*?)END/s.exec(s)?.[1].replace(/\s*\n\s*/g, "") ?? assert.fail(tuiMode + s));
			assert.equal(told.length, places.length, tuiMode + s);
			// Each screen starts with the header, which is row 0.
			const drawn = [...s.matchAll(/^pi-blood v[^]*?(?=^pi-blood v|$(?![^]))/gm)].map((m) => m[0].split("\n")).filter((l) => l.some((x) => x.includes("BOX[k]"))).map((l) => {
				const row = l.findIndex((x) => x.includes("BOX[k]")), col = l[row].indexOf("BOX[k]");
				return { row, col, width: /^BOX\[k\]\.*/.exec(l[row].slice(col))[0].length, height: ["BOX", "second", "third"].filter((w, i) => l[row + i].startsWith(w, col)).length };
			});
			assert.deepEqual(told, drawn, tuiMode + s);
			assert.match(s, /HANDED \["y","z","x"\]/, tuiMode + s);
		}
	},
	async "terminal: a new size is drawn at once, not at the next look at the clock"() {
		const at = setup({ ".pi-blood/settings.json": { quietStartup: true } });
		const driver = `import fcntl, os, pty, select, struct, sys, termios, time
pid, fd = pty.fork()
if pid == 0:
    os.chdir(sys.argv[2]); os.execvp(sys.argv[1], ["pi", "--no-session"])
size = lambda c: fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 30, c, 0, 0))
def quiet(s):
    while select.select([fd], [], [], s)[0]: os.read(fd, 65536)
size(90); quiet(1.5)
took = []
for i in range(9):
    began = time.monotonic(); size(80 + i)
    if not select.select([fd], [], [], 3)[0]: break
    took.append(time.monotonic() - began); quiet(0.13 + i * 0.05)
os.kill(pid, 9); os.close(fd); os.waitpid(pid, 0)
print(len(took), sorted(took)[len(took) // 2])`;
		const child = spawn("python3", ["-I", "-c", driver, pi, join(at.home, "work")], { env: { ...process.env, HOME: at.home, TERM: "xterm-256color" } });
		let out = "";
		child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
		await new Promise((ok) => child.on("close", ok));
		const [count, middle] = out.trim().split(" ").map(Number);
		assert.equal(count, 9, out);
		// The clock alone takes a quarter of a second in the middle.
		assert.ok(middle < 0.1, out);
	},
	async "terminal: keys typed while pi starts reach the editor, and an idle screen writes nothing"() {
		const at = setup({ ".pi-blood/settings.json": { quietStartup: true } });
		const driver = `import fcntl, os, pty, select, signal, struct, sys, termios, time
pid, fd = pty.fork()
if pid == 0:
    os.chdir(sys.argv[2]); os.execvp(sys.argv[1], ["pi", "--no-session"])
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 90, 0, 0))
raw, late, end = b"", 0, time.time() + 4
os.write(fd, b"early^")
while time.time() < end:
    if select.select([fd], [], [], 0.02)[0]:
        got = os.read(fd, 65536); raw += got
        if time.time() > end - 1.5: late += len(got)
os.kill(pid, signal.SIGKILL); os.close(fd); os.waitpid(pid, 0)
print("early", b"early^" in raw.partition(b"\\x1b[")[2], "late", late)`;
		const child = spawn("python3", ["-I", "-c", driver, pi, at.cwd], { env: { ...process.env, HOME: at.home, PI_BLOOD_DIR: at.dir, ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: base, PI_OFFLINE: "1", TERM: "xterm-256color" } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.equal(s.trim(), "early True late 0");
	},
	async "help: every flag that works is listed, with the flags of extensions, and no session is left"() {
		const at = setup({ ".pi-blood/extensions/f.js": `export default (pi) => { pi.registerFlag("planx", { type: "boolean", description: "Start in planx" }); pi.registerFlag("level", { type: "string", description: "How much" }); }` });
		const r = await run(at, ["--help"]);
		assert.equal(r.code, 0, r.err);
		for (const flag of ["--theme", "--use-theme", "--no-themes", "--tui-mode", "--offline", "--export"]) assert.match(r.out, new RegExp("^  " + flag + "\\b", "m"));
		assert.match(r.out, /^  --planx +Start in planx$/m);
		assert.match(r.out, /^  --level <value> +How much$/m);
		assert.ok(!existsSync(join(at.dir, "sessions")) || !readdirSync(join(at.dir, "sessions"), { recursive: true }).some((f) => f.endsWith(".jsonl")));
	},
	async "extensions: applyCompletion decides the text, setup's appenders give ids, and getAll has models without a key"() {
		const at = setup({ ".pi-blood/extensions/a.js": `export default (pi) => {
  pi.on("session_start", (e, ctx) => ctx.ui.addAutocompleteProvider((current) => ({ triggerCharacters: ["#"],
    async getSuggestions(lines, line, col, options) {
      const found = /#(\\w*)$/.exec(lines[line].slice(0, col));
      return found ? { prefix: "#" + found[1], items: [{ value: "#42", label: "#42" }] } : current.getSuggestions(lines, line, col, options);
    },
    applyCompletion(lines, line, col, item, prefix) {
      if (!prefix.startsWith("#")) return current.applyCompletion(lines, line, col, item, prefix);
      const head = lines[line].slice(0, col - prefix.length) + "<é " + item.value + ">";
      return { lines: [head + lines[line].slice(col)], cursorLine: 0, cursorCol: head.length };
    } })));
  pi.registerCommand("fresh", { handler: async (args, ctx) => {
    let first, seen;
    await ctx.newSession({ setup: async (s) => { first = s.appendCustomEntry("mark", 1); s.appendSessionInfo("n"); }, withSession: async (n) => { seen = n.sessionManager.getEntries().find((e) => e.customType === "mark")?.id; } });
    return "ids " + (/^[0-9a-f]{8}$/.test(first) && first === seen);
  } });
  pi.registerCommand("models", { handler: async (args, ctx) => {
    const all = ctx.modelRegistry.getAll(), ready = ctx.modelRegistry.getAvailable(), groq = all.find((m) => m.provider === "groq");
    return ["more", all.length > ready.length, !ready.includes(groq), !!ctx.modelRegistry.find("groq", groq.id), await pi.setModel(groq)].join(" ");
  } });
};` });
		const r = await run(at, ["--mode", "rpc", ...M], { input: ["/fresh", "/models"].map((message) => JSON.stringify({ type: "prompt", message })).join("\n") + "\n" });
		assert.match(r.out, /"text":"ids true"/, r.out);
		assert.match(r.out, /"text":"more true true true false"/, r.out);
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@0.8", "see #4", "@0.6", "\\r", "@0.3", "!", "@0.4", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /^see <é #42>!/m, s);
	},
	async "extensions: a tool that only waits for its signal runs until the user stops it"() {
		const at = setup({ ".pi-blood/extensions/w.js": `export default (pi) => pi.registerTool({ name: "wait", description: "Waits", parameters: { type: "object" },
  execute: (id, params, signal) => new Promise((ok) => signal.addEventListener("abort", () => { pi.notify("heard the stop"); ok({ content: [{ type: "text", text: "stopped" }] }); })) });` });
		plays({ calls: [["wait", {}]] }, { text: "done" });
		const child = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stdin.write('{"type":"prompt","message":"go"}\n');
		await until(() => out.includes("tool_execution_start"), () => out.slice(-2000));
		await new Promise((ok) => setTimeout(ok, 400));
		assert.ok(!out.includes("tool_execution_end"), out.slice(-2000));
		child.stdin.write('{"type":"abort"}\n');
		await until(() => out.includes('"type":"agent_settled"'), () => out.slice(-2000));
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		assert.match(out, /heard the stop/);
		assert.doesNotMatch(out, /can never settle/);
	},
	async "extensions: switchSession within the project goes on in the handler; to another project it ends there, without an error"() {
		const at = setup({ ".pi-blood/extensions/go.js": `export default (pi) => {
  pi.registerCommand("go", { handler: async (args, ctx) => { const r = await ctx.switchSession(args, { withSession: async (n) => n.ui.notify("with") }); return "after " + r.cancelled; } });
  pi.registerCommand("where", { handler: async (args, ctx) => "where " + ctx.cwd.split("/").pop() });
};` });
		mkdirSync(join(at.home, "other"));
		for (const [cwd, went] of [[at.cwd, true], [join(at.home, "other"), false]]) {
			const file = join(at.home, "past-" + went + ".jsonl"), timestamp = "2026-01-01T00:00:00.000Z";
			writeFileSync(file, [{ type: "session", version: 3, id: "past" + went, timestamp, cwd: realpathSync(cwd) }, { type: "message", id: "u1", parentId: null, timestamp, message: { role: "user", content: "hi", timestamp: 1 } }].map((x) => JSON.stringify(x)).join("\n") + "\n");
			const r = await run(at, ["--mode", "rpc", ...M], { input: [`/go ${file}`, "/where"].map((message) => JSON.stringify({ type: "prompt", message })).join("\n") + "\n" });
			const results = r.out.trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.type === "command_result");
			assert.deepEqual(results.map((x) => [x.text, x.isError]), [[went ? "after false" : "", false], ["where " + basename(cwd), false]], r.out + r.err);
			assert.equal(/"with"/.test(r.out), went, r.out);
		}
	},
	async "extensions: newSession's setup writes what withSession then finds, and compact hands its result over"() {
		const at = setup({ ".pi-blood/settings.json": { compaction: { keepRecentTokens: 1 } }, ".pi-blood/extensions/fresh.js": `export default (pi) => {
  pi.registerCommand("fresh", { handler: async (args, ctx) => { await ctx.newSession({
  setup: async (sm) => { sm.appendMessage({ role: "user", content: [{ type: "text", text: "carried over" }], timestamp: 1 }); sm.appendMessage({ role: "assistant", content: [{ type: "text", text: "noted" }], stopReason: "stop", timestamp: 2 }); sm.appendMessage({ role: "user", content: [{ type: "text", text: "and more" }], timestamp: 3 }); },
  withSession: async (next) => { next.ui.notify("found " + next.sessionManager.getEntries().map((e) => e.message?.content?.[0]?.text).filter(Boolean).join()); next.compact({ onComplete: (result) => next.ui.notify("done " + result.summary) }); },
}); } });
  pi.on("session_before_compact", () => ({ compaction: { summary: "short", firstKeptEntryId: null, tokensBefore: 7 } }));
}` });
		plays();
		const rpc = await run(at, ["--mode", "rpc", ...M], { input: '{"type":"prompt","message":"/fresh"}\n' });
		assert.match(rpc.out, /found carried over,noted,and more/, rpc.out);
		assert.match(rpc.out, /done short/, rpc.out);
	},
	async "extensions: a message an extension sends reaches the model as it was, in every mode"() {
		const files = () => ({ ".pi-blood/extensions/say.js": `export default (pi) => {
  let followed = false;
  pi.on("tool_call", () => { if (!followed) pi.sendUserMessage("/follow me", { deliverAs: "followUp" }); followed = true; });
  pi.registerCommand("send", { handler: async () => { pi.sendUserMessage("/sent as is"); } });
}` });
		const user = (body) => body.messages.filter((m) => m.role === "user").map((m) => said(m));
		const check = (at, mode, screen = "") => {
			const asked = JSON.stringify(seen.map((s) => s.body));
			assert.doesNotMatch(asked, /\\u000e|\\u0001/, mode);
			assert.doesNotMatch(screen, /[\x0e\x01]/, mode);
			const sessions = join(at.dir, "sessions");
			const kept = readdirSync(sessions, { recursive: true }).filter((f) => f.endsWith(".jsonl")).map((f) => readFileSync(join(sessions, f), "utf8")).join("");
			assert.match(kept, /\/sent as is/, mode);
			assert.doesNotMatch(kept, /\\u000e|\\u0001/, mode);
			// The command's message starts a run; the follow-up it sends arrives once, after the reply.
			assert.equal(user(seen.at(-1).body).filter((t) => t === "/follow me").length, 1, mode);
			assert.ok(user(seen.at(-1).body).includes("/sent as is"), mode);
		};
		const turns = () => plays({ calls: [["bash", { command: "true" }]] }, { text: "after the tool" }, { text: "followed up" });

		let at = setup(files());
		turns();
		const printed = await run(at, ["-p", ...M, "/send"]);
		assert.equal(printed.code, 0, printed.err);
		check(at, "print", printed.out);

		at = setup(files());
		turns();
		const child = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stdin.write(JSON.stringify({ id: "1", type: "prompt", message: "/send" }) + "\n");
		for (const end = Date.now() + 10000 * SLOW; !out.includes("followed up") || !out.includes("agent_settled");) { assert.ok(Date.now() < end, out.slice(-500)); await new Promise((ok) => setTimeout(ok, 50)); }
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		assert.doesNotMatch(out, /\\u000e|\\u0001/);
		check(at, "rpc");

		at = setup(files());
		turns();
		const tui = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "?", "/send\\r", "@1.5", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let screen = "";
		tui.stdout.on("data", (d) => (screen += d));
		tui.stderr.on("data", (d) => (screen += d));
		await new Promise((ok) => tui.on("close", ok));
		assert.match(screen, /followed up/);
		assert.match(screen, /\/sent as is/);
		check(at, "terminal", screen);
	},
	async "extension dialogs, user_bash and shutdown over rpc"() {
		const at = setup({ ".pi-blood/extensions/ui.js": `export default (pi) => {
  pi.on("session_start", async (e, ctx) => pi.appendEntry("started", await ctx.ui.input("name?")));
  pi.on("user_bash", (e) => e.command === "secret" ? { result: { output: "not run", exitCode: 0, cancelled: false, truncated: false } } : undefined);
  pi.on("session_shutdown", async (e) => { await pi.exec("echo " + e.reason + " > bye"); });
  pi.registerCommand("ask", { handler: async (args, ctx) => {
    const picked = await ctx.ui.select("Pick", ["a", "b"]);
    const sure = await ctx.ui.confirm("Sure?", "really");
    ctx.ui.setStatus("s", "busy");
    return [picked, sure, ctx.mode, ctx.hasUI].join(" ");
  } });
}` });
		const child = start(at, ["--mode", "rpc", ...M]);
		const lines = [];
		let held = "";
		child.stdout.on("data", (d) => { held += d; const all = held.split("\n"); held = all.pop(); for (const l of all) lines.push(JSON.parse(l)); });
		const until = async (test) => { const end = Date.now() + 10000; for (;;) { const hit = lines.find(test); if (hit) return hit; assert.ok(Date.now() < end, "timed out: " + JSON.stringify(lines.slice(-4))); await new Promise((r) => setTimeout(r, 20)); } };
		const send = (m) => child.stdin.write(JSON.stringify(m) + "\n");
		const answer = async (method, reply) => send({ type: "extension_ui_response", id: (await until((l) => l.type === "extension_ui_request" && l.method === method)).id, ...reply });
		await answer("input", { value: "Ann" });
		send({ id: "1", type: "prompt", message: "/ask" });
		await answer("select", { value: "b" });
		await answer("confirm", { confirmed: true });
		assert.equal((await until((l) => l.type === "command_result")).text, "b true rpc true");
		assert.equal((await until((l) => l.method === "setStatus")).statusText, "busy");
		send({ id: "2", type: "bash", command: "secret" });
		assert.equal((await until((l) => l.id === "2")).data.output, "not run");
		send({ id: "3", type: "get_entries" });
		assert.equal((await until((l) => l.id === "3")).data.entries.find((e) => e.customType === "started").data, "Ann");
		child.stdin.end();
		assert.equal(await new Promise((ok) => child.on("close", ok)), 0);
		assert.equal(readFileSync(join(at.cwd, "bye"), "utf8"), "quit\n");
	},
	async "files, images and search tools"() {
		const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
		const at = setup({ "work/src/a.ts": "let x = 1\nTODO here\n", "work/src/deep/b.ts": "none\n", "work/skip.log": "TODO" , "work/.gitignore": "*.log\n" });
		writeFileSync(join(at.cwd, "p.png"), png);
		mkdirSync(join(at.cwd, ".git"));
		plays({ calls: [["codemode", { code: "return [await tools.grep({ pattern: 'TODO' }), await tools.find({ pattern: '*.ts' }), await tools.find({ pattern: 'src/*.ts' })]" }], ["read", { path: "p.png" }]] }, { text: "ok" });
		await run(at, ["-p", ...M, "@src/a.ts", "look"]);
		assert.match(said(seen[0].body.messages[0]), /<file name=".*a\.ts">\nlet x/);
		const blocks = seen[1].body.messages.at(-1).content;
		assert.deepEqual(JSON.parse(blocks[0].content.split("Output:\n")[1]), ["src/a.ts:2: TODO here", "src/a.ts\nsrc/deep/b.ts", "src/a.ts"]);
		assert.equal(blocks[1].content.at(-1).source.media_type, "image/png");
	},
	async "modes: a mode changes the request that is sent, and leaving it does not"() {
		const modes = { "Anak Magang": { instructions: "Ask before you act.", tools: "plan", model: "anthropic/claude-sonnet-5-6", color: "#ff0000" }, lost: { model: "gateway/cc/claude-opus-5-6", instructions: "kept" } };
		const at = setup({ ".pi-blood/modes.json": modes });
		const tools = (k) => seen[k].body.tools.map((t) => t.name);
		plays({ text: "one" });
		let r = await run(at, ["-p", ...M, "--start-mode", "Anak Magang", "go"]);
		assert.equal(r.code, 0, r.err);
		assert.equal(seen[0].body.model, "claude-sonnet-5-6");
		assert.match(JSON.stringify(seen[0].body.system), /<mode>\\nActive mode: Anak Magang\\n\\nAsk before you act\./);
		assert.ok(tools(0).includes("grep") && !tools(0).includes("edit") && !tools(0).includes("write"));
		plays({ text: "two" }, { text: "three" });
		r = await run(at, ["-p", ...M, "/mode Anak Magang", "go", "/mode off", "again"]);
		assert.equal(r.code, 0, r.err);
		assert.equal(seen[0].body.model, "claude-sonnet-5-6");
		assert.equal(seen[1].body.model, "claude-opus-5-5");
		// The conversation keeps its first prompt; what changed follows it.
		const changed = seen[1].all.filter((m) => m.role === "system").flatMap((m) => m.content);
		const names = (type) => changed.filter((c) => c.type === type).map((c) => c.tool.name ?? c.tool.definition.name);
		assert.deepEqual(names("tool_removal"), ["ls", "grep", "find"]);
		assert.deepEqual(names("tool_addition"), ["edit", "write"]);
		assert.match(changed.find((c) => c.type === "text").text, /mode/);
		plays({ text: "four" });
		r = await run(at, ["-p", ...M, "--start-mode", "lost", "go"]);
		assert.match(r.err, /model gateway\/cc\/claude-opus-5-6 not found/);
		assert.equal(seen[0].body.model, "claude-opus-5-5");
	},
	async "modes: the advisor runs as a read-only subagent on its own model"() {
		const at = setup({ ".pi-blood/modes.json": { advised: { advisorModel: "anthropic/claude-sonnet-5-6" } } });
		plays({ calls: [["advisor", { question: "review the plan" }]] }, { text: "looks fine" }, { text: "done" });
		const r = await run(at, ["-p", ...M, "--start-mode", "advised", "go"]);
		assert.equal(r.code, 0, r.err);
		assert.match(JSON.stringify(seen[0].body.system), /the advisor reads and searches the repo itself/);
		assert.equal(seen[1].body.model, "claude-sonnet-5-6");
		assert.ok(seen[1].body.tools.some((t) => t.name === "read") && !seen[1].body.tools.some((t) => t.name === "edit" || t.name === "bash"));
		assert.equal(seen[2].body.messages.at(-1).content[0].content, '<advisor model="anthropic/claude-sonnet-5-6" via="subagent">\nlooks fine\n</advisor>');
	},
	async "terminal: alt+m cycles modes, and /mode lists and edits them"() {
		const at = setup({ ".pi-blood/modes.json": { review: { instructions: "Review only." } } });
		const tui = async (...steps) => {
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env: { ...process.env, PI: pi } });
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			child.stderr.on("data", (d) => (out += d));
			await new Promise((ok) => child.on("close", ok));
			return out;
		};
		plays({ hang: true });
		let s = await tui("\x1bm", "@0.4", "?", "go\r", "@1", "?", "\x1bm", "@0.3", "?", "\x1b", "@0.4");
		assert.match(s, /Mode "review" active/);
		assert.match(s, /── review standby ─/);
		assert.match(s, /review is working\.\.\. \d+s/);
		assert.match(s, /Finish the current turn before switching modes/);
		assert.match(JSON.stringify(seen[0].body.system), /Active mode: review/);
		s = await tui("/mode\r", "@0.4", "?", "\\x1b[B", "@0.1", " ", "@0.3", "?", "n", "@0.3", "quick one\r", "@0.4", "?", "\x1b", "@0.3", "\x1b", "@0.3", "\x03", "\x03", "@0.3");
		assert.match(s, /Modes[\s\S]*default +built-in · vanilla pi[\s\S]*review +enabled · tools: default/);
		assert.match(s, /review +disabled/);
		assert.match(s, /Edit mode "quick one"/);
		const saved = JSON.parse(readFileSync(join(at.dir, "modes.json"), "utf8"));
		assert.deepEqual(saved, { review: { enabled: false, tools: "default", instructions: "Review only." }, "quick one": { enabled: true, tools: "default" } });
	},
	async "claude-code: a full model name reaches claude unchanged"() {
		const at = setup({ "bin/claude": CLAUDE + `require("fs").appendFileSync("asked", after("--model") + "\\n"); done("hi");\n` });
		chmodSync(join(at.home, "bin/claude"), 0o755);
		const env = { PATH: join(at.home, "bin") + ":" + process.env.PATH };
		const r = await run(at, ["-p", "--model", "claude-code/claude-opus-5-6", "go"], { env });
		assert.equal(r.code, 0, r.err);
		assert.equal(r.out.trim(), "hi");
		assert.match(readFileSync(join(at.cwd, "asked"), "utf8"), /^claude-opus-5-6\n/);
	},
	async "terminal: chat, commands, choosers, steering and stopping"() {
		const tui = async (at, ...steps) => {
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env: { ...process.env, PI: pi } });
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			child.stderr.on("data", (d) => (out += d));
			await new Promise((ok) => child.on("close", ok));
			return out;
		};
		const at = setup({ ".pi-blood/extensions/e.js": "export default (pi) => pi.registerCommand('wave', { description: 'Waves', handler: () => 'waved' })", "work/notes.txt": "NOTE BODY" });
		plays({ text: "**Hello** there", calls: [["bash", { command: "sleep 2.5; echo ran" }]] }, { text: "steered" }, { text: "second" });
		let s = await tui(at, "hi @no", "\\t", "\\r", "@0.4", "also this", "\\r", "@2.8");
		assert.match(s, / hi notes\.txt/);
		assert.match(s, /Hello there\n/);
		assert.match(s, /• Ran bash sleep 2\.5; echo ran ▸/);
		assert.match(s, / also this\n[\s\S]*steered/);
		assert.match(s, /~\/work +anthropic ▪ claude-opus-5-5 ▪ medium/);
		assert.match(s, /can explain its own features[\s\S]*Worked for \d+s/);
		assert.equal(said(seen[0].body.messages[0]), "hi notes.txt");
		assert.equal(said(seen[1].body.messages.at(-1)), "also this");
		s = await tui(at, "/wa", "@0.1");
		assert.match(s, /→ wave +Waves/);
		s = await tui(at, "/wave\\r", "@0.3", "!echo out$((1+1))\\r", "@0.4", "/thinking\\r", "@0.2", "hig\\r", "@0.3");
		assert.match(s, /waved/);
		assert.match(s, /out2/);
		assert.match(s, /Thinking: high/);
		s = await tui(at, "/resume\\r", "@0.4", "\\x1b[B", "@0.1", "\\r", "@0.4", "/tree\\r", "@0.4", "\\r", "@0.3");
		assert.match(s, /steered\n[\s\S]*Resumed session/);
		assert.match(s, /Already at this point/);
		plays({ hang: true });
		s = await tui(at, "go\\r", "@0.5", "\\x1b", "@0.4");
		assert.match(s, /partial[\s\S]*Operation aborted/);
		assert.match(s, /--- alive/);
		plays({ text: "first" }, { hang: true });
		s = await tui(at, "ask\\r", "@0.5", "/tree\\r", "@0.3", "\\x1b[A", "@0.1", "\\r", "@0.3", "\\x1b[B", "@0.1", "\\r", "@0.5", "\\x1b", "@0.5");
		assert.match(said(seen.at(-1).body.messages[0]), /<conversation>/);
		assert.match(s, /Branch summarization cancelled/);
		assert.doesNotMatch(s, /Navigated to selected point/);
		s = await tui(at, "\\x03", "\\x03", "@0.3");
		assert.match(s, /--- exited 0/);
		// The tree opens while the reply streams; choosing an entry stops the reply, then moves there.
		plays({ text: "first" }, { hang: true });
		s = await tui(at, "ask\\r", "@0.5", "again\\r", "@0.5", "/tree\\r", "@0.5", "\\x1b[A", "@0.1", "\\r", "@0.4", "\\r", "@0.8");
		assert.match(s, /Navigated to selected point/);
		// A command of the user runs beside the reply and joins the chat when the reply ends.
		plays({ hang: true });
		s = await tui(at, "go\\r", "@0.5", "!echo side$((1+1))\\r", "@1", "?", "\\x1b", "@0.8");
		assert.match(s, /side2/);
		assert.match(s, /\$ echo side/);
	},
	async "terminal: steering and follow-up queues, and taking them back"() {
		const at = setup({});
		const run = async (...steps) => {
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env: { ...process.env, PI: pi } });
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			child.stderr.on("data", (d) => (out += d));
			await new Promise((ok) => child.on("close", ok));
			return out;
		};
		plays({ calls: [["bash", { command: "sleep 8" }]] }, { text: "steered" }, { text: "followed" });
		let s = await run("start\r", "@0.6", "afterwards\x1b\r", "now\r", "@0.4", "?", "@9");
		assert.match(s, /\n\n › next {3}now\n › later {2}afterwards\n\n/);
		assert.equal(said(seen[1].body.messages.at(-1)), "now");
		assert.equal(said(seen[2].body.messages.at(-1)), "afterwards");
		assert.match(s, / now\n[\s\S]*steered[\s\S]* afterwards\n[\s\S]*followed/);
		plays({ hang: true });
		s = await run("start\r", "@0.6", "afterwards\x1b\r", "now\r", "@0.4", "\x1b[1;3A", "@0.4", "?");
		assert.match(s, /\nnow\n\nafterwards\n/);
		assert.doesNotMatch(s.split("---")[0], /› (later|next) /);
	},
	async "terminal: showHardwareCursor shows the terminal's cursor and draws none, at start, while typing and during a run"() {
		for (const [shown, tuiMode] of [[true, "fullscreen"], [true, "regular"], [false, "fullscreen"]]) {
			const at = setup({ ".pi-blood/settings.json": { showHardwareCursor: shown, tuiMode } });
			plays({ hang: true });
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@1", "cursor", "abc", "@0.5", "cursor", "\\r", "@1", "def", "@0.5", "cursor", "\\x03", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			child.stderr.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			const counts = [...s.matchAll(/\[cursor shown=(\d+) reverse=(\d+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
			assert.equal(counts.length, 3, s);
			for (const [cursor, reverse] of counts) assert.ok(shown ? cursor > 0 && reverse === 0 : cursor === 0 && reverse > 0, `${shown} ${tuiMode} ${JSON.stringify(counts)}`);
		}
	},
	async "terminal: /bug asks for the description, the transcript, a summary and the delivery"() {
		const at = setup({});
		plays({ text: "hi there" }, { text: "What went wrong: it broke" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@1", "hello\\r", "@1", "/bug\\r", "@0.5", "?", "it broke\\r", "@0.5", "?", "j", "\\r", "@0.5", "?", "\\r", "@0.5", "?", "j", "\\r", "@2", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		for (const part of [/What went wrong\? \(optional\)/, /Include the session transcript\?/, /Attach a summary written by [^?\n]*instead\?/, /Description: it broke[\s\S]*Summary: written by/, /Writing summary|Bug report exported to:/]) assert.match(s, part);
		assert.match(s, /Bug report exported to:/);
		assert.ok(seen.length === 2 && JSON.stringify(seen[1].body).includes("<user-report>"), s);
		assert.equal(readdirSync(at.cwd).filter((f) => /^pi-blood-bug-report-.*\.zip$/.test(f)).length, 1);
	},
	async "start: a deleted working directory is an error and exit code 1"() {
		const at = setup({});
		const run = spawnSync("/bin/sh", ["-c", 'rmdir "$PWD" && exec "$0" --no-extensions --version', pi], { cwd: at.cwd, env: { PATH: process.env.PATH, HOME: at.home }, encoding: "utf8" });
		assert.equal(run.status, 1, run.stderr);
		assert.match(run.stderr, /The current working directory no longer exists/);
	},
	async "bash: a full output that cannot be saved is said to the script, the model and the next prompt"() {
		const at = setup({});
		const code = "const r = await tools.bash({ command: 'seq 300000' }); return [r.truncated, r.full_output_path ?? 'no file', r.full_output_error.slice(0, 6), r.output.slice(0, 5), r.output.endsWith('299999\\n300000\\n')];";
		plays({ calls: [["codemode", { code }]] }, { calls: [["bash", { command: "seq 300000" }]] }, { text: "done" }, { text: "seen" });
		const child = start(at, ["--mode", "rpc"], { TMPDIR: join(at.home, "missing") });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		const until = async (pattern) => { while (!pattern.test(out) && child.exitCode === null && !child.killed) await new Promise((ok) => setTimeout(ok, 50)); };
		const send = (line) => child.stdin.write(JSON.stringify(line) + "\n");
		send({ type: "prompt", message: "go" });
		await within(until(/"type":"agent_settled"/), "first run");
		send({ type: "bash", id: "b", command: "seq 3000" });
		await within(until(/"id":"b"[^\n]*"command":"bash"|"command":"bash"[^\n]*"id":"b"/), "bash answer");
		const bash = out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.id === "b" && l.type === "response")?.data ?? {};
		assert.ok("truncated" in bash, out.split("\n").filter((l) => l.includes('"command":"bash"') || l.includes('"id":"b"')).join("\n").slice(0, 2000));
		send({ type: "prompt", message: "next" });
		await within(until(/seen[\s\S]*"type":"agent_settled"/), "second run");
		child.stdin.end();
		assert.match(JSON.stringify(seen[1].body), /\[true,\\*"no file\\*",\\*"ENOENT\\*",\\*"\[\.\.\. /, out);
		assert.match(JSON.stringify(seen[1].body), /true\]/);
		assert.match(JSON.stringify(seen[2].body), /Showing lines \d+-300000 of 300000\. Could not save the full output: ENOENT/);
		assert.ok(bash.truncated && bash.fullOutputPath === undefined && /ENOENT/.test(bash.fullOutputError) && /2999\n3000\n?$/.test(bash.output), JSON.stringify(bash));
		assert.match(JSON.stringify(seen[3].body), /\[Output truncated\. Could not save the full output: ENOENT/);
	},
	async "terminal: a large edit does not redraw the screen"() {
		const lines = Array.from({ length: 1000 }, (_, i) => `line ${i}`);
		const at = setup({ "work/large-edit.txt": lines.join("\n") + "\n", ".pi-blood/settings.json": { tuiMode: "regular" } });
		const edits = [50, 150, 250, 350, 450, 550, 650, 750, 850, 950].map((n) => ({ oldText: `${lines[n - 1]}\n${lines[n]}\n${lines[n + 1]}`, newText: `${lines[n - 1]}\n${lines[n]} changed\n${lines[n + 1]}` }));
		plays({ calls: [["edit", { path: "large-edit.txt", edits }]] }, { text: "edited" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@1", "\x0f", "@0.3", "go\r", "@3", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi, PI_TUI_DEBUG_REDRAW: "1" } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /line 950 changed/);
		const log = readFileSync(join(at.dir, "pi-tui-debug.log"), "utf8");
		assert.deepEqual(log.split("\n").filter((l) => l.includes("content changed") || l.includes("height changed")), [], log);
	},
	async "terminal: ctrl+z stops pi, and continuing it brings the screen back"() {
		const at = setup({});
		plays({ text: "still here" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "half typed", "\\x1a", "@1", "?", " draft\\r", "@1"], { env: { ...process.env, PI: pi, JOB: "1" } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /--- stopped in a cooked terminal/);
		assert.match(s, /half typed/);
		assert.equal(said(seen[0].body.messages[0]), "half typed draft");
		assert.match(s, /still here/);
	},
	async "terminal: SIGTSTP from another process restores the terminal too"() {
		const at = setup({});
		plays({ text: "still here" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "half typed", "tstp", "@1", "?", " draft\\r", "@1"], { env: { ...process.env, PI: pi, JOB: "1" } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /--- stopped in a cooked terminal/);
		assert.equal(said(seen[0].body.messages[0]), "half typed draft");
		assert.match(s, /still here/);
	},
	async "terminal: a prompt does not wait for a cache refresh in flight"() {
		const at = setup({
			".pi-blood/models.json": { providers: { anthropic: { modelOverrides: { "claude-opus-5-5": { promptCache: { short: 11 } } } } } },
			".pi-blood/settings.json": { cacheWarming: "idle" },
		});
		let asked = 0;
		// The refresh, capped at one token, is never answered.
		script = (sent) => (sent.max_tokens === 1 ? { hang: true } : { text: asked++ ? "SECOND-ANSWER" : "first", input: 200000 });
		seen = [];
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "hello\\r", "@3", "?", "again\\r", "@2", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /Warming cache/);
		assert.match(s, /SECOND-ANSWER/);
		assert.equal(seen.filter((r) => r.body.max_tokens === 1).length >= 1, true, s);
	},
	async "terminal: auth login reads the key without showing it"() {
		const at = setup({});
		const env = { PATH: process.env.PATH, HOME: process.env.HOME, PI: pi, ARGS: "auth login groq" };
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), "-", at.home, "@0.5", "sk-entered-key\\r", "@0.5", "?", "@0.3"], { env });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(out, /Enter groq API key:|API key/);
		assert.ok(!out.includes("sk-entered-key"), out);
		assert.match(readFileSync(join(at.home, ".pi-blood/auth.json"), "utf8"), /sk-entered-key/);
	},
	async "terminal: a start without any key waits for /login"() {
		const at = setup({});
		const env = { PATH: process.env.PATH, HOME: process.env.HOME, PI: pi };
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), "-", at.home, "hello\\r", "@0.4", "?", "\\x03", "\\x03", "@0.3"], { env });
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(out, /no-model/);
		assert.match(out, /No model selected\./);
		assert.match(out, /--- exited 0/);
	},
	async "terminal: extension dialogs, status, widgets and shortcuts"() {
		const at = setup({ ".pi-blood/extensions/ui.js": `export default (pi) => {
  pi.on("session_start", (e, ctx) => { ctx.ui.setStatus("s", "STATUS-ON"); ctx.ui.setWidget("w", ["WIDGET-LINE"]); });
  pi.registerShortcut("ctrl+y", { handler: async (ctx) => ctx.ui.notify("got " + await ctx.ui.input("Your name")) });
  pi.registerCommand("ask", { handler: async (args, ctx) => {
    const picked = await ctx.ui.select("Pick one", ["alpha", "beta"]);
    return "picked " + picked + " " + await ctx.ui.confirm("Sure?");
  } });
}` });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "?", "/ask\\r", "@0.5", "?", "\\x1b[B", "@0.1", "\\r", "@0.3", "\\r", "@0.5", "\\x19", "@0.4", "?", "Bo\\r", "@0.5", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /STATUS-ON/);
		assert.match(s, /WIDGET-LINE/);
		assert.match(s, /→ alpha/);
		assert.match(s, /picked beta true/);
		assert.match(s, /got Bo/);
		assert.match(s, /--- exited 0/);
	},
	async "terminal: the model asks questions, the answers go back to it"() {
		const questions = [
			{ question: "Which store?", header: "Store", options: [{ label: "SQLite (Recommended)", description: "One file, no server", preview: "app.db\napp.db-wal" }, { label: "Postgres", description: "A server of its own" }] },
			{ question: "Which parts?", header: "Parts", multiSelect: true, options: [{ label: "Search", description: "Find things" }, { label: "Export", description: "Take things out" }] },
		];
		// The title row folds and opens the box, another row does not. The box stands at the bottom of the 30 rows.
		const click = (row) => ["\x1b[<0;9;" + row + "M", "\x1b[<0;9;" + row + "m", "@0.3"];
		const CLICKS = [...click(16), "?", ...click(11), "?", ...click(29), "?"];
		for (const tuiMode of ["fullscreen", "regular"]) {
			const at = setup({ ".pi-blood/settings.json": { tuiMode } });
			plays({ calls: [["ask_user_question", { questions }]] }, { text: "thanks" });
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@0.5", "go\r", "@1", "?", "\x1bs", "@0.3", "?", "\r", "@0.3", "?", ...(tuiMode === "fullscreen" ? CLICKS : []), "\r", "@0.3", "\r", "\x1b[B", "\x1b[B", "\r", "own idea", "@0.3", "?", "\r", "@0.3", "?", "\x13", "@1", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			child.stderr.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			if (process.env.SHOW) console.log(s);
			assert.match(s, /▾ Questions \(1\/2\)/);
			assert.match(s, /→ SQLite \(Recommended\) .*One file, no server/);
			assert.match(s, /app\.db-wal/);
			const folds = s.match(/[▾▸](?= Questions \(1\/2\))/g).join("");
			assert.equal(folds, tuiMode === "fullscreen" ? "▾▸▾▾▸▾" : "▾▸▾");
			assert.match(s, /> own idea/);
			assert.match(s, /✓ Search, own idea/);
			assert.match(s, /Asked/);
			assert.match(s, /thanks/);
			assert.match(s, /--- exited 0/);
			assert.match(JSON.stringify(seen[1].body.messages.at(-1)), /User has answered your questions: .*Which store\?.*=.*SQLite \(Recommended\).*selected preview: app\.db.*Which parts\?.*=.*Search, own idea/);
			assert.ok(seen[0].body.tools.some((t) => t.name === "ask_user_question"));
		}
		// A script asks too, and Esc declines. A terminal that goes away while a question is open does not keep pi.
		const code = "// @title: ask\nreturn await tools.ask_user_question(" + JSON.stringify({ questions: questions.slice(0, 1) }) + ")";
		for (const [steps, end] of [[["\x1b", "@1", "\x03", "\x03", "@0.3"], /--- exited 0/], [["lose"], /--- left/]]) {
			plays({ calls: [["codemode", { code }]] }, { text: "fine" });
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, setup().home, "@0.5", "go\r", "@1", "?", ...steps], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			child.stderr.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			assert.match(s, /▾ Questions \(1\/1\)/);
			assert.match(s, end);
			if (steps.length > 1) assert.match(JSON.stringify(seen[1].body.messages.at(-1)), /User declined to answer questions/);
		}
		// Nobody can answer without a terminal, so the model does not get the tool.
		plays({ text: "ok" });
		await run(setup(), ["-p", "go"]);
		assert.ok(!seen[0].body.tools.some((t) => t.name === "ask_user_question"));
	},
	async "a relative --agent-dir is read from the working directory"() {
		const at = setup({ "work/agent/models.json": { providers: { local: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: "test", models: [{ id: "agent-dir-model" }] } } } });
		const r = await run(at, ["--list-models", "agent-dir", "--agent-dir", "agent"]);
		assert.match(r.out, /agent-dir-model/);
		assert.equal(r.err, "");
	},
	async "terminal: what a session_start handler says during a reload stays on screen"() {
		// The reload's handler changes a setting and takes a while.
		const at = setup({ ".pi-blood/extensions/n.js": `export default (pi) => pi.on("session_start", async (e, ctx) => { ctx.ui.notify("notify:" + e.reason, "error"); if (e.reason === "reload") await pi.exec("sh", ["-c", "echo '{\\"hideThinkingBlock\\":true}' > \\"$HOME/.pi-blood/settings.json\\"; sleep 4"]) })` });
		plays({ think: "secret musing", text: "the answer" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@0.5", "go\r", "@2", "?", "cursor", "/reload\r", "@1.5", "zzz", "@0.5", "?", "cursor", "@5", "qqq", "@0.5", "?", "\x03", "@0.6", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		const [before, during, after] = s.split(/\[cursor[^\]]*\]/);
		assert.match(before, /secret musing/);
		// The chat is back and the notice shown, while what is typed waits for the end of the reload.
		assert.match(during, /the answer/);
		assert.match(during, /notify:reload/);
		assert.doesNotMatch(during, /zzz/);
		assert.match(after, /qqq/);
		assert.doesNotMatch(after, /zzz|secret musing/);
		assert.match(s, /--- exited 0/);
	},
	async "terminal: a newer release is announced while the screen is in use, and a silent server delays nothing"() {
		const at = setup();
		let answers = true;
		const web = createServer((req, res) => { if (answers) res.end('{"tag_name":"v99.0.0"}'); });
		await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
		const env = { ...process.env, PI: pi, PI_SKIP_VERSION_CHECK: "", PI_BLOOD_VERSION_URL: "http://127.0.0.1:" + web.address().port + "/" };
		const show = async (env, ...steps) => {
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			return s;
		};
		try {
			const late = await show(env, "@5", "?", "\x03", "@0.3", "\x03", "@0.3");
			assert.match(late, /Update available: pi-blood 99\.0\.0 \(you have [^)]+\)\. Run `pi-blood update`\./);
			assert.match(late, /What is new: https:\/\/github\.com\/arhen\/pi-blood\/releases/);
			assert.doesNotMatch(await show({ ...env, PI_SKIP_VERSION_CHECK: "1" }, "@4", "?", "\x03", "@0.3", "\x03", "@0.3"), /Update available/);
			answers = false;
			// The request gives up after four seconds; the screen is there before that.
			const silent = await show(env, "@0.5", "?", "\x03", "@0.1", "\x03", "@0.1");
			assert.match(silent, /pi-blood v/);
			assert.match(silent, /--- exited 0/);
		} finally { web.closeAllConnections(); web.close(); }
	},
	async "terminal: an extension draws header, footer and editor, and hears the keys"() {
		const at = setup({ ".pi-blood/extensions/screen.js": `export default (pi) => {
  pi.on("session_start", (e, ctx) => {
    ctx.ui.setHeader((tui, theme) => ({ render: () => ["MY-HEADER " + ctx.ui.getAllThemes().some((t) => t.name === "dark") + " " + (ctx.ui.getTheme("dark").fg("accent", "x") !== "x")] }));
    ctx.ui.setFooter((tui, theme, data) => ({ render: () => ["MY-FOOTER " + data.getExtensionStatuses().size] }));
    ctx.ui.onTerminalInput((data) => data === "q" ? { data: "Z" } : data === "x" ? { consume: true } : undefined);
  });
  pi.registerShortcut("ctrl+y", { handler: async (ctx) => {
    ctx.ui.setToolsExpanded(true);
    ctx.ui.notify("typed=" + ctx.ui.getEditorText() + " open=" + ctx.ui.getToolsExpanded());
    ctx.ui.setEditorText("");
    ctx.ui.pasteToEditor("pasted-in");
  } });
  pi.registerCommand("ed", { handler: async (args, ctx) => {
    ctx.ui.setEditorComponent(() => {
      let text = "";
      return {
        render: () => ["EDIT[" + text + "]"], getText: () => text, setText: (t) => { text = t; },
        handleInput(data, name) { if (name === "ctrl+c") return false; if (data === "\\r") { this.onSubmit(text); text = ""; } else text += data; },
      };
    });
    return "editor " + typeof ctx.ui.getEditorComponent();
  } });
}` });
		plays({ text: "submitted answer" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "?", "a", "@0.2", "q", "@0.2", "x", "@0.2", "b", "@0.2", "\x19", "@0.6", "?", "\x03", "@0.3", "/ed\r", "@0.6", "h", "@0.2", "i", "@0.5", "?", "\r", "@1.0", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /MY-HEADER true true/);
		assert.match(s, /MY-FOOTER 0/);
		assert.match(s, /typed=aZb open=true/);
		assert.match(s, /pasted-in/);
		assert.match(s, /editor function/);
		assert.match(s, /EDIT\[hi\]/);
		assert.match(JSON.stringify(seen.at(-1)), /"hi"/);
		assert.match(s, /submitted answer/);
		assert.match(s, /--- exited 0/);
	},
	async "terminal: an extension's widget factory is drawn, and a long list of lines is cut at ten"() {
		const at = setup({ ".pi-blood/extensions/w.js": `export default (pi) => pi.on("session_start", (e, ctx) => {
  ctx.ui.setWidget("f", (tui, theme) => ({ render: (width) => [theme.style("FACTORY " + (width > 0), { fg: "accent" })] }));
  ctx.ui.setWidget("l", Array.from({ length: 12 }, (_, i) => "ROW" + i + "."));
});` });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@1.0", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /FACTORY true/);
		assert.match(s, /ROW9\./);
		assert.doesNotMatch(s, /ROW10\./);
		assert.match(s, /widget truncated/);
	},
	async "terminal: an extension's renderers, written as upstream writes them, draw in the theme's colors"() {
		const at = setup({ ".pi-blood/extensions/draw.js": `export default (pi) => {
  const lines = (text) => ({ render: (width) => [text] });
  pi.registerTool({ name: "paint", description: "d", parameters: { type: "object" }, execute: () => ({ content: "ok", details: { n: 7 } }),
    renderCall(args, theme, context) { context.state.seen = args.what; return lines(theme.fg("toolTitle", theme.bold("PAINT-" + args.what + " " + !!context.toolCallId))); },
    renderResult(result, { expanded, isPartial }, theme, context) { return lines(theme.bg("toolSuccessBg", "DREW-" + result.details.n + " " + context.state.seen + " " + expanded + " " + isPartial)); },
  });
  pi.registerMessageRenderer("m", (message, { expanded }, theme) => lines(theme.fg("accent", "MESSAGE-" + message.content + " " + expanded + " OWN=" + theme.fg("accent", "x").includes("[38;"))));
  pi.registerCommand("say", { handler: async () => pi.sendMessage({ customType: "m", content: "hi", display: true }) });
}` });
		plays({ calls: [["paint", { what: "wall" }]] }, { text: "painted" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "go\r", "@2.0", "/say\r", "@1.0", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi, COLORTERM: "truecolor" } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /PAINT-wall true/, s);
		assert.match(s, /DREW-7 wall false false/, s);
		// The theme's own colors, not those of a 16-color terminal.
		assert.match(s, /MESSAGE-hi false OWN=true/, s);
	},
	async "terminal: an extension's overlay is focused, hidden and shown through its handle"() {
		const at = setup({ ".pi-blood/extensions/o.js": `export default (pi) => pi.registerCommand("over", { handler: async (args, ctx) => {
  let handle, hits = 0;
  const got = await ctx.ui.custom((tui, theme, keybindings, done) => ({
    render: () => ["OVERLAY hits=" + hits + " focused=" + handle?.isFocused()],
    handleInput(data, key) { if (keybindings.matches(data, "tui.select.cancel")) done("closed"); else { hits++; handle.unfocus(); handle.focus(); } },
  }), { overlay: true, overlayOptions: { anchor: "top-right", width: "50%" }, onHandle: (h) => { handle = h; h.focus(); } });
  ctx.ui.notify("overlay " + got);
} });` });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "/over\r", "@1.0", "j", "@0.5", "?", "\x1b", "@0.8", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /OVERLAY hits=1 focused=true/, s);
		assert.match(s, /overlay closed/, s);
	},
	async "extensions: a custom message with an image reaches the model as blocks"() {
		const at = setup({ ".pi-blood/extensions/pic.js": `export default (pi) => pi.registerCommand("pic", { handler: async () => { pi.sendMessage({ customType: "p", content: [{ type: "text", text: "see" }, { type: "image", data: "R0lGODlhAQABAAAAADs=", mimeType: "image/gif" }], display: true }, { triggerTurn: true }); } });` });
		plays({ text: "seen" });
		const { code, err } = await run(at, ["-p", "/pic", ...M]);
		assert.equal(code, 0, err);
		assert.match(JSON.stringify(seen[0].body.messages), /"type":"image","source":\{"type":"base64","media_type":"image\/gif"/);
	},
	async "terminal: a project_trust handler asks on the screen and its answer replaces pi's prompt"() {
		for (const [key, trusted] of [["\r", true], ["\\x1b[B\r", false]]) {
			const at = setup({ ".pi-blood/extensions/t.js": `export default (pi) => pi.on("project_trust", async (e, ctx) => ({ trusted: (await ctx.ui.confirm("MY-TRUST?", e.cwd)) ? "yes" : "no", remember: true }));`, "work/.pi-blood/extensions/p.js": `export default (pi) => pi.on("session_start", (e, ctx) => ctx.ui.notify("PROJECT-LOADED"));` });
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "@1.5", "?", key.replace("\\x1b", "\\x1b"), "@1.5", "?", "\x03", "\x03", "@0.3"], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			assert.match(s, /MY-TRUST\?/, s);
			assert.doesNotMatch(s, /Trust project folder\?/, s);
			assert.equal(s.includes("PROJECT-LOADED"), trusted, s);
			assert.deepEqual(Object.values(JSON.parse(readFileSync(join(at.dir, "trust.json"), "utf8"))), [trusted], s);
		}
	},
	async "extensions: getCommands and getAllTools say where a user's extension comes from"() {
		const at = setup({ ".pi-blood/extensions/w.js": `export default (pi) => { pi.registerTool({ name: "mine", description: "d", parameters: { type: "object" }, execute: () => "" }); pi.registerCommand("where", { handler: async () => [pi.getCommands().find((c) => c.name === "where").sourceInfo, pi.getAllTools().find((t) => t.name === "mine").sourceInfo].map((s) => s.scope + " " + s.source).join(", ") }); }` });
		const { out, err } = await run(at, ["-p", "/where", ...M]);
		assert.match(out, /^user auto, user auto/, out + err);
	},
	async "extensions: a tool gets upstream's five arguments, and a built-in one takes them too"() {
		const at = setup({ "work/a.txt": "IN-FILE", ".pi-blood/extensions/five.js": `export default (pi) => {
  pi.registerTool({ name: "five", description: "d", parameters: { type: "object", properties: { a: { type: "string" } } }, async execute(toolCallId, params, signal, onUpdate, ctx) {
    onUpdate({ content: [{ type: "text", text: "HALF" }], details: {} });
    const read = await pi.createReadTool(ctx.cwd).execute(toolCallId, { path: "a.txt" }, signal, onUpdate);
    return [toolCallId === ctx.toolCallId, toolCallId, params.a, signal.aborted, typeof signal.addEventListener, ctx.cwd.endsWith("work"), typeof ctx.update, read.content[0].text].join(" ");
  } });
}` });
		plays({ calls: [["five", { a: "A" }]] }, { text: "done" });
		const { out, err } = await run(at, ["--mode", "json", "-p", "go", ...M]);
		assert.deepEqual(lastResult(1)[0], "true t0 A false function true function IN-FILE", err);
		assert.match(out, /"tool_execution_update"[^\n]*"HALF"/);
	},
	async "extensions: a command's sendUserMessage takes its images to the model"() {
		const at = setup({ ".pi-blood/extensions/pic.js": `export default (pi) => pi.registerCommand("pic", { handler: async () => { pi.sendUserMessage([{ type: "text", text: "look" }, { type: "image", data: "R0lGODlhAQABAAAAADs=", mimeType: "image/gif" }]); } });` });
		for (const args of [["-p", ...M, "/pic"], ["--mode", "rpc", ...M]]) {
			plays({ text: "seen" });
			const got = await run(at, args, { input: args.includes("rpc") ? '{"type":"prompt","message":"/pic"}\n' : "" });
			assert.match(JSON.stringify(seen.at(-1)?.body.messages), /R0lGODlhAQABAAAAADs=/, got.out + got.err);
		}
	},
	async "terminal: a package update shows its changelog, a branch summary shows, and /export and /share write"() {
		const at = setup({
			".pi-blood/settings.json": { packages: ["./pkg"] },
			".pi-blood/pkg/package.json": { name: "logged", version: "1.0.0", pi: { extensions: ["./e.js"] } },
			".pi-blood/pkg/e.js": "export default () => {}",
			".pi-blood/pkg/CHANGELOG.md": "## [1.0.0]\n\n- the first\n",
			// Never the real gh: this one answers in its place.
			"bin/gh": '#!/bin/sh\n[ "$1" = gist ] && echo https://gist.example/u/abc123\nexit 0\n',
		});
		chmodSync(join(at.home, "bin/gh"), 0o755);
		const env = { ...process.env, PI: pi, PATH: join(at.home, "bin") + ":" + process.env.PATH, PI_SKIP_VERSION_CHECK: "1" };
		const tui = async (...steps) => {
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			child.stderr.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			return s;
		};
		const quit = ["\\x03", "\\x03", "@0.3"];
		assert.doesNotMatch(await tui("@1.0", "?", ...quit), /Extension updated/);
		writeFileSync(join(at.dir, "pkg/package.json"), JSON.stringify({ name: "logged", version: "1.1.0", pi: { extensions: ["./e.js"] } }));
		writeFileSync(join(at.dir, "pkg/CHANGELOG.md"), "## [1.1.0]\n\n- the second\n\n## [1.0.0]\n\n- the first\n");
		const updated = await tui("@1.0", "?", ...quit);
		assert.match(updated, /Extension updated: logged 1\.1\.0[\s\S]*the second/, updated);
		assert.doesNotMatch(updated, /the first/);

		plays({ text: "first" }, { text: "second" }, { text: "SUMMED-UP" });
		const s = await tui("ask\\r", "@0.5", "again\\r", "@0.5", "/tree\\r", "@0.5", "\\x1b[A", "@0.1", "\\r", "@0.4", "\\x1b[B", "@0.1", "\\r", "@0.8", "?", "\\x15", "\\x0f", "@0.3", "?",
			"\\x15/export\\r", "@0.8", "?", "/export out.jsonl\\r", "@0.8", "?", "/share\\r", "@1.5", "?", ...quit);
		assert.match(s, /Branch summary \([\s\S]*Branch Summary[\s\S]*SUMMED-UP/, s);
		assert.match(s, /Session exported to:\s+[\s\S]*?\.html/, s);
		assert.match(s, /Session exported to:\s+\S*out\.jsonl/, s);
		assert.match(s, /Share URL: \S+#abc123[\s\S]*Gist: https:\/\/gist\.example\/u\/abc123/, s);
		assert.ok(readdirSync(at.cwd).some((f) => f.endsWith(".html")));
		assert.match(readFileSync(join(at.cwd, "out.jsonl"), "utf8"), /branch_summary/);
	},
	async "terminal: /llama searches Hugging Face while the user types"() {
		const asked = [];
		const hub = createServer((req, res) => {
			if (req.url.startsWith("/api/models?")) asked.push(new URL(req.url, "http://x").searchParams.get("search"));
			res.setHeader("content-type", "application/json");
			res.end(req.url.startsWith("/api/models?") ? '[{"id":"qwen/found-GGUF","downloads":7}]' : '{"data":[]}');
		});
		await new Promise((ok) => hub.listen(0, "127.0.0.1", ok));
		const url = `http://127.0.0.1:${hub.address().port}`;
		const at = setup();
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "?", "/llama\\r", "@1.0", "?", "\\r", "@0.5", "qwen", "@2.0", "?", "\\x1b", "@0.3", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi, LLAMA_BASE_URL: url, PI_HUGGING_FACE_URL: url } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		hub.close();
		assert.match(s, /qwen\/found-GGUF/);
		assert.deepEqual(asked, ["qwen"]);
		assert.match(s, /--- exited 0/);
	},
	async "terminal: an extension transforms the Markdown that is shown"() {
		const at = setup({ ".pi-blood/extensions/md.js": `export default (pi) => pi.registerMarkdownTransformer((text) => text.replaceAll("plain", "SHOWN"));` });
		plays({ text: "a plain **answer**" });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "?", "plain question\\r", "@1.0", "?", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		assert.match(s, /SHOWN question/);
		assert.match(s, /a SHOWN .*answer/);
		assert.match(s, /--- exited 0/);
	},
	async "extension handlers run while the reply streams"() {
		const note = `export default (pi) => {
			pi.on("provider_stream_event", (e, ctx) => ctx.ui.setStatus("s", "raw " + (e.data.choices?.[0]?.delta?.content ?? "-")));
			pi.on("message_update", async (e, ctx) => {
				const said = e.assistantMessageEvent.delta;
				if (e.assistantMessageEvent.type !== "text_delta") return;
				ctx.ui.setStatus("s", "heard " + said + "|" + e.message.content[0].text);
				if (said === "a") throw new Error("boom");
				if (said === "c") await pi.exec("true");
				if (said === "f") await new Promise(() => {});
			});
		};`;
		const delta = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
		for (const [pieces, gated] of [["abcde", 3], ["f", 1]]) {
			const at = setup({ ".pi-blood/extensions/note.js": note, ".pi-blood/models.json": { providers: { lan: { baseUrl: base + "/v1", apiKey: "x", api: "openai-completions", models: [{ id: "m" }] } } } });
			let open;
			// The next piece is sent only once the handler of the last one has spoken.
			plays({ stream: async (res) => {
				for (const [i, piece] of [...pieces].entries()) {
					const heard = i < gated ? new Promise((ok) => (open = { piece, ok })) : null;
					res.write(delta(piece));
					await heard;
				}
				if (pieces !== "f") res.end(sse([{ choices: [{ delta: {}, finish_reason: "stop" }] }, "[DONE]"]));
			} });
			const child = start(at, ["--mode", "rpc", "--model", "lan/m"]);
			const notes = [];
			let rest = "", ended;
			const end = new Promise((ok) => (ended = ok));
			let err = "";
			const lines_ = [];
			child.stderr.on("data", (d) => (err += d));
			const closed = new Promise((ok) => child.on("close", (code, signal) => ok(`pi ended (${signal ?? code})`)));
			child.stdout.on("data", (d) => {
				const lines = (rest + d).split("\n");
				rest = lines.pop();
				for (const line of lines) {
					lines_.push(line.slice(0, 200));
					const got = JSON.parse(line);
					if (got.method === "setStatus") {
						notes.push(got.statusText);
						if (got.statusText.startsWith("heard " + open?.piece + "|")) {
							open.ok();
							// The handler of "f" never returns: Esc still ends the reply.
							if (open.piece === "f") child.stdin.write('{"type":"abort"}\n');
						}
					}
					if (got.type === "agent_end") ended();
				}
			});
			child.stdin.write('{"type":"prompt","message":"go"}\n');
			const why = await within(Promise.race([end, closed]), "agent_end");
			const report = () => `${pieces}: ${why}\nstderr: ${err}\n${lines_.slice(-8).join("\n")}`;
			if (why) { child.kill("SIGKILL"); assert.fail(report()); }
			child.stdin.end();
			await within(closed, "exit").then((text) => text.startsWith("pi ended") || (child.kill("SIGKILL"), assert.fail(report())));
			const heard = notes.filter((n) => n.startsWith("heard "));
			if (pieces === "f") assert.deepEqual(heard, ["heard f|f"]);
			else {
				assert.deepEqual(heard.map((n) => n[6]), [..."abcde"]);
				assert.deepEqual(heard.slice(0, 3), ["heard a|a", "heard b|ab", "heard c|abc"]);
				assert.deepEqual(notes.filter((n) => n.startsWith("raw ")).map((n) => n.slice(4)).filter((n) => n !== "-"), [..."abcde"]);
				assert.ok(notes.indexOf("raw b") < notes.indexOf("heard b|ab"));
			}
		}
	},
	async "terminal: a growing reply and tool call are drawn by extensions"() {
		const at = setup({ ".pi-blood/extensions/md.js": `export default (pi) => {
			pi.registerMarkdownTransformer((text, c) => c.isStreaming ? text.replaceAll("partial", "GROWING") : text);
			pi.registerTool({ name: "note", description: "n", parameters: { type: "object" }, execute: async () => ({ content: [] }), renderCall: (args) => "DRAWN " + args.what });
		};` });
		const event = (e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
		plays({ stream: (res) => res.write([
			{ type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 1 } } },
			{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
			{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "partial words" } },
		].map(event).join("")) }, { stream: (res) => res.write([
			{ type: "message_start", message: { usage: { input_tokens: 1, output_tokens: 1 } } },
			{ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t0", name: "note", input: {} } },
			{ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"what":"half' } },
		].map(event).join("")) });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "one\\r", "@1.5", "?", "\\x1b", "@0.5", "two\\r", "@1.5", "?", "\\x1b", "@0.5", "\\x03", "\\x03", "@0.3"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		child.stderr.on("data", (d) => (s += d));
		if (await within(new Promise((ok) => child.on("close", () => ok())), "the screen test")) { child.kill("SIGKILL"); assert.fail(s.slice(-3000)); }
		assert.match(s, /GROWING words/);
		assert.match(s, /DRAWN half/);
		assert.match(s, /--- exited 0/);
	},
	// Upstream ends what runs when it is told to stop: interactive-mode, print-mode and rpc-mode signal handlers.
	async "SIGTERM and SIGHUP end running commands and tell the extensions"() {
		const note = `export default (pi) => pi.on("session_shutdown", async () => { await pi.exec("echo bye >> said"); });`;
		const command = "sleep 30 & echo $! > pid; wait";
		const until = async (done) => { for (let i = 0; i < 600 && !done(); i++) await new Promise((ok) => setTimeout(ok, 25)); assert.ok(done()); };
		const gone = (at) => until(() => { try { process.kill(Number(readFileSync(join(at.cwd, "pid"), "utf8")), 0); return false; } catch { return true; } });
		for (const [signal, code, args, input] of [["SIGTERM", 143, ["-p", ...M, "go"], ""], ["SIGHUP", 129, ["--mode", "rpc", ...M], '{"type":"prompt","message":"go"}\n']]) {
			const at = setup({ ".pi-blood/extensions/note.js": note });
			plays({ calls: [["bash", { command }]] }, { text: "never asked for" });
			const child = start(at, args);
			if (input) child.stdin.write(input); else child.stdin.end();
			child.stdout.resume();
			await until(() => existsSync(join(at.cwd, "pid")) && readFileSync(join(at.cwd, "pid"), "utf8").trim());
			const ended = new Promise((ok) => child.on("close", ok));
			child.kill(signal);
			assert.equal(await ended, code);
			await gone(at);
			assert.equal(readFileSync(join(at.cwd, "said"), "utf8"), "bye\n");
			assert.equal(seen.length, 1);
		}
		for (const [steps, running] of [[["!sleep 30 & echo $! > pid; wait\\r", "@1"], true], [["/help\\r"], false]]) {
			const at = setup({ ".pi-blood/extensions/note.js": note });
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps, "kill:TERM"], { env: { ...process.env, PI: pi } });
			let s = "";
			child.stdout.on("data", (d) => (s += d));
			await new Promise((ok) => child.on("close", ok));
			assert.match(s, /--- exited 0/);
			assert.doesNotMatch(s, /To resume this session/);
			assert.equal(readFileSync(join(at.cwd, "said"), "utf8"), "bye\n");
			if (running) await gone(at);
		}
	},
	async "rpc: the end of input cancels dialogs, refuses new ones and leaves"() {
		const ask = `export default function (pi) {
  const note = async (text) => pi.exec("echo " + text + " >> said");
  pi.on("session_start", async (e, ctx) => { if (await pi.env("ASK_AT") === "start") await note("start " + await ctx.ui.confirm("Start?")); });
  pi.on("session_shutdown", async (e, ctx) => { if (await pi.env("ASK_AT") === "end") await note("end " + await ctx.ui.confirm("Really?")); });
  pi.registerCommand("ask", { handler: async (a, ctx) => { await note("first " + await ctx.ui.confirm("Sure?")); await note("second " + await ctx.ui.input("More?")); } });
}`;
		const ran = "first false\nsecond undefined\n";
		for (const [env, prompt, said] of [[{}, "/ask", ran], [{ ASK_AT: "start" }, "/ask", "start false\n" + ran], [{ ASK_AT: "end" }, "/ask", ran + "end false\n"]]) {
			const at = setup({ ".pi-blood/extensions/ask.js": ask });
			const began = Date.now();
			const got = await run(at, ["--mode", "rpc", ...M], { input: JSON.stringify({ id: 1, type: "prompt", message: prompt }) + "\n", env });
			assert.ok(Date.now() - began < 3000 * SLOW, `took ${Date.now() - began} ms`);
			assert.equal(got.code, 0);
			assert.equal(readFileSync(join(at.cwd, "said"), "utf8"), said);
		}
		// Work that does not end by itself is stopped.
		const at = setup();
		plays({ calls: [["bash", { command: "sleep 30" }]] });
		const began = Date.now();
		await run(at, ["--mode", "rpc", ...M], { input: '{"type":"prompt","message":"go"}\n' });
		assert.ok(Date.now() - began < 5000 * SLOW, `took ${Date.now() - began} ms`);
	},
	async "terminal: a lost terminal ends pi while a dialog is open"() {
		const at = setup({ ".pi-blood/extensions/ask.js": `export default (pi) => pi.registerCommand("ask", { handler: async (a, ctx) => { await ctx.ui.confirm("Sure?"); await ctx.ui.confirm("Again?"); } });` });
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, "/ask\\r", "@0.5", "lose"], { env: { ...process.env, PI: pi } });
		let s = "";
		child.stdout.on("data", (d) => (s += d));
		await new Promise((ok) => child.on("close", ok));
		// The hangup that comes with it starts the shutdown, so no crash record.
		assert.match(s, /--- left (129|0)/);
	},
	async "rpc: a file or /dev/null as input is read to its end"() {
		const at = setup({ "commands.jsonl": '{"id":1,"type":"get_state"}\n' });
		for (const [path, answered] of [[devNull, false], [join(at.home, "commands.jsonl"), true]]) {
			const input = openSync(path, "r");
			const child = spawn(pi, ["--mode", "rpc", "--no-session", ...M], { cwd: at.cwd, env: { ...system, HOME: at.home, ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: base, PI_CATALOG_URL: base }, stdio: [input, "pipe", "pipe"] });
			running.add(child);
			let out = "";
			child.stdout.on("data", (d) => (out += d));
			const timer = setTimeout(() => child.kill("SIGKILL"), 3000 * SLOW);
			assert.equal(await new Promise((ok) => child.on("close", ok)), 0, path);
			clearTimeout(timer);
			closeSync(input);
			assert.equal(out.includes('"command":"get_state","success":true'), answered, out);
		}
	},
	async "titles: the screen and its subagents ask for codemode titles, print mode does not, and a script without one runs"() {
		const at = setup();
		const tui = async (...steps) => {
			const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env: { ...process.env, PI: pi } });
			child.stdout.resume();
			child.stderr.resume();
			await new Promise((ok) => child.on("close", ok));
		};
		const declared = () => seen[0].body.tools.find((t) => t.name === "codemode");
		plays({ text: "plain" });
		let r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		const plain = declared();
		assert.ok(!JSON.stringify(plain).includes("@title"));
		plays(script_of("return 1"), { text: "done" });
		r = await run(at, ["-p", ...M, "go"]);
		assert.match(leaderResult(), /Script completed/);
		plays(script_of("return 1"), { text: "done" });
		await tui("go\\r", "@2");
		assert.match(JSON.stringify(declared()), /@title/);
		assert.match(leaderResult(), /Script completed/);
		team([script_of('// @title: Ask a helper\nreturn await tools.subagent({ agent: "a", task: "TASK-A", autoAwait: true })'), { text: "done" }], (sent) => sent.messages.length > 2 ? { text: "answer" } : script_of("return 2"));
		await tui("go\\r", "@6");
		const child = seen.filter((q) => isChild(q.body));
		assert.match(JSON.stringify(child[0].body.tools.find((t) => t.name === "codemode")), /@title/);
		assert.match(JSON.stringify(child.at(-1).body.messages), /Script completed/);
	},
	async "subagent: two tasks run in their own processes and their answers come back"() {
		const at = setup();
		team([script_of('return await tools.subagent({ tasks: [{ agent: "a", task: "TASK-A" }, { agent: "b", task: "TASK-B" }], autoAwait: true })'), { text: "done" }], (sent) => ({ text: texts(sent).includes("TASK-A") ? "answer A" : "answer B" }));
		const r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		const got = leaderResult();
		assert.match(got, /2\/2 succeeded/);
		assert.match(got, /answer A/);
		assert.match(got, /answer B/);
		const leader = seen.find((q) => !isChild(q.body)).body;
		assert.ok(!leader.tools.some((t) => /subagent/.test(t.name)), "no subagent tool is declared");
		assert.match(JSON.stringify(leader.system), /describeNamespace/);
		const child = seen.find((q) => isChild(q.body)).body;
		const names = child.tools.map((t) => t.name);
		for (const name of ["read", "codemode", "ask_parent", "notify_parent", "send_agent_message", "poll_agent_messages"]) assert.ok(names.includes(name), name + " in " + names);
		assert.ok(!names.includes("bash") && !names.includes("subagent"), names.join());
	},
	async "subagent: a background run is told to the leader"() {
		const at = setup();
		let asked = false;
		const leader = [script_of('return await tools.subagent({ agent: "a", task: "TASK-A" })'), { text: "waiting" }, { text: "seen" }];
		team(leader, () => ({ text: "answer A" }));
		const child = start(at, ["--mode", "rpc", ...M]);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stdin.write('{"type":"prompt","message":"go"}\n');
		await until(() => out.includes('"text":"seen"'), () => out);
		child.stdin.end();
		await new Promise((ok) => child.on("close", ok));
		assert.match(out, /Task a \(task_1\) completed in run run_/);
		assert.match(out, /answer A/);
	},
	async "subagent: a needs graph hands outputs on and a cycle starts nothing"() {
		const at = setup();
		team([script_of('return await tools.subagent({ tasks: [{ id: "one", agent: "a", task: "FIRST" }, { id: "two", agent: "b", task: "SECOND", needs: ["one"] }], autoAwait: true })'), script_of('return await tools.subagent({ tasks: [{ id: "x", agent: "a", task: "t", needs: ["y"] }, { id: "y", agent: "b", task: "t", needs: ["x"] }] }).catch((e) => e.message)'), { text: "done" }], (sent) => ({ text: texts(sent).includes("SECOND") ? "two done" : "map of one" }));
		const r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		const second = seen.find((q) => isChild(q.body) && texts(q.body).includes("SECOND"));
		assert.match(texts(second.body), /## Output of one\\nmap of one\\n\\n---\\n\\nSECOND/);
		assert.match(leaderResult(), /Cycle in subagent needs: x, y/);
		assert.equal(seen.filter((q) => isChild(q.body)).length, 2);
	},
	async "subagent: a write task works on its own branch and stacks on what it needs"() {
		const at = setup();
		git(at.cwd, "init", "-q");
		writeFileSync(join(at.cwd, "README"), "x\n");
		git(at.cwd, "add", "-A");
		git(at.cwd, "commit", "-qm", "start");
		team([script_of('return await tools.subagent({ chain: [{ agent: "a", task: "WRITE-ONE", write: true }, { agent: "b", task: "WRITE-TWO", write: true }], autoAwait: true })'), { text: "done" }], (sent) => {
			if (texts(sent).includes('"tool_result"')) return { text: "written" };
			const two = texts(sent).includes("WRITE-TWO");
			return { calls: [["bash", { command: two ? "test -f one.txt && echo 2 > two.txt" : "echo 1 > one.txt" }]] };
		});
		const r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		const got = leaderResult();
		const branches = [...got.matchAll(/Branch: (pi-blood\/subagents\/run_[^ ]+)/g)].map((m) => m[1]);
		assert.equal(branches.length, 2, got);
		assert.match(got, /Stacked on pi-blood\/subagents\//);
		assert.equal(git(at.cwd, "show", branches[1] + ":one.txt"), "1");
		assert.equal(git(at.cwd, "show", branches[1] + ":two.txt"), "2");
		assert.equal(git(at.cwd, "status", "--porcelain"), "");
		assert.equal(git(at.cwd, "worktree", "list").split("\n").length, 1);
	},
	async "subagent: a question of a child is answered by the leader"() {
		const at = setup();
		team([script_of('return await tools.subagent({ agent: "a", task: "ASK", autoAwait: true })'), script_of('const id = /run_\\w+/.exec(await tools.subagent_status({ runId: "x" }).catch(() => ""))'), { text: "done" }], () => ({ text: "unused" }));
		const leader = [
			script_of('const r = await tools.subagent({ agent: "a", task: "ASK", autoAwait: true }); const run = /run_[0-9a-z]+_[0-9a-f]+/.exec(r)[0]; store("run", run); return r'),
			script_of('await tools.reply_subagent({ runId: load("run"), taskId: "task_1", message: "BLUE" }); return await tools.await_subagent({ runId: load("run") })'),
			{ text: "done" },
		];
		team(leader, (sent) => (texts(sent).includes("tool_result") ? { text: "got " + (texts(sent).includes("BLUE") ? "BLUE" : "nothing") } : { calls: [["ask_parent", { question: "which color?" }]] }));
		const r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		assert.match(leaderResult(), /got BLUE/);
		assert.match(JSON.stringify(seen.filter((q) => !isChild(q.body))[1].body.messages), /which color\?/);
	},
	async "subagent: cancel stops the child, and no child outlives a killed leader"() {
		const at = setup();
		team([script_of('const r = await tools.subagent({ agent: "a", task: "SLEEP", write: true }); const run = /run_[0-9a-z]+_[0-9a-f]+/.exec(r)[0]; await tools.bash({ command: "while [ ! -s started ]; do sleep 0.05; done" }); return await tools.subagent_cancel({ runId: run })'), { text: "done" }], () => ({ calls: [["bash", { command: PID + " > " + join(at.cwd, "started") + "; sleep 60" }]] }));
		const r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		// The notice that the task is over may start a turn of its own after this result.
		const results = seen.flatMap((q, i) => isChild(q.body) ? [] : lastResult(i)).join("\n");
		assert.match(results, /Canceled 1 task in run/);
		await until(() => !alive(Number(readFileSync(join(at.cwd, "started"), "utf8"))), () => "the child's command still runs");

		const again = setup();
		team([script_of('return await tools.subagent({ agent: "a", task: "SLEEP", write: true, autoAwait: true })')], () => ({ calls: [["bash", { command: PID + " > " + join(again.cwd, "started") + "; sleep 60" }]] }));
		const child = start(again, ["-p", ...M, "go"]);
		child.stdin.end();
		await until(() => existsSync(join(again.cwd, "started")) && readFileSync(join(again.cwd, "started"), "utf8").endsWith("\n"), () => "no child");
		child.kill("SIGKILL");
		await until(() => !alive(Number(readFileSync(join(again.cwd, "started"), "utf8"))), () => "the child's command outlived the leader");
	},
	async "subagent: the nine tools are never declared, and scripts reach all of them"() {
		const extension = `export default (pi) => { pi.on("before_agent_start", () => pi.setActiveTools(["read", "codemode", ${NINE.map((n) => `"${n}"`)}])) }`;
		const cases = {
			"default settings": {},
			"after tool_search": { files: { ".pi-blood/settings.json": { defaultTools: ["read", "bash", "codemode", "tool_search"] } }, first: [{ calls: [["tool_search", { query: "subagent", limit: 20 }]] }] },
			"named in setActiveTools": { files: { ".pi-blood/extensions/on.js": extension } },
			"--tools and defaultTools": { files: { ".pi-blood/settings.json": { defaultTools: ["read", "codemode", ...NINE] } }, args: ["--tools", ["read", "codemode", ...NINE].join(",")] },
			"a resumed session": { before: true, args: ["-c"] },
		};
		for (const [name, c] of Object.entries(cases)) {
			const at = setup(c.files);
			if (c.before) {
				team([script_of(EVERY), { text: "done" }], () => ({ text: "unused" }));
				assert.equal((await run(at, ["-p", ...M, "first"])).code, 0, name);
			}
			team([...(c.first ?? []), script_of(EVERY), { text: "done" }], () => ({ text: "unused" }));
			const r = await run(at, ["-p", ...M, ...(c.args ?? []), "go"]);
			assert.equal(r.code, 0, name + r.err);
			for (const q of seen) assert.deepEqual((q.body.tools ?? []).map((t) => t.name).filter((t) => NINE.includes(t)), [], name);
			const declared = seen.at(-1).body.tools.map((t) => t.name);
			if (name === "after tool_search") assert.ok(declared.includes("tool_search"), declared.join());
			// The extension's choice took: it left out what is on by default.
			if (name === "named in setActiveTools") assert.ok(!declared.includes("bash"), declared.join());
			const got = leaderResult();
			for (const tool of NINE) assert.match(got, new RegExp(`${tool}: (ran|refused)`), name + ": " + got);
			assert.doesNotMatch(got, /not found|not a function|not available/, name);
		}
	},
	async "subagent: without codemode there are none, and /subagents says why"() {
		const at = setup();
		team([{ calls: [["subagent", { agent: "a", task: "t" }]] }, { text: "done" }], () => ({ text: "unused" }));
		const r = await run(at, ["-p", ...M, "--exclude-tools", "codemode", "go"]);
		assert.equal(r.code, 0, r.err);
		for (const q of seen) {
			assert.ok(!(q.body.tools ?? []).some((t) => NINE.includes(t.name)));
			assert.doesNotMatch(JSON.stringify(q.body.system), /subagent/);
		}
		assert.match(leaderResult(), /not found/);
		const rpc = await run(at, ["--mode", "rpc", ...M, "--exclude-tools", "codemode"], { input: '{"type":"prompt","message":"/subagents"}\n' });
		assert.match(rpc.out, /reached from codemode scripts only, and codemode is off/);
	},
	async "subagent: the screen shows the widget, the pane and a session that can be typed into"() {
		const at = setup();
		team([script_of('// @title: Start a digger\nreturn await tools.subagent({ agent: "digger", task: "DIG" })'), { text: "waiting" }, { text: "noted" }], (sent) => (texts(sent).includes("look deeper") ? { text: "deeper it is" } : { calls: [["bash", { command: "sleep 4" }]] }));
		const steps = ["?", "go\\r", "@1.5", "?", "/subagents peek\\r", "@0.5", "?", "\\r", "@0.6", "?", "look deeper\\r", "@0.5", "?", "\\x1b", "@0.5", "\\x1b[97;6u", "@0.5", "?", "\\x1b", "@6", "?", "\\x03", "\\x03", "@0.3"];
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env: { ...process.env, PI: pi } });
		running.add(child);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		await new Promise((ok) => child.on("close", ok));
		running.delete(child);
		assert.match(out, /Subagents \(0\/1\)/, out);
		assert.match(out, /digger \[anthropic/, out);
		assert.match(out, /│ Subagents 1\/1/, out);
		assert.match(out, /◀ Leader/, out);
		assert.match(out, /digger is working/, out);
		await until(() => seen.some((q) => isChild(q.body) && texts(q.body).includes("look deeper")), () => "the child never heard it: " + out);
	},
	async "subagent: the mouse wheel scrolls an open session on the full screen"() {
		const at = setup({ ".pi-blood/settings.json": { tuiMode: "fullscreen", fullscreenWheelScrollLines: 3 } });
		const long = Array.from({ length: 90 }, (_, i) => `line ${i}.`).join("\n\n");
		team([script_of('// @title: Start a digger\nreturn await tools.subagent({ agent: "digger", task: "DIG" })'), { text: "waiting" }, { text: "noted" }], () => ({ text: long }));
		const steps = ["@1", "go\\r", "@3", "/subagents peek\\r", "@0.5", "\\r", "@1", "?", "\\x1b[<64;10;10M", "@0.4", "\\x1b[<64;10;10M", "@0.4", "?", "\\x1b[<65;10;10M", "@0.4", "\\x1b[<65;10;10M", "@0.4", "?", "\\x1b", "\\x03", "\\x03", "@0.3"];
		const child = spawn("python3", ["-I", join(root, "test/tui.py"), base, at.home, ...steps], { env: { ...process.env, PI: pi } });
		running.add(child);
		let out = "";
		child.stdout.on("data", (d) => (out += d));
		child.stderr.on("data", (d) => (out += d));
		await new Promise((ok) => child.on("close", ok));
		running.delete(child);
		assert.match(out, /◀ Leader/, out);
		assert.match(out, /6 lines above live/, out);
		// The footer's second row is the last of the screen.
		assert.match(out, /lines above live[^]*?▪ claude-[^\n]*\n[^\n]*↓[^\n]*\/[0-9.]+[kM]/, out);
	},
	async "subagent: a failed task is resumed in its session, and the runs come back with the session"() {
		const at = setup();
		let fail = true;
		team([
			script_of('const r = await tools.subagent({ agent: "a", task: "FLAKY", autoAwait: true }); store("run", /run_[0-9a-z]+_[0-9a-f]+/.exec(r)[0]); return r'),
			script_of('await tools.resume_subagent({ runId: load("run"), taskId: "task_1" }); return await tools.await_subagent({ runId: load("run") })'),
			{ text: "done" },
			script_of('return await tools.subagent_result({ runId: load("run") })'),
			{ text: "done" },
		], (sent) => (fail ? ((fail = false), { status: 400, error: "model is out of credit" }) : { text: texts(sent).includes("Resume where you left off") ? "finished after all" : "no recap" }));
		const first = await run(at, ["-p", ...M, "go"]);
		assert.equal(first.code, 0, first.err);
		assert.match(JSON.stringify(seen.filter((q) => !isChild(q.body))[1].body.messages), /out of credit/);
		assert.match(leaderResult(), /finished after all/);
		const again = await run(at, ["-p", ...M, "-c", "what did it say"]);
		assert.equal(again.code, 0, again.err);
		assert.match(leaderResult(), /finished after all/);
	},
	async "subagent: a model the provider rejects gives way to the leader's, with a note; an unknown one starts nothing"() {
		const at = setup();
		team([script_of('return [await tools.subagent({ agent: "a", task: "T", model: "anthropic/claude-haiku-4-5", autoAwait: true }), await tools.subagent({ agent: "a", task: "T", model: "nope/x" }).catch((e) => e.message)].join("\\n")'), { text: "done" }], () => ({ text: "answered" }));
		const reply = script;
		script = (sent) => (sent.model.includes("haiku") ? { status: 403, error: "MODEL_NOT_IN_PLAN" } : reply(sent));
		const r = await run(at, ["-p", ...M, "go"]);
		assert.equal(r.code, 0, r.err);
		const got = leaderResult();
		assert.match(got, /anthropic\/claude-haiku-4-5 failed preflight \(.*MODEL_NOT_IN_PLAN.*\); using session model anthropic\/claude-opus-5-5/);
		assert.match(got, /answered/);
		assert.match(got, /Task task_1 \(a\): Model not found: nope\/x/);
		assert.equal(seen.filter((q) => isChild(q.body)).length, 1);
	},
	async "subagent: --api-key goes to no child on another provider"() {
		const other = await gateway();
		const at = setup({ ".pi-blood/models.json": { providers: { gateway: { baseUrl: `${other.url}/v1`, apiKey: "gateway-key", api: "openai-completions", models: [{ id: "cc/small" }] } } } });
		const leader = [script_of('return await tools.subagent({ agent: "a", task: "TASK-A", model: "gateway/cc/small", autoAwait: true })'), { text: "done" }];
		script = (sent) => (sent.model === "cc/small" ? { text: "answer A" } : leader.shift());
		const r = await run(at, ["-p", "--model", "anthropic/claude-opus-5-5", "--api-key", "leader-only-key", "go"]);
		assert.equal(r.code, 0, r.err);
		assert.ok(other.asked.some((q) => q.child));
		assert.deepEqual([...new Set(other.asked.map((q) => q.auth))], ["Bearer gateway-key"]);
		other.close();
	},
	async "subagent: --api-key reaches a child in neither its arguments nor its commands' environment"() {
		for (const [model, key, env] of [
			["anthropic/claude-opus-5-5", "ordinary-argv-key", {}],
		]) {
			const at = setup();
			const leader = [script_of('return await tools.subagent({ agent: "a", task: "TASK-A", tools: ["bash"], autoAwait: true })'), { text: "done" }];
			const commands = [];
			let asked = 0, printed = "";
			seen = [];
			script = (sent) => {
				if (!JSON.stringify([sent.system, sent.messages]).includes("You are running as a subagent")) return leader.shift() ?? { text: "(leader done)" };
				commands.push(...execFileSync("ps", ["-axww", "-o", "command"], { encoding: "utf8" }).split("\n").filter((l) => l.includes("--no-extensions") && l.includes(at.home)));
				if (asked++ === 0) return { calls: [["bash", { command: "env; echo ENV-END" }]] };
				printed = JSON.stringify(sent.messages.at(-1));
				return { text: "answer A" };
			};
			const r = await run(at, ["-p", "--model", model, "--api-key", key, "go"], { env });
			assert.equal(r.code, 0, r.err);
			const auth = seen.filter((q) => isChild(q.body)).map((q) => q.headers["x-api-key"]);
			assert.deepEqual(auth, [key, key]);
			assert.ok(commands.length > 0 && !commands.some((c) => c.includes(key)), commands.join("\n"));
			assert.match(printed, /PI_BLOOD_SUBAGENT=1.*ENV-END/);
			assert.ok(!printed.includes(key) && !printed.includes("PI_BLOOD_RUN_KEY"), printed);
		}
	},
};

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
	if (!name.includes(process.argv[2] ?? "")) continue;
	// Pseudo-terminals of Python, programs that are shell scripts, and `ps` are on Unix only.
	if (windows && /tui\.py|"-c", driver|bin\/claude|bin\/gh|"ps"|"\/bin\/sh"/.test(String(test))) { console.log("skip " + name); continue; }
	const late = new Promise((_, no) => setTimeout(() => no(new Error("no end in time")), 240000 * SLOW).unref());
	try { await Promise.race([test(), late]); console.log("ok   " + name); } catch (error) { failed++; console.log("FAIL " + name + "\n" + String(error.stack).split("\n").slice(0, 14).join("\n")); }
}
model.close();
model.closeAllConnections();
for (const home of homes) rmSync(home, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
