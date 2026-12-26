// One row per upstream test case, in parity/<lane>.tsv: case id, title, status, Blood test, note.
//   node parity/ledger.mjs build    adds missing rows as pending; keeps what is filled in
//   node parity/ledger.mjs check [lane]    verifies every claim and prints totals; exits 1 on a false one
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { check as checkOwn } from "./own.mjs";

const COMMIT = "145f6b3";
const root = resolve(import.meta.dirname, "..");
const upstream = process.env.PI_UPSTREAM ?? join(homedir(), "Code/personal/pi-upstream");
// Why a case may not apply. A missing feature is not a reason: it stays pending.
const REASONS = {
	"js-runtime": "tests Node, npm, jiti, TypeScript types, workers or JavaScript module loading itself",
	"js-api": "tests a TypeScript SDK/component API with no behavior a user of the program can see",
	live: "needs a real provider account",
	windows: "Windows only",
	service: "talks to a service upstream runs for its own releases (usage analytics); pi-blood sends nothing home",
	"helper-binary": "downloads or drives a helper program (fd, rg) whose job pi-blood does itself; the job's results are tested elsewhere",
	repo: "tests upstream's own repository, docs, generators or release files",
	"user-dropped": "belongs to something the user excluded (durable, chord, subagent modes other than codemode, signing in with an xAI, Kimi, Meta, GitHub Copilot or Google AI Ultra account)",
};
const R = (s) => new RegExp(s);
// First match wins.
const LANES = [
	["codemode", R("^(codemode|schema)/|coding-agent/.*(codemode|nested-tool-calls)")],
	["mcp", R("^mcp/|coding-agent/.*mcp")],
	["ai-openai", R("^ai/.*(openai|azure|openrouter|together|zai|xai|qwen|fireworks|baseten|vllm|cloudflare|xiaomi|opencode|codex|completions|kimi)")],
	["ai-anthropic-google", R("^ai/.*(anthropic|claude|google|bedrock|mistral|gemini|copilot|meta-|radius)")],
	["ai-core", R("^(ai|telemetry)/")],
	["session", R("^agent/|coding-agent/.*(agent-session|session|compaction|branch|retry|queue|fork|tree-|cache-|usage|context|rpc|print-mode|json-stream|stream)")],
	["settings", R("coding-agent/.*(/args|settings|config\\.test|config-(schemas|selector|value)|resolve-config|prompt-templates|skill|system-prompt|frontmatter|trust|first-time|initial-message|agent-dir|end-of-options|bom-parsing|experimental|wsl|default-tools|allowlist|exclude-tools|no-builtin|keybindings-migration)")],
	["packages", R("coding-agent/.*(package|git-|resource-loader|extensions-discovery|extension-(loader|factory)|jiti|inline-extension|version-check|changelog|tools-manager|user-agent|management-http|http-dispatcher|source-info)")],
	["models", R("coding-agent/.*(model|auth|credential|provider|radius|llama|oauth|jev-|max-thinking|availability|uppercase-header)")],
	["extensions", R("coding-agent/.*(extension|plan-mode|subagent|event|user-bash|theme-export|sigterm|signal|dispose|test-harness|cost-override|blocked-tool)")],
	["files", R("coding-agent/.*(/tools\\.test|path-utils|paths|exec|output-file|find|grep|edit-|bash|shell|truncat|read-|/diff|file-mutation|reload-during-tool|strict-mode|tool-(system|settlement)|recovery-omits|deleted-cwd|sandbox-env|taskkill|sigbreak|kill)")],
	["render", R("^tui/.*/(markdown|terminal-image|latex|wrap-|truncate|truncated|visible-width|slice|regression-(slice|regional)|tab-width|text\\.|bug-regression|terminal-colors|colors|layout|container|tui-|overlay|regression-overlay|wheel|mouse|exit-restore|native-|terminal\\.|program|suspend|regression-sig)|coding-agent/.*(mermaid|syntax-highlight|code-highlighter|ansi-utils)")],
	["editor", R("^tui/")],
	["media", R("coding-agent/.*(image|clipboard|export|bug-report|crash-log|share)")],
	["tools", R("coding-agent/.*(tools?\\b|bash|edit-|grep|find|read-|exec|truncate|path|image|file-mutation|output-file|shell|powershell|diff)")],
	["config", R("coding-agent/.*(settings|config|model|auth|skills|prompt|resource|trust|args|cli|credential|provider|package|git|frontmatter|system-|wsl|version|changelog|extension)")],
	["ui", R("^tui/|coding-agent/")],
];
const PACKAGES = ["codemode", "schema", "mcp", "ai", "telemetry", "agent", "coding-agent", "tui"];

