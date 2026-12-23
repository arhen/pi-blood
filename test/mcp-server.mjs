// A small MCP server. Stdio by default; `http <port>` serves streamable HTTP. `modern` speaks only the stateless revision.
import { createServer } from "node:http";
const args = process.argv.slice(2);
const modern = args.includes("modern");
const tools = [
	{ name: "add", description: "Add two numbers", inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] }, outputSchema: { type: "object", properties: { sum: { type: "number" } } } },
	{ name: "get-env", description: "Read the server's TOKEN", inputSchema: { type: "object" } },
	{ name: "slow", description: "Wait, then answer", inputSchema: { type: "object" } },
	{ name: "boom", description: "Always fails", inputSchema: { type: "object" } },
];
async function answer({ method, params = {} }) {
	if (method === "initialize") {
		if (modern) throw { code: -32601, message: "Method not found" };
		return { protocolVersion: "2025-11-25", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "t", version: "1" }, instructions: "Adds numbers for tests" };
	}
	if (modern && params._meta?.["io.modelcontextprotocol/protocolVersion"] !== "2026-07-28") throw { code: -32020, message: "missing meta" };
	if (method === "server/discover") return { supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, instructions: "Modern" };
	if (method === "tools/list") return params.cursor ? { tools: tools.slice(2) } : { tools: tools.slice(0, 2), nextCursor: "p2" };
	if (method === "resources/list") return { resources: [{ uri: "note://1", name: "Note" }] };
	if (method === "resources/read") return { contents: [{ uri: params.uri, text: "note body" }] };
	if (method === "tools/call") {
		const { name, arguments: a = {} } = params;
		if (name === "add") return { content: [{ type: "text", text: String(a.a + a.b) }], structuredContent: { sum: a.a + a.b } };
		if (name === "get-env") return { content: [{ type: "text", text: process.env.TOKEN ?? "none" }] };
		if (name === "slow") { await new Promise((r) => setTimeout(r, 400)); return { content: [{ type: "text", text: "done" }] }; }
		return { content: [{ type: "text", text: "it broke" }], isError: true };
	}
	throw { code: -32601, message: "Method not found" };
}
const reply = async (m) => {
	try { return { jsonrpc: "2.0", id: m.id, result: await answer(m) }; } catch (error) { return { jsonrpc: "2.0", id: m.id, error }; }
};
if (args.includes("http")) {
	createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d)).on("end", async () => {
			if (process.env.AUTH && req.headers.authorization !== process.env.AUTH) return res.writeHead(401).end("no");
			if (req.method === "DELETE") return res.writeHead(200).end();
			// The GET stream stays open, so the program must end it to exit.
			if (req.method === "GET") return res.writeHead(200, { "content-type": "text/event-stream" }).flushHeaders();
			const m = JSON.parse(body);
			if (m.method !== "initialize" && req.headers["mcp-session-id"] !== "s1") return res.writeHead(400).end("no session");
			if (m.id === undefined) return res.writeHead(202).end();
			const r = JSON.stringify(await reply(m));
			if (m.method === "tools/call") { res.writeHead(200, { "content-type": "text/event-stream" }); res.end(`data: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\n\ndata: ${r}\n\n`); }
			else { res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "s1" }); res.end(r); }
		});
	}).listen(Number(args[args.indexOf("http") + 1]), "127.0.0.1");
} else {
	let held = "";
	console.error("server log line");
	process.stdin.on("data", (d) => {
		held += d;
		const lines = held.split("\n");
		held = lines.pop();
		for (const line of lines) {
			const m = JSON.parse(line);
			if (m.id !== undefined) reply(m).then((r) => process.stdout.write(JSON.stringify(r) + "\n"));
		}
	}).on("end", () => process.exit(0));
}
