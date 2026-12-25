// The user's own pi extensions that became part of pi-blood: one row per test case, in parity/own/<feature>.tsv.
//   node parity/own.mjs build    adds missing rows as pending; keeps what is filled in
// `ledger.mjs check` runs `check` below, so a false claim stops a landing.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const COMMIT = "ed50bb6c";
const repo = process.env.PI_EXTENSIONS ?? join(homedir(), "Code/personal/pi-extensions");
const dir = join(resolve(import.meta.dirname, ".."), "parity/own");
const FEATURES = { subagent: "packages/core/pi-core-subagent", goal: "packages/core/pi-core-goal", mode: "packages/add/pi-add-mode", senja: "packages/add/pi-senja", "9router": "packages/add/pi-add-9router" };
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 26 });
const read = (f) => existsSync(join(dir, f + ".tsv")) ? readFileSync(join(dir, f + ".tsv"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => { const [id, title, status = "pending", test = "", note = ""] = l.split("\t"); return { id, title, status, test, note }; }) : [];

function cases(feature) {
	const at = FEATURES[feature], out = new Map();
	for (const f of git("ls-tree", "-r", "--name-only", COMMIT, at + "/").split("\n").filter((p) => p.endsWith(".test.ts"))) {
		const src = git("show", `${COMMIT}:${f}`);
		for (const m of src.matchAll(/^[ \t]*(?:it|test)(?:\.(?:each|skipIf|if|concurrent|skip|only|todo))*\s*[(<`]/gm)) {
			const line = src.slice(0, m.index + m[0].search(/\S/)).split("\n").length;
			const title = (/(?:\(|,|\)\()\s*(["'`])((?:\\.|(?!\1).)+)\1\s*,/s.exec(src.slice(m.index, m.index + 3000))?.[2] ?? "(computed title)").replace(/\s+/g, " ").slice(0, 200);
			out.set(`${f.slice(at.length + 1)}:${line}`, title);
		}
	}
	return out;
}
export function check(names, reasons, say) {
	const sum = {};
	for (const feature of Object.keys(FEATURES)) {
		const t = (sum[feature] = { cases: 0, ported: 0, na: 0, pending: 0 }), all = cases(feature), rows = read(feature), have = new Set(rows.map((r) => r.id));
		for (const id of all.keys()) if (!have.has(id)) say(`${id} is missing from own/${feature}.tsv`);
		for (const r of rows) {
			t.cases++; t[r.status] = (t[r.status] ?? 0) + 1;
			if (!all.has(r.id)) say(`own/${feature}: ${r.id} is not a case`);
			else if (r.status === "ported") { if (!names.has(r.test)) say(`own/${feature} ${r.id}: no Blood test is named "${r.test}"`); }
			else if (r.status === "na") { if (!reasons[r.note.split(":")[0]]) say(`own/${feature} ${r.id}: "${r.note}" is not a listed reason`); }
			else if (r.status !== "pending") say(`own/${feature} ${r.id}: status "${r.status}"`);
		}
	}
	return sum;
}
if (process.argv[1] === import.meta.filename && process.argv[2] === "build") {
	mkdirSync(dir, { recursive: true });
	for (const feature of Object.keys(FEATURES)) {
		const old = new Map(read(feature).map((r) => [r.id, r]));
		const rows = [...cases(feature)].map(([id, title]) => { const o = old.get(id); return [id, title, o?.status ?? "pending", o?.test ?? "", o?.note ?? ""].join("\t"); });
		writeFileSync(join(dir, feature + ".tsv"), "# case\ttitle\tstatus\tblood test\tnote\n" + rows.join("\n") + "\n");
		console.log(feature, rows.length);
	}
}
