// Local Anthropic-shaped SSE server. First request asks for one tool call, the next streams DELTAS text deltas.
import { createServer } from "node:http";

const deltas = Number(process.env.DELTAS ?? 2000);
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const start = {
	type: "message_start",
	message: { id: "m", type: "message", role: "assistant", model: "mock", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } },
};
const finish = (reason) => [
	{ type: "content_block_stop", index: 0 },
	{ type: "message_delta", delta: { stop_reason: reason, stop_sequence: null }, usage: { output_tokens: 20 } },
	{ type: "message_stop" },
];
const call = sse([
	start,
	{ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_1", name: "bash", input: {} } },
	{ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"command":"echo tool-ran"}' } },
	...finish("tool_use"),
]);
const answer = sse([
	start,
	{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	...Array.from({ length: deltas }, (_, i) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `word${i} ` } })),
	...finish("end_turn"),
]);

createServer((req, res) => {
	let body = "";
	req.on("data", (d) => (body += d));
	req.on("end", () => {
		if (process.env.LOG) console.error(req.method, req.url, body.length);
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.end(body.includes('"tool_result"') ? answer : call);
	});
}).listen(Number(process.env.PORT ?? 8787), "127.0.0.1");
