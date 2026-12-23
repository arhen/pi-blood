// git merge driver for the ledgers: merges row by row. Usage: merge-tsv.mjs base ours theirs
import { readFileSync, writeFileSync } from "node:fs";
const [base, ours, theirs] = process.argv.slice(2, 5).map((f) => readFileSync(f, "utf8").split("\n"));
const key = (l) => l.split("\t").slice(0, 2).join("\t"), status = (l) => l.split("\t")[2];
const index = (ls) => {
	const m = new Map(), seen = {};
	for (const l of ls) { const k = key(l); seen[k] = (seen[k] ?? 0) + 1; m.set(`${k}#${seen[k]}`, l); }
	return m;
};
const [b, o, t] = [base, ours, theirs].map(index);
let bad = 0;
if (o.size !== t.size || [...o.keys()].some((k) => !t.has(k))) bad = 1; // rows came or went: a person decides
else {
	const out = [];
	for (const [k, mine] of o) {
		const old = b.get(k), other = t.get(k);
		if (mine === other || other === old) out.push(mine);
		else if (mine === old || status(mine) === "pending") out.push(other);
		else if (status(other) === "pending" || status(mine) === status(other)) out.push(mine);
		else { bad = 1; break; } // ported against na
	}
	if (!bad) writeFileSync(process.argv[3], out.join("\n"));
}
process.exit(bad);
