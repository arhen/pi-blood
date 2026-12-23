// Random trees and chains drawn by the installed lovely-mermaid, for the Blood test that PI_MERMAID_FUZZ names.
import { writeFileSync } from "node:fs";
const { render } = await import(`${process.env.HOME}/.pi/agent/install/releases/1.11.0/node_modules/lovely-mermaid/dist/index.js`);
let seed = Number(process.argv[3] ?? 1);
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const names = ["a", "Start", "x".repeat(9), "Do it", "ok", "日本", "Longer label here"];
const shapes = [["[", "]"], ["(", ")"], ["{", "}"], ["((", "))"]];
const rows = [];
for (let c = 0; c < 400; c++) {
	const count = 1 + random(7);
	const node = (i) => { const [o, x] = shapes[random(8) % 4 === 3 ? random(4) : 0]; return `N${i}${o}${names[random(names.length)]}${x}`; };
	const lines = [`flowchart ${random(2) ? "LR" : "TD"}`, node(0)];
	for (let i = 1; i < count; i++) lines.push(`N${random(2) ? i - 1 : random(i)} --> ${node(i)}`);
	const art = render(lines.join("\n"));
	rows.push(`${JSON.stringify(lines.join("\n"))}\t${JSON.stringify(art.plain.join("\n"))}`);
}
writeFileSync(process.argv[2], `${rows.join("\n")}\n`);
