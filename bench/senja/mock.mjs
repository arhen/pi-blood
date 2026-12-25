import { createServer } from "node:http";
const ev = (x) => `event: ${x.type}\ndata: ${JSON.stringify(x)}\n\n`, nap = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (t) => ({ think: t }), C = (name, input) => ({ name, input }), X = (t) => ({ text: t });
const turns = {
  same: [[T("Note one."), C("read", { path: "a.txt" })], [T("Note two."), C("read", { path: "b.txt" })], [T("Note three."), C("bash", { command: "sleep 1; echo one" })], [T("Note four."), C("bash", { command: "sleep 1; echo two" })], [T("Note five."), X("All done.")]],
  inner: [[T("Note A."), C("read", { path: "a.txt" }), T("Note B."), C("read", { path: "b.txt" }), T("Note C."), C("bash", { command: "sleep 1; echo x" })], [X("Prose between."), C("bash", { command: "sleep 1; echo y" })], [X("Done.")]],
  fail: [[T("One."), C("bash", { command: "sleep 1; echo a" })], [T("Two."), C("bash", { command: "echo boom; exit 3" })], [T("Three."), C("bash", { command: "sleep 1; echo c" })], [X("Done.")]],
  code: [[T("Plan."), C("codemode", { code: "// @title: Read both files\nawait tools.read({ path: 'a.txt' });\nawait tools.read({ path: 'b.txt' });\ntext('ok');" })], [T("Again."), C("codemode", { code: "// @title: Count them\ntext(2);" })], [X("Done.")]],
  edit: [[T("Write."), C("write", { path: "n.txt", content: "one\ntwo\nthree\n" })], [T("Edit."), C("edit", { path: "n.txt", edits: [{ oldText: "two", newText: "2\n2b" }] })], [T("Again."), C("edit", { path: "a.txt", edits: [{ oldText: "alpha", newText: "ALPHA" }] })], [X("Done.")]],
  many: [0, 1, 2, 3].map((t) => t === 3 ? [X("Done.")] : [T("Batch " + t + "."), C("read", { path: "a.txt" }), C("read", { path: "b.txt" }), C("read", { path: "a.txt" }), C("read", { path: "b.txt" })]),
  double: [[T("First."), T("Second."), C("read", { path: "a.txt" })], [T("Third."), T("Fourth."), C("read", { path: "b.txt" })], [T("Fifth."), T("Sixth."), X("Done.")]],
  mixed: [[T("Think."), X("Some prose."), C("bash", { command: "sleep 1; echo m" })], [T("More."), C("bash", { command: "sleep 1; echo n" })], [X("Done.")]],
  long: [[T("Think first."), X("Para one is here.\n\nPara two follows.\n\n- item a\n- item b\n\nThe end.")]],
  esc: [[T("Slow."), C("bash", { command: "echo start; sleep 30" })], [X("Done.")]],
  resume: [[T("One."), C("read", { path: "a.txt" })], [T("Two."), C("read", { path: "b.txt" }), C("bash", { command: "echo boom; exit 3" })], [T("Three."), X("Some prose."), C("write", { path: "n.txt", content: "one\ntwo\n" })], [T("Four."), X("All done.")]],
  par: [[T("Note P."), C("bash", { command: "sleep 2; echo slow" }), C("bash", { command: "sleep 0.5; echo fast" }), C("read", { path: "a.txt" })], [T("Note Q."), C("read", { path: "b.txt" })], [X("Done.")]],
}[process.argv[2]];
createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", async () => {
  if (q.method !== "POST" || !q.url.includes("/messages")) return r.writeHead(404).end();
  const n = JSON.parse(b).messages.filter((m) => m.role === "assistant").length; const blocks = turns[n] ?? [X("over")];
  r.writeHead(200, { "content-type": "text/event-stream" }); r.write(ev({ type: "message_start", message: { id: "m" + n, role: "assistant", content: [], usage: { input_tokens: 1, output_tokens: 1 } } }));
  for (const [i, k] of blocks.entries()) {
    const send = async (start, type, key, s) => { r.write(ev({ type: "content_block_start", index: i, content_block: start })); const h = Math.ceil(s.length / 3); for (let j = 0; j < s.length; j += h) { r.write(ev({ type: "content_block_delta", index: i, delta: { type, [key]: s.slice(j, j + h) } })); await nap(300); } if (k.think) r.write(ev({ type: "content_block_delta", index: i, delta: { type: "signature_delta", signature: "s" + i } })); r.write(ev({ type: "content_block_stop", index: i })); };
    if (k.think) await send({ type: "thinking", thinking: "" }, "thinking_delta", "thinking", k.think);
    else if (k.text) await send({ type: "text", text: "" }, "text_delta", "text", k.text);
    else await send({ type: "tool_use", id: `t${n}_${i}`, name: k.name, input: {} }, "input_json_delta", "partial_json", JSON.stringify(k.input));
  }
  r.end(ev({ type: "message_delta", delta: { stop_reason: blocks.some((k) => k.name) ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } }) + ev({ type: "message_stop" }));
}); }).listen(+process.argv[3], "127.0.0.1", () => console.log("up"));
