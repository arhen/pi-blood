// Marks ledger rows: node bench/ledger-fill.mjs <lane> <upstream file suffix> [test file] [line=status:value ...]
// With a test file, a row whose title names a test in it is marked ported.
import { readFileSync, writeFileSync } from "node:fs";
const [lane, suffix, testFile, ...over] = process.argv.slice(2);
const names = new Set(testFile && testFile !== "-" ? [...readFileSync(testFile, "utf8").matchAll(/^test "((?:\\.|[^"\\])+)"/gm)].map((m) => m[1]) : []);
const marks = new Map(over.map((o) => { const i = o.indexOf("="); return [o.slice(0, i), o.slice(i + 1)]; }));
const path = `parity/${lane}.tsv`;
const out = readFileSync(path, "utf8").split("\n").map((line) => {
	const [id, title] = line.split("\t");
	if (!title || !id.split(":")[0].endsWith(suffix)) return line;
	const mark = marks.get(id.split(":").pop());
	if (mark) {
		const [status, ...rest] = mark.split(":");
		const value = rest.join(":");
		return [id, title, status, status === "ported" ? value : "", status === "ported" ? "" : value].join("\t");
	}
	return names.has(title) ? [id, title, "ported", title, ""].join("\t") : line;
});
writeFileSync(path, out.join("\n"));
for (const line of out) { const f = line.split("\t"); if (f[1] && f[0].split(":")[0].endsWith(suffix) && f[2] === "pending") console.log("pending", f[0].split(":").pop(), f[1]); }
