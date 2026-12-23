// Random diagrams of every kind drawn by the installed lovely-mermaid, for the Blood test that PI_MERMAID_FUZZ names.
// node bench/mermaid-fuzz.mjs out.tsv [seed] [count] [kind]
import { writeFileSync } from "node:fs";
const { render } = await import(`${process.env.HOME}/.pi/agent/install/releases/1.11.0/node_modules/lovely-mermaid/dist/index.js`);
let seed = Number(process.argv[3] ?? 1);
const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
const pick = (list) => list[random(list.length)];
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const words = ["a", "Start", "x".repeat(9), "Do it", "ok", "日本", "Longer label here", "a_very_long-identifier.with/parts_that_wraps_around", "one two three four five six seven eight nine ten eleven twelve thirteen", "A &amp; B", "**bold**<br/>two"];
const shapes = [["[", "]"], ["(", ")"], ["{", "}"], ["((", "))"], ["([", "])"], ["[[", "]]"]];

const kinds = {
	flowchart() {
		const count = 1 + random(8);
		const node = () => { const i = random(count); const [o, x] = random(3) ? ["", ""] : pick(shapes); return o ? `N${i}${o}${pick(words)}${x}` : `N${i}`; };
		const link = () => pick(["-->", "---", "-.->", "==>", "--o", "x--x", "<-->", "-- yes -->", "-->|no|", "-.->|a longer label|", "<--"]);
		const lines = [`flowchart ${pick(["LR", "TD", "BT", "RL"])}`];
		let open = 0;
		for (let i = 0, n = 1 + random(10); i < n; i++) {
			if (random(8) === 0 && open < 2) { lines.push(`subgraph S${lines.length}[${pick(words)}]`); open++; }
			else if (open && random(4) === 0) { lines.push("end"); open--; }
			lines.push(random(6) ? `${node()} ${link()} ${node()}` : random(2) ? `${node()} & ${node()} ${link()} ${node()} ${link()} ${node()}` : node());
		}
		while (open--) lines.push("end");
		if (random(5) === 0) lines.push(pick(["classDef c fill:#f96", "N0:::c --> N1", "oops !", "N0 -->", 'click N0 "https://a.example"']));
		return lines;
	},
	state() {
		const s = () => pick(["[*]", "A", "B", "Cc", "Long_state_name", "D"]);
		const lines = [pick(["stateDiagram", "stateDiagram-v2"])];
		if (random(4) === 0) lines.push(`direction ${pick(["LR", "BT"])}`);
		let open = 0;
		for (let i = 0, n = 1 + random(8); i < n; i++) {
			if (random(8) === 0 && open < 2) { lines.push(`state Comp${i} {`); open++; }
			else if (open && random(5) === 0) { lines.push("}"); open--; }
			else if (open && random(8) === 0) lines.push("--");
			lines.push(random(5) ? `${s()} --> ${s()}${random(3) ? "" : `: ${pick(words)}`}` : pick(["state X <<choice>>", 'state "Pretty name" as A', "B : describes it", "B : more", "note right of A : hi", "bad bad"]));
		}
		while (open--) lines.push("}");
		return lines;
	},
	class() {
		const c = () => pick(["Animal", "Dog", "Cat", "List~int~", "Owner"]);
		const lines = ["classDiagram"];
		if (random(4) === 0) lines.push(`direction ${pick(["LR", "RL", "BT"])}`);
		for (let i = 0, n = 1 + random(7); i < n; i++) {
			lines.push(pick([
				`${c()} ${pick(["<|--", "--|>", "*--", "o--", "-->", "..>", "--", "..|>"])} ${c()}${random(3) ? "" : " : owns"}`,
				`${c()} "1" ${pick(["-->", "--"])} "0..*" ${c()} : has`,
				`${c()} : +int age`, `${c()} : +bark() void`, `<<interface>> ${c()}`, `class ${c()}`, `class ${c()}["A label"]`,
			]));
			if (random(8) === 0) lines.push(`class ${c()} {`, "<<abstract>>", ...many(random(11), (k) => (random(2) ? `+f${k}()` : `-int x${k}`)), "}");
		}
		return lines;
	},
	er() {
		const e = () => pick(["CUSTOMER", "ORDER", "LINE-ITEM", '"Delivery Address"', "p[Person]"]);
		const lines = ["erDiagram"];
		for (let i = 0, n = 1 + random(5); i < n; i++) {
			lines.push(`${e()} ${pick(["||", "|o", "}o", "}|"])}${pick(["--", ".."])}${pick(["||", "o|", "o{", "|{"])} ${e()} : ${pick(["places", '"has many"', ""])}`);
			if (random(4) === 0) lines.push(`${pick(["CUSTOMER", "ORDER"])} {`, ...many(1 + random(3), (k) => `string name${k} ${random(2) ? '"comment"' : ""}`), "}");
		}
		return lines;
	},
	sequence() {
		const p = () => pick(["A", "B", "Carol", "Database server"]);
		const lines = ["sequenceDiagram"];
		if (random(3) === 0) lines.push("autonumber");
		if (random(3) === 0) lines.push("participant A as Alice the first");
		for (let i = 0, n = 1 + random(10); i < n; i++) {
			lines.push(random(3) ? `${p()}${pick(["->>", "-->>", "->", "-x", "--)", "-->"])}${pick(["", "", "+", "-"])}${p()}${random(4) ? `: ${pick(words)}` : ""}` : pick([
				`Note over ${p()}: ${pick(words)}`, `Note over ${p()},${p()}: ${pick(words)}`, `Note left of ${p()}: ${pick(words)}`, `Note right of ${p()}: hi`,
				"loop every day", "alt ok", "else not", "opt maybe", "rect rgb(0,0,0)", "end", `activate ${p()}`, `deactivate ${p()}`, "junk",
			]));
		}
		return lines;
	},
	pie() {
		return [pick(["pie", "pie showData", "pie title Pets we have"]), ...many(1 + random(5), () => `"${pick(words)}" : ${pick([0, 1, 42.5, 100, 7, "x"])}`)];
	},
	mindmap() {
		return ["mindmap", "  root((The centre))", ...many(random(8), () => `${"  ".repeat(2 + random(3))}${pick(["", "id"])}${pick(["", "[", "(", "{{"])}${pick(["Idea", "Other", "日本"])}${""}`).map((l) => l.replace(/\[(.*)$/, "[$1]").replace(/\{\{(.*)$/, "{{$1}}").replace(/\((?!\()([^()]*)$/, "($1)"))];
	},
	timeline() {
		return ["timeline", ...(random(2) ? ["title History of it"] : []), ...many(1 + random(6), () => pick(["2002 : LinkedIn", "2004 : Facebook : Google", "section Later", ": and more", "2010", "2011 :", `2012 : ${pick(words)}`]))];
	},
	gitgraph() {
		const b = () => pick(["dev", "feature", "main", "fix"]);
		return ["gitGraph", "commit", ...many(random(12), () => pick(["commit", 'commit id: "abc"', 'commit tag: "v1"', `branch ${b()}`, `checkout ${b()}`, `merge ${b()}`, 'cherry-pick id: "abc"']))];
	},
};

const rows = [];
const only = process.argv[5];
for (let c = 0; c < Number(process.argv[4] ?? 600); c++) {
	const names = only ? [only] : ["flowchart", "flowchart", "flowchart", "state", "class", "er", "sequence", "sequence", "pie", "mindmap", "timeline", "gitgraph"];
	const source = kinds[pick(names)]().join("\n");
	const art = render(source);
	const styled = art?.styled.map((row) => row.map((s) => `${s.role === "none" ? "" : s.role}[${s.text}]${s.classes ?? ""}${s.href ?? ""}`).join(""));
	const shown = art ? [...art.plain, ...art.warnings, String(art.width), ...styled].join("\n") : "";
	rows.push(`${JSON.stringify(source)}\t${JSON.stringify(shown)}`);
}
writeFileSync(process.argv[2], `${rows.join("\n")}\n`);
