// A mock release endpoint for tests: `node fake-http.mjs <dir>` answers from `<dir>/answers`, one JSON
// `{status?, body?, drop?}` a line, the last one repeating, and writes each request to `<dir>/requests`.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const dir = process.argv[2];
let next = 0;
const server = createServer((req, res) => {
	const answers = readFileSync(`${dir}/answers`, "utf8").split("\n").filter(Boolean);
	const answer = JSON.parse(answers[Math.min(next++, answers.length - 1)]);
	appendFileSync(`${dir}/requests`, `${JSON.stringify({ url: req.url, headers: req.headers })}\n`);
	if (answer.drop) return req.socket.destroy();
	if (answer.hang) return;
	res.writeHead(answer.status ?? 200, { "content-type": "application/json", connection: "close" });
	res.end(answer.body ?? "");
});
server.listen(0, "127.0.0.1", () => writeFileSync(`${dir}/port`, `${server.address().port}\n`));
// A test that fails cannot stop its server.
setTimeout(() => process.exit(0), 60000);
