// Compares edit matching, truncation and file globs with the installed upstream on random input.
// node bench/tools-fuzz.mjs <pi-coding-agent/dist> <out.jsonl> [count] [seed], then:
// TOOLS_FUZZ=<out.jsonl> blood test -k 'agree with upstream on random'
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const [dist, out, count = "3000", seed = "1"] = process.argv.slice(2);
const diff = await import(dist + "/core/tools/edit-diff.js");
const cut = await import(dist + "/core/tools/truncate.js");
let s = Number(seed);
const n = (k) => ((s = (s * 1103515245 + 12345) % 2147483648), Math.floor((s / 2147483648) * k));
const pick = (a) => a[n(a.length)];
const many = (k, f) => Array.from({ length: k }, f);
const lines = [];

const atoms = ["a", "b", "x", " ", "  ", "'", "\u2019", '"', "\u201c", "-", "\u2014", "\u00a0", "\u3000", "é", "e\u0301", "Ａ", "ﬁ", "😀", "\t", "(", "（", "}", "1"];
const ends = ["\n", "\n", "\n", "\r\n", "\r", ""];
for (let i = 0; i < Number(count); i++) {
	const line = () => many(n(6), () => pick(atoms)).join("") + (n(6) === 0 ? "   " : "");
	const raw = (n(10) === 0 ? "\ufeff" : "") + many(1 + n(14), () => line() + pick(ends)).join("");
	const normal = diff.normalizeToLF(raw.replace(/^\ufeff/, ""));
	const retype = (t) => (n(2) ? t : diff.normalizeForFuzzyMatch(t));
	const edits = many(1 + n(3), () => {
		const at = n(normal.length + 1);
		const old = n(12) === 0 ? line() : retype(normal.slice(at, at + 1 + n(14)));
		return { oldText: old, newText: n(3) === 0 ? "" : many(n(3), line).join(pick(["\n", "\r\n"])) + pick(["", "\n"]) };
	});
	// Slicing by UTF-16 units can halve a character, which no model sends.
	if (!edits.every((e) => e.oldText.isWellFormed() && e.newText.isWellFormed())) continue;
	const row = { kind: "edit", raw, edits };
	try {
		const bom = raw.startsWith("\ufeff") ? "\ufeff" : "";
		const content = raw.slice(bom.length);
		const lf = diff.normalizeToLF(content);
		const done = diff.applyEditsToNormalizedContent(lf, edits, "f.txt");
		const d = diff.generateEditDiff("f.txt", done.baseContent, done.newContent, done.replacements);
		row.after = bom + (content === lf ? done.newContent : diff.applyReplacementsToOriginal(content, done.replacements));
		row.diff = d.diff;
		row.patch = d.patch;
		row.first = d.firstChangedLine ?? 0;
	} catch (error) {
		row.error = error.message;
	}
	lines.push(row);
}

for (let i = 0; i < Number(count) / 3; i++) {
	const word = () => pick(["", "a", "bb", "é", "€", "😀", "x".repeat(n(30)), " ", "\r"]);
	const text = many(n(20), () => word() + word() + (n(5) ? "\n" : "")).join("");
	const limits = { maxLines: n(8), maxBytes: n(60) };
	const max = n(20);
	lines.push({ kind: "cut", text, ...limits, head: cut.truncateHead(text, limits), tail: cut.truncateTail(text, limits), max, line: cut.truncateLine(text, max).text, size: cut.formatSize(n(3000000)) });
	lines.at(-1).bytes = n(3000000);
	lines.at(-1).size = cut.formatSize(lines.at(-1).bytes);
}

const root = "/tmp/pi-glob-fuzz";
rmSync(root, { recursive: true, force: true });
const names = ["a", "b", "A", "ab", "a.ts", "b.ts", "c.js", ".h", "x y", "[1]"];
const files = [...new Set(many(40, () => many(1 + n(3), () => pick(names)).join("/")))];
const kept = [];
for (const file of files) {
	try {
		mkdirSync(dirname(join(root, file)), { recursive: true });
		writeFileSync(join(root, file), "hit\n", { flag: "wx" });
		kept.push(file);
	} catch {}
}
const piece = () => pick(["a", "b", "A", "*", "**", "?", ".ts", "*.ts", "{a,b}", "[ab]", "[!a]", ".h", "x y", "*.{ts,js}"]);
for (let i = 0; i < 300; i++) {
	const pattern = (n(8) === 0 ? "./" : "") + many(1 + n(3), () => piece() + (n(4) === 0 ? piece() : "")).join("/");
	let glob = pattern.replace(/^(?:\.\/)+/, "");
	const args = ["--color=never", "--hidden", "--no-require-git", "--glob"];
	if (glob.includes("/")) {
		args.push("--full-path");
		if (glob === glob.toLowerCase()) args.push("--ignore-case");
		glob = `${root}/${glob}`;
	}
	const run = (bin, a) => {
		try {
			return execFileSync(bin, a, { encoding: "utf8", cwd: root, stdio: ["ignore", "pipe", "ignore"] });
		} catch (error) {
			return error.stdout ?? "";
		}
	};
	const found = run("fd", [...args, "--", glob, root]).split("\n").filter(Boolean).map((p) => p.slice(root.length + 1).replace(/\/$/, "")).sort();
	const grepped = run("rg", ["--no-config", "--line-number", "--no-heading", "--hidden", "--glob", pattern.replace(/^(?:\.\/)+/, ""), "--", "hit", "."]).split("\n").filter(Boolean).map((l) => l.replace(/^\.\//, "").split(":")[0]).sort();
	lines.push({ kind: "glob", pattern, found, grepped });
}
lines.unshift({ kind: "tree", files: kept });
writeFileSync(out, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
rmSync(root, { recursive: true, force: true });