function files(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.name === "node_modules" ? [] : e.isDirectory() ? files(join(dir, e.name)) : /\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
}
function cases() {
	const head = execFileSync("git", ["-C", upstream, "rev-parse", "--short=7", "HEAD"], { encoding: "utf8" }).trim();
	if (head !== COMMIT) throw new Error(`upstream is at ${head}, the ledger is for ${COMMIT}`);
	const out = new Map();
	for (const p of PACKAGES)
		for (const f of files(join(upstream, "packages", p)).sort()) {
			const id = relative(join(upstream, "packages"), f);
			const lane = LANES.find(([, re]) => re.test(id))[0];
			const src = readFileSync(f, "utf8");
			const re = /^[ \t]*(?:it|test)(?:\.(?:each|skipIf|runIf|concurrent|sequential|for|skip|only|todo|fails))*\s*(?:[(<`])/gm;
			for (const m of src.matchAll(re)) {
				const line = src.slice(0, m.index + m[0].search(/\S/)).split("\n").length;
				const rest = src.slice(m.index, m.index + 3000);
				const title = (/(?:\(|,|\)\()\s*(["'`])((?:\\.|(?!\1).)+)\1\s*,/s.exec(rest)?.[2] ?? "(computed title)").replace(/\s+/g, " ").slice(0, 200);
				// The model is named in the case itself, or else once at the top of its describe block.
				const after = src.slice(m.index + m[0].length);
				const next = after.search(/^[ \t]*(?:it|test|describe)\b/m);
				const own = src.slice(m.index, next < 0 ? undefined : m.index + m[0].length + next);
				// Only what stands above the block's first case belongs to all of them.
				const block = src.slice(Math.max(0, src.slice(0, m.index).search(/^[ \t]*describe\b(?![\s\S]*^[ \t]*describe\b)/m)), m.index).split(/^[ \t]*(?:it|test)\b/m)[0];
				const provider = (/getModel\(\s*"([^"]+)"/.exec(own) ?? /getModel\(\s*"([^"]+)"/.exec(block))?.[1];
				// Pure conversion of messages sends nothing, whatever model it names.
				const sends = !/\bconvert\w*Messages\(/.test(own);
				out.set(`${id}:${line}`, { lane, title, provider: sends ? provider : undefined });
			}
		}
	return out;
}
const file = (lane) => join(root, "parity", lane + ".tsv");
const read = (lane) => existsSync(file(lane)) ? readFileSync(file(lane), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => { const [id, title, status = "pending", test = "", note = ""] = l.split("\t"); return { id, title, status, test, note }; }) : [];

const all = cases();
const lanes = LANES.map(([name]) => name);
if (process.argv[2] === "build") {
	for (const lane of lanes) {
		const old = new Map(read(lane).map((r) => [r.id, r]));
		const rows = [...all].filter(([, c]) => c.lane === lane).map(([id, c]) => { const o = old.get(id); return [id, c.title, o?.status ?? "pending", o?.test ?? "", o?.note ?? ""].join("\t"); });
		writeFileSync(file(lane), "# case\ttitle\tstatus\tblood test\tnote\n" + rows.join("\n") + "\n");
	}
}
const names = new Set();
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".blood")) for (const m of readFileSync(p, "utf8").matchAll(/^test "((?:\\.|[^"\\])+)"/gm)) names.add(m[1]); } };
walk(join(root, "src"));
let bad = 0;
const say = (text) => { if (++bad <= 40) console.log("false  " + text); };
const only = process.argv[3];
// A case for one of these providers proves nothing until its wire API is written.
const OWN_API = { "amazon-bedrock": "bedrock-converse-stream", mistral: "mistral-conversations", azure: "azure-openai-responses", "openai-codex": "openai-codex-responses", "google-vertex": "google-vertex" };
const dispatch = readFileSync(join(root, "src/provider.blood"), "utf8");
// A rewrite does not run upstream's JavaScript: only model scripts and user extensions get a VM.
const VM_USERS = new Set(["js.blood", "js_tests.blood", "codemode.blood", "ext.blood", "prelude.blood"]);
const foreign = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) foreign(p); else if (p.endsWith(".blood") && !VM_USERS.has(relative(join(root, "src"), p)) && /__defProp|js\.Vm\.new|\bvm\.eval\(/.test(readFileSync(p, "utf8"))) say(`${relative(root, p)} runs embedded JavaScript; write it in Blood`); } };
foreign(join(root, "src"));
// Anything in src/parity without the suffix is compiled into the program.
if (existsSync(join(root, "src/parity"))) for (const f of readdirSync(join(root, "src/parity"))) if (!f.endsWith("_tests.blood")) say(`src/parity/${f} must end in _tests.blood`);
const sum = {};
for (const lane of lanes) {
	const t = (sum[lane] = { cases: 0, ported: 0, na: 0, pending: 0 });
	const rows = read(lane);
	const have = new Set(rows.map((r) => r.id));
	for (const [id, c] of all) if (c.lane === lane && !have.has(id) && (!only || only === lane)) say(`${id} is missing from ${lane}.tsv`);
	for (const r of rows) {
		t.cases++;
		t[r.status] = (t[r.status] ?? 0) + 1;
		if (only && only !== lane) continue;
		if (!all.has(r.id)) say(`${r.id} is not an upstream case`);
		else if (r.status === "ported") { if (!names.has(r.test)) say(`${r.id}: no Blood test is named "${r.test}"`); const api = OWN_API[all.get(r.id).provider]; if (api && !dispatch.includes(api)) say(`${r.id} is for ${all.get(r.id).provider}, but src/provider.blood has no ${api}`); }
		else if (r.status === "na") { if (!REASONS[r.note.split(":")[0]]) say(`${r.id}: "${r.note}" is not one of ${Object.keys(REASONS).join(", ")}`); }
		else if (r.status !== "pending") say(`${r.id}: status "${r.status}"`);
	}
}
console.table(sum);
if (!only) console.error("own features " + JSON.stringify(checkOwn(names, REASONS, say)));
process.exit(bad ? 1 : 0);
