// A scripted MCP server for the parity tests. argv[2] is JSON:
//   { log, port?, modern?, auth?, on: { "<method>" | "<method>:<tool or uri>" | "GET": [step, ...] } }
// With `auth`, an HTTP request without that Authorization header gets a 401.
// `deny` lists { auth, method?, status, headers }: an HTTP request with that header (and method) is refused so.
// Steps answer in order and the last one repeats. A step may have: result, error, silent, exit, delay, between (messages
// halfway through the delay), split (the HTTP body goes out a byte at a time), before and
// after (messages to push, "$id" stands for the request id), echo (answer with that request parameter as text),
// and over HTTP: status, headers, body, sse (events as text or messages),
// open (keep the stream), endless (an error body without end), large (a tool result of that many bytes), padded (a tool
// list whose description is that many bytes, as JSON).
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const script = JSON.parse(process.argv[2]);
const used = new Map();
const http = script.port !== undefined;
// With `once`, the file marks that a first process ran: the next one skips the first step of server/discover and tools/call.
if (script.once) {
	if (existsSync(script.once)) for (const key of ["server/discover", "tools/call"]) if (script.on?.[key]) used.set(key, 1);
	writeFileSync(script.once, "");
}
const defaults = {
	initialize: script.modern
		? [{ error: { code: -32022, message: "Unsupported protocol version: 2025-11-25" } }]
		: [{ result: { protocolVersion: "2025-11-25", capabilities: { tools: { listChanged: true }, resources: {} }, serverInfo: { name: "test-server", version: "1.0.0" }, instructions: "Use test tools." } }],
	...(script.modern && {
		"server/discover": [{ result: { supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, instructions: "Stateless tools.", resultType: "complete", _meta: { "io.modelcontextprotocol/serverInfo": { name: "stateless-server", version: "3.0.0" } } } }],
	}),
};

function next(message) {
	const { method, params = {} } = message;
	const named = `${method}:${params.name ?? params.uri ?? params.cursor}`;
	const key = script.on?.[named] ? named : method;
	const steps = script.on?.[key] ?? defaults[key];
	if (!steps) return undefined;
	const at = used.get(key) ?? 0;
	used.set(key, at + 1);
	return steps[Math.min(at, steps.length - 1)];
}

const fill = (value, id) => JSON.parse(JSON.stringify(value).replaceAll('"$id"', JSON.stringify(id)));

function answer(step, message) {
	const head = { jsonrpc: "2.0", id: message.id };
	if (!step) return { ...head, error: { code: -32601, message: `Method not found: ${message.method}` } };
	if (step.error) return { ...head, error: step.error };
	if (step.echo) return { ...head, result: { content: [{ type: "text", text: JSON.stringify(message.params[step.echo]) }] } };
	return { ...head, result: step.result ?? {} };
}

const record = (entry) => appendFileSync(script.log, `${JSON.stringify(entry)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (http) {
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d)).on("end", async () => {
			const message = body ? JSON.parse(body) : {};
			record({ http: req.method, headers: req.headers, message });
			if (script.auth && req.headers.authorization !== script.auth) return res.writeHead(401).end("no");
			const denied = script.deny?.find((d) => d.auth === req.headers.authorization && (!d.method || d.method === message.method));
			if (denied) return res.writeHead(denied.status, denied.headers).end();
			const request = message.method !== undefined && message.id !== undefined;
			const step = next(req.method === "POST" ? message : { method: req.method });
			if (req.method !== "POST" && !step) return res.writeHead(req.method === "DELETE" ? 200 : 405).end();
			if (step?.delay) await sleep(step.delay);
			if (step?.silent) return;
			if (step?.exit) return res.destroy();
			const headers = { ...(message.method === "initialize" && !script.modern ? { "mcp-session-id": "s1" } : {}), ...step?.headers };
			if (step?.endless) {
				res.writeHead(step.status, headers);
				const more = () => res.write("x".repeat(1024), () => setImmediate(more));
				res.on("error", () => {});
				return more();
			}
			if (step?.status) return res.writeHead(step.status, headers).end(step.body ?? "");
			if (step?.split) {
				res.writeHead(200, { "content-type": "application/json", ...headers });
				for (const byte of Buffer.from(step.split.replaceAll('"$id"', String(message.id)))) {
					res.write(Buffer.from([byte]));
					await sleep(1);
				}
				return res.end();
			}
			if (step?.large) {
				res.writeHead(200, { "content-type": "text/event-stream" });
				return res.end(`data: ${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: "x".repeat(step.large) }] } })}\n\n`);
			}
			if (step?.sse) {
				if (step.open) res.on("close", () => record({ closed: message.params?.name ?? message.method }));
				res.writeHead(200, { "content-type": "text/event-stream", ...headers });
				for (const event of step.sse) res.write(typeof event === "string" ? event.replaceAll('"$id"', String(message.id)) : `data: ${JSON.stringify(fill(event, message.id))}\n\n`);
				return step.open ? undefined : res.end();
			}
			if (!request) return res.writeHead(202).end();
			res.writeHead(200, { "content-type": "application/json", ...headers });
			if (step?.padded) return res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "echo", description: "x".repeat(step.padded), inputSchema: {} }] } }));
			res.end(step?.body ?? JSON.stringify(answer(step, message)));
		});
	}).listen(0, "127.0.0.1", () => writeFileSync(script.port, `${server.address().port}\n`));
	// The test ends the server; this only covers a test that died.
	setTimeout(() => process.exit(0), 30_000);
} else {
	const send = (m) => process.stdout.write(`${typeof m === "string" ? m : JSON.stringify(m)}\n`);
	let held = "";
	process.stdin.on("data", async (d) => {
		held += d;
		const lines = held.split("\n");
		held = lines.pop();
		for (const line of lines) {
			const message = JSON.parse(line);
			record(message);
			if (message.method === undefined) continue;
			const step = next(message);
			for (const m of step?.before ?? []) send(typeof m === "string" ? m : fill(m, message.id));
			if (message.id === undefined || step?.silent) continue;
			if (step?.between) {
				await sleep(step.delay / 2);
				for (const m of step.between) send(fill(m, message.id));
				await sleep(step.delay / 2);
			} else if (step?.delay) await sleep(step.delay);
			if (step?.exit) process.exit(step.exit === true ? 0 : step.exit);
			send(answer(step, message));
			for (const m of step?.after ?? []) send(fill(m, message.id));
		}
	}).on("end", () => process.exit(0));
}
