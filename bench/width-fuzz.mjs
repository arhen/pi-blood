// Compares pi.ansi with the installed pi-tui on random terminal text.
// node bench/width-fuzz.mjs <pi-tui/dist> <out.tsv> [count] [seed], then: WIDTH_FUZZ=<out.tsv> blood test -k 'agrees with pi-tui'
import { writeFileSync } from "node:fs";
const [dist, out, count = "4000", seed = "1"] = process.argv.slice(2);
const u = await import(dist + "/utils.js");
let s = Number(seed);
const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
const n = (k) => Math.floor(r() * k);
const pick = (a) => a[n(a.length)];
const words = ["a", "b", "word", " ", " ", "  ", "\t", ".", "(", "é", "e\u0301", "日", "本語", "한", "👍", "👨‍👩‍👧", "🇺🇸", "🇺", "❤️", "❤", "1️⃣", "ำ", "ກ", "ຳ", "ก", "क", "\u094d", "ष", "\u093e", "\u200d", "\ufe0f", "\u200b", "\u00ad", "ｱ", "ﾞ", "Ａ", "—", "─", "│", "⌚", "✅", "☑️", "👩🏽", "🏳️‍🌈", "👨‍💻", "\u1100\u1161", "က", "\u1031", "\u1038", "\u00a0", "\u3000"];
const codes = ["\x1b[31m", "\x1b[0m", "\x1b[m", "\x1b[1m", "\x1b[22m", "\x1b[4m", "\x1b[24m", "\x1b[9m", "\x1b[38;5;240m", "\x1b[38;2;1;2;3m", "\x1b[48;5;4m", "\x1b[49m", "\x1b[39m", "\x1b[1;4;31m", "\x1b]8;;http://x\x07", "\x1b]8;;\x07", "\x1b]8;id=1;http://y\x1b\\", "\x1b]8;;\x1b\\", "\x1b_pi:c\x07", "\x1b]133;A\x07", "\x1b[2K", "\x1b[", "\x1b", "\n", "\r\n", "\r"];
const text = () => Array.from({ length: n(24) }, () => (r() < 0.25 ? pick(codes) : pick(words))).join("");
const rows = [];
for (let i = 0; i < Number(count); i++) {
	const t = text(), max = 1 + n(14), from = n(16), len = n(12), strict = r() < 0.5;
	const ellipsis = pick(["...", "…", "", "🙂", "\x1b[2m…"]), pad = r() < 0.5;
	const beforeEnd = n(14), afterStart = beforeEnd + n(8), afterLen = n(10);
	const sl = u.sliceWithWidth(t, from, len, strict);
	const g = u.extractSegments(t, beforeEnd, afterStart, afterLen, strict);
	rows.push([
		JSON.stringify(t),
		JSON.stringify([max, from, len, strict ? 1 : 0, ellipsis, pad ? 1 : 0, beforeEnd, afterStart, afterLen]),
		JSON.stringify([
			u.visibleWidth(t),
			u.wrapTextWithAnsi(t, max),
			u.truncateToWidth(t, max, ellipsis, pad),
			sl.text, sl.width,
			g.before, g.beforeWidth, g.after, g.afterWidth,
			u.normalizeTerminalOutput(t),
		]),
	].join("\t"));
}
writeFileSync(out, rows.join("\n"));
console.log(rows.length, "cases");
