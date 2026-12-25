// An MCP server with one tool, `meet`: it answers once every other call it waits for has started, which only calls
// that run at the same time can do. Stdio when run; `meet` and `serve` are also used in-process by e2e.mjs.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export async function meet(dir, me, others) {
	writeFileSync(join(dir, me), "");
	for (let i = 0; i < 160; i++) {
		if (others.every((o) => existsSync(join(dir, o)))) return `met ${me}`;
		await new Promise((r) => setTimeout(r, 50));
	}
	return `alone ${me}: ${others.filter((o) => !existsSync(join(dir, o)))} never started`;
}

export async function serve({ id, method, params }, dir) {
	const result = method === "initialize" ? { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "meet", version: "1" } }
		: method === "tools/list" ? { tools: [{ name: "meet", description: "Meet", inputSchema: { type: "object", properties: { me: { type: "string" }, others: { type: "array", items: { type: "string" } } }, required: ["me", "others"] } }] }
		: method === "tools/call" ? { content: [{ type: "text", text: await meet(dir, params.arguments.me, params.arguments.others) }] }
		: undefined;
	return result ? { jsonrpc: "2.0", id, result } : { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
}

if (process.argv[1] === import.meta.filename) {
	let held = "";
	process.stdin.on("data", (d) => {
		const lines = (held += d).split("\n");
		held = lines.pop();
		for (const line of lines) {
			const m = JSON.parse(line);
			if (m.id !== undefined) serve(m, process.argv[2]).then((r) => process.stdout.write(JSON.stringify(r) + "\n"));
		}
	}).on("end", () => process.exit(0));
}
