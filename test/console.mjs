// Drives pi-blood in a Windows console. Usage: node test/console.mjs <pi-blood.exe> <folder with node_modules/@lydell/node-pty>
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const [program, at] = process.argv.slice(2);
const pty = createRequire(resolve(at, "x.js"))("@lydell/node-pty");
const asked = [];
const model = createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d));
	req.on("end", () => {
		if (!req.url.includes("/messages")) return res.writeHead(404).end();
		asked.push(JSON.parse(body));
		const events = [
			{ type: "message_start", message: { usage: { input_tokens: 10, output_tokens: 1 } } },
			{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
			{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "REPLY-" + asked.length } },
			{ type: "content_block_stop", index: 0 },
			{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
			{ type: "message_stop" },
		];
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end(events.map((e) => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""));
	});
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));
const home = mkdtempSync(join(tmpdir(), "pi-console-"));
mkdirSync(join(home, "work"));
const env = { ...process.env, HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: "k", ANTHROPIC_BASE_URL: "http://127.0.0.1:" + model.address().port, PI_OFFLINE: "1", BROWSER: "none" };
delete env.CI;
const child = pty.spawn(resolve(program), ["--model", "anthropic/claude-opus-5-5"], { name: "xterm-256color", cols: 90, rows: 30, cwd: join(home, "work"), env });
let raw = "", code;
child.onData((d) => (raw += d));
child.onExit((e) => (code = e.exitCode));
const plain = (from) => raw.slice(from).replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]/g, "");
const until = async (what, test, ms = 20000) => {
	const end = Date.now() + ms;
	while (!test()) {
		if (Date.now() > end) throw new Error("no " + what + "; exit " + code + "; the screen got:\n" + JSON.stringify(raw.slice(-3000)));
		await new Promise((ok) => setTimeout(ok, 50));
	}
	console.log("ok   " + what);
};
let failed = 0;
try {
	await until("start", () => plain(0).includes("pi-blood v"));
	child.write("h\u00e9llo \u{1f600}");
	await until("typed text", () => plain(0).includes("h\u00e9llo"));
	child.write("\r");
	await until("a reply", () => plain(0).includes("REPLY-1"));
	assert.match(JSON.stringify(asked[0].messages), /h\u00e9llo \u{1f600}/u);
	let from = raw.length;
	child.resize(60, 24);
	await until("a new size", () => raw.length > from && plain(from).includes("\u2500".repeat(20)) && !plain(from).includes("\u2500".repeat(70)));
	child.write("!echo from-$((40+2))\r");
	await until("a command", () => plain(0).includes("from-42"));
	child.write("again\r");
	await until("a second reply", () => plain(0).includes("REPLY-2"));
	from = raw.length;
	child.write("\x1a");
	await until("no suspend", () => plain(from).includes("not supported on Windows"));
	child.write("/quit\r");
	await until("the end", () => code !== undefined);
	assert.equal(code, 0);
} catch (error) { failed = 1; console.log("FAIL " + error.stack); }
if (code === undefined) child.kill();
model.close();
model.closeAllConnections();
try { rmSync(home, { recursive: true, force: true }); } catch {}
process.exit(failed);
