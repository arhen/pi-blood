// A Radius-like gateway (`/decision`, `/image`) and a System One endpoint (`/systemone`) for the parity tests.
// argv[2] is JSON: { log, port }. A state text or prompt of "explode" answers 400, which is not retried.
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const script = JSON.parse(process.argv[2]);
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

// Answers to `/decision` wait until four calls are open or no other comes, so that `active` shows how many ran at once.
let active = 0;
let held = [];
let timer;
const release = () => { for (const go of held.splice(0)) go(); };
const together = (go) => {
	held.push(go);
	clearTimeout(timer);
	if (held.length >= 4) setTimeout(release, 100);
	else timer = setTimeout(release, 300);
};

const server = createServer((request, response) => {
	let body = "";
	request.on("data", (d) => (body += d)).on("end", () => {
		const sent = JSON.parse(body);
		const path = request.url.split("/").at(-1);
		appendFileSync(script.log, `${JSON.stringify({ path: request.url, key: request.headers.authorization, secret: request.headers["x-secret"], body: sent })}\n`);
		if (path === "decision") active++;
		appendFileSync(`${script.log}-active`, `${active}\n`);
		const answer = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
		const json = (status, value) => (path === "decision" ? together(() => { active--; answer(status, value); }) : answer(status, value));
		const state = sent.context?.state ?? sent.state;
		const prompt = sent.context?.input?.find((b) => b.type === "text")?.text;
		if (path === "decision") {
			if (state.text === "explode") return json(400, { error: { message: "classifier exploded" } });
			return json(200, { answers: { approved: { type: "bool", probability: state.text === "good" ? 0.9 : 0.1 } }, usage: { input: 300, output: 0, cost: { total: 0.001 } } });
		}
		if (path === "systemone") return json(200, { id: "one", answers: { approved: { type: "noul", noul: 0.75 } }, usage: { input_tokens: 1000000, output_tokens: 0 } });
		if (prompt === "explode") return json(400, { error: { message: "painter exploded" } });
		return json(200, { output: [{ type: "text", text: `painted ${prompt}` }, { type: "image", data: PNG, mimeType: "image/png" }], usage: { input: 100, output: 0, cost: { total: 0.04 } } });
	});
});
server.listen(0, "127.0.0.1", () => writeFileSync(script.port, `${server.address().port}\n`));
