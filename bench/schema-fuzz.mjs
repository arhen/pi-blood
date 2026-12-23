// Compares pi.schema.check with upstream's validateToolArguments on random schemas and arguments.
// node bench/schema-fuzz.mjs <pi-ai/dist> <out.tsv> [count] [seed], then: SCHEMA_FUZZ=<out.tsv> blood test -k 'agrees with upstream'
import { writeFileSync } from "node:fs";
const [dist, out, count = "4000", seed = "1"] = process.argv.slice(2);
const { validateToolArguments } = await import(dist + "/utils/validation.js");
let s = Number(seed);
const r = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const n = (k) => Math.floor(r() * k);
const pick = (a) => a[n(a.length)];
const words = ["a", "b", "path", "x y", "é", "", "true", "12", "1.5", "null", "2024-01-02", "a@b.co", "~/t", "0x1", " 7 ", "1e3"];
const schema = (d) => {
	const k = n(d > 0 ? 13 : 7);
	if (k === 0) return { type: "string", ...(r() < 0.3 ? { minLength: n(4) } : {}), ...(r() < 0.2 ? { maxLength: n(5) } : {}), ...(r() < 0.2 ? { pattern: pick(["^a", "\\d+", "b$"]) } : {}) };
	if (k === 1) return { type: "integer", ...(r() < 0.3 ? { minimum: n(10) } : {}), ...(r() < 0.3 ? { maximum: n(20) } : {}) };
	if (k === 2) return { type: "number", ...(r() < 0.2 ? { exclusiveMinimum: n(5) } : {}), ...(r() < 0.2 ? { multipleOf: pick([2, 0.5, 3]) } : {}) };
	if (k === 3) return { type: "boolean" };
	if (k === 4) return { enum: [pick(words), n(5), pick([null, true, "z"])] };
	if (k === 5) return pick([{ type: "null" }, { const: pick([1, "a", true]) }, {}, true]);
	if (k === 6) return { type: pick([["string", "null"], ["integer", "string"], ["boolean", "number"]]) };
	if (k <= 8) return { type: "array", items: schema(d - 1), ...(r() < 0.2 ? { minItems: n(3) } : {}), ...(r() < 0.2 ? { maxItems: n(4) } : {}), ...(r() < 0.15 ? { uniqueItems: true } : {}) };
	if (k === 9) return { [pick(["anyOf", "oneOf", "allOf"])]: [schema(d - 1), schema(d - 1)] };
	return object(d);
};
const object = (d) => {
	const properties = {}, required = [];
	for (const key of ["path", "n", "list", "o~/k"].slice(0, 1 + n(4))) { properties[key] = schema(d - 1); if (r() < 0.5) required.push(key); }
	return { type: "object", properties, ...(required.length ? { required } : {}), ...(r() < 0.25 ? { additionalProperties: pick([false, { type: "string" }]) } : {}) };
};
const any = (d) => pick([() => pick(words), () => n(30) - 5, () => n(100) / 8, () => r() < 0.5, () => null, () => (d > 0 ? Array.from({ length: n(4) }, () => any(d - 1)) : 1), () => (d > 0 ? { path: any(d - 1), n: any(d - 1) } : "s")])();
const fit = (x, d) => {
	if (x === true || typeof x !== "object" || r() < 0.15) return any(d);
	if (x.enum) return pick(x.enum);
	if ("const" in x) return x.const;
	for (const k of ["anyOf", "oneOf", "allOf"]) if (x[k]) return fit(pick(x[k]), d);
	const t = Array.isArray(x.type) ? pick(x.type) : x.type;
	if (t === "string") return pick(words);
	if (t === "integer") return r() < 0.3 ? String(n(20)) : n(20);
	if (t === "number") return r() < 0.3 ? pick(["1.5", "2", "x"]) : n(40) / 4;
	if (t === "boolean") return pick([true, false, "true", "false", 1, 0, "yes"]);
	if (t === "null") return pick([null, "", "null", 0]);
	if (t === "array") return r() < 0.1 ? fit(x.items, d - 1) : Array.from({ length: n(4) }, () => fit(x.items, d - 1));
	if (t === "object") { const o = {}; for (const [k, v] of Object.entries(x.properties)) if (r() < 0.85) o[k] = fit(v, d - 1); if (r() < 0.2) o.extra = any(1); return r() < 0.05 ? JSON.stringify(o) : o; }
	return any(d);
};
const rows = [];
let bad = 0;
for (let i = 0; i < Number(count); i++) {
	const parameters = object(3), args = fit(parameters, 3);
	let ok = true, text;
	try { text = JSON.stringify(validateToolArguments({ name: "t", description: "", parameters }, { type: "toolCall", id: "1", name: "t", arguments: structuredClone(args) })); } catch (e) { ok = false; bad++; text = e.message; }
	rows.push([JSON.stringify(parameters), JSON.stringify(args), ok ? "1" : "0", JSON.stringify(text)].join("\t"));
}
writeFileSync(out, rows.join("\n"));
console.log(`${rows.length} cases, ${bad} refused by upstream`);
