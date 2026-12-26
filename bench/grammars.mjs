// Writes src/grammars.blood: the grammars of highlight.js 10.7.3 as data for src/highlight.blood, and the samples of
// its own tests with the color highlight.js and pi's theme give each byte, for src/highlight_tests.blood.
// node bench/grammars.mjs <highlight.js npm package> <highlight.js source checkout>
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [lib, source] = process.argv.slice(2);
const h = createRequire(import.meta.url)(`${lib}/lib/index.js`);

// A JavaScript regex source as a PCRE one with the same meaning.
const norm = (s) => {let o="",i=0;const n=s.length;const S="\\s";
 while(i<n){const c=s[i];
  if(c==="\\"){const d=s[i+1];
   if(d==="u"&&/^[0-9a-fA-F]{4}/.test(s.slice(i+2))){o+="\\x{"+s.slice(i+2,i+6)+"}";i+=6;continue}
   if(d==="u"){o+="u";i+=2;continue}
   if(/[a-zA-Z]/.test(d)&&!/[bBdDsSwWnrtfvxc]/.test(d)){o+=d;i+=2;continue}
   if(/[bBdDwW]/.test(d)){o+={b:"(?-u:\\b)",B:"(?-u:\\B)",d:"[0-9]",D:"[^0-9]",w:"[A-Za-z0-9_]",W:"[^A-Za-z0-9_]"}[d];i+=2;continue}
   o+=c+d;i+=2;continue}
  if(c==="["){let j=i+1,neg=false;if(s[j]==="^"){neg=true;j++}
   if(s[j]==="]"){o+=neg?"(?s:.)":"(?!)";i=j+1;continue}
   let b="";while(s[j]!=="]"){if(s[j]==="\\"){const d=s[j+1];
      if(d==="u"&&/^[0-9a-fA-F]{4}/.test(s.slice(j+2))){b+="\\x{"+s.slice(j+2,j+6)+"}";j+=6;continue}
      if(/[a-zA-Z]/.test(d)&&!/[bdDsSwWnrtfvxc]/.test(d)){b+=d;j+=2;continue}
      if(d==="d"||d==="w"){b+=d==="d"?"0-9":"A-Za-z0-9_";j+=2;continue}
      b+=s[j]+d;j+=2}else{if(s[j]==="[")b+="\\[";else b+=s[j];j++}}
   o+="["+(neg?"^":"")+b+"]";i=j+1;continue}
  if(c==="{"&&!/^\{\d+(,\d*)?\}/.test(s.slice(i))){o+="\\{";i++;continue}
  if(c==="}"){const m=/\{\d+(,\d*)?$/.exec(s.slice(0,i));o+=m?"}":"\\}";i++;continue}
  if(c==="]"){o+="\\]";i++;continue}
  o+=c;i++}
 return o}
;
const FL=["skip","excludeBegin","excludeEnd","returnBegin","returnEnd","endsParent","endsWithParent","endSameAsBegin"];
const blocks=[],index=[];
for(const n of h.listLanguages()){const l=h.getLanguage(n);h.highlight("x",{language:n,ignoreIllegals:true});
 const list=[],ids=new Map();
 const walk=m=>{if(ids.has(m))return;ids.set(m,list.length);list.push(m);m.contains.forEach(walk);if(m.starts)walk(m.starts)};walk(l);
 const res=[],rid=new Map();const R=x=>{if(x===undefined||x===null||x==="")return "";const s=norm(x instanceof RegExp?x.source:x).replace(/\n/g,"\\n").replace(/\t/g,"\\t").replace(/\r/g,"\\r");if(!rid.has(s)){rid.set(s,res.length);res.push(s)}return rid.get(s)};
 const kws=[],kid=new Map();let symbols="";
 const K=k=>{if(!k)return "";const g=new Map();for(const w of Object.keys(k)){if(/\s/.test(w))continue;const[c,r]=k[w];const key=(l.classNameAliases[c]||c)+":"+r;if(!g.has(key))g.set(key,[]);g.get(key).push(w)}
  const s=[...g].map(([a,b])=>a+" "+b.join(" ")+" ").join("\t");if(!kid.has(s)){kid.set(s,kws.length);kws.push(s)}return kid.get(s)};
 const own=list.map(m=>{let f=0;FL.forEach((k,i)=>{if(m[k])f|=1<<i});if(m.__beforeBegin)f|=256;
  const b=m["on:begin"]&&m["on:begin"].toString(),e=m["on:end"]&&m["on:end"].toString();
  if(b){if(b.includes("_beginMatch"))f|=512;else if(b.includes("m.index !== 0"))f|=1024;else if(b.includes("nextChar"))f|=2048;else if(b.includes("SYSTEM_SYMBOLS"))f|=4096;else throw n+b}
  if(e){if(e.includes("_beginMatch"))f|=8192;else throw n+e}
  const raw=m.keywordPatternRe?m.keywordPatternRe.source:"\\w+";
  const sub=m.subLanguage==null?"":Array.isArray(m.subLanguage)?"*"+m.subLanguage.join(" "):m.subLanguage;
  const cls=m.className?(l.classNameAliases[m.className]||m.className):"";
  const isRoot=m===l;
  return [f,cls,isRoot?"":R(m.begin),isRoot?"":R(m.end),R(m.terminatorEnd),R(m.illegal),m.keywords?(raw==="\\w+"?"w":R(raw)):"",K(m.keywords),m.relevance??0,sub].join("\t")});
 // Modes that behave alike become one.
 let cls=list.map(()=>0),count=0;
 for(;;){const seen=new Map();const next=list.map((m,i)=>{const k=own[i]+"|"+m.contains.map(c=>cls[ids.get(c)])+"|"+(m.starts?cls[ids.get(m.starts)]:"");if(!seen.has(k))seen.set(k,seen.size);return seen.get(k)});if(seen.size===count){cls=next;break}count=seen.size;cls=next}
 const rows=[];list.forEach((m,i)=>{if(rows[cls[i]])return;rows[cls[i]]=own[i]+"\t"+m.contains.map(c=>cls[ids.get(c)]).join(" ")+"\t"+(m.starts?cls[ids.get(m.starts)]:"")});
 const body=[rows.length,res.length,kws.length].join(" ")+"\n"+[...rows,...res,...kws].join("\n")+"\n";
 blocks.push(body);index.push([n,[n,...(l.aliases||[])].map(x=>x.toLowerCase()),(l.case_insensitive?"i":"")+(l.disableAutodetect?"d":""),l.supersetOf||"",Buffer.byteLength(body)]);
}
// Later languages take an alias from earlier ones; a name always wins.
const names=new Set(index.map(x=>x[0]));const taken=new Map();for(const[n,a]of index)for(const x of a.slice(1))if(!names.has(x))taken.set(x,n);
const sym=readFileSync(lib+"/lib/languages/mathematica.js","utf8").match(/SYSTEM_SYMBOLS = (\[[^]*?\])/)[1];
const lines=index.map(([n,a,f,s,b])=>[n,[...taken].filter(x=>x[1]===n).map(x=>x[0]).join(" "),f,b].join("\t"));
const text = lines.join("\n") + "\n\n" + blocks.join("") + " " + JSON.parse(sym.replace(/,(\s*\])/, "$1")).join(" ") + " ";
const license = readFileSync(`${lib}/LICENSE`, "utf8").trim().split("\n").map((l) => `// ${l}`.trimEnd()).join("\n");
writeFileSync("src/grammars.blood", `namespace pi.grammars

// Generated by bench/grammars.mjs from highlight.js 10.7.3, whose license is:
//
${license}

/// A line a language: name, aliases, \`i\` for one that ignores case and \`d\` for one never guessed, bytes. After an empty
/// line a block a language: how many modes, regexes and keyword lists it has, then those. At the end Mathematica's symbols.
/// A mode: flags, class, begin, end, all ends, illegal, word pattern (\`w\` for \\w+), keywords, relevance, language inside
/// (\`*\` before several to guess from), modes inside, mode that follows.
pub const TEXT: str = r#####"${text}"#####;
`);

const T = Object.assign(Object.create(null), { keyword: "k", built_in: "t", literal: "n", number: "n", regexp: "s", string: "s", comment: "c", doctag: "c", meta: "m", function: "f", title: "f", class: "t", type: "t", tag: "p", name: "k", attr: "v", variable: "v", params: "v", operator: "o", punctuation: "p", addition: "+", deletion: "-", subst: ".", emphasis: "i", strong: "b", link: "u" });
const tone = (s) => T[s] ?? T[s.split(".")[0]] ?? T[s.split("-")[0]];
let samples = "";
for (const [n] of index) {
	const path = `${source}/test/detect/${n}/default.txt`;
	if (!existsSync(path)) continue;
	const code = readFileSync(path, "utf8").replace(/\r/g, "").trimEnd();
	const html = h.highlight(code, { language: n, ignoreIllegals: true }).value;
	const open = [], re = /<span class="([^"]*)">|<\/span>|&(?:amp|lt|gt|quot|#x27);|([^])/gu;
	let want = "";
	for (let m; (m = re.exec(html)); ) {
		if (m[0] === "</span>") open.pop();
		else if (m[1] !== undefined) open.push(m[1].split(/\s+/).find((c) => c.startsWith("hljs-"))?.slice(5));
		else want += m[2] === "\n" ? "\n" : (open.findLast((s) => s && tone(s)) === undefined ? "." : tone(open.findLast((s) => s && tone(s)))).repeat(Buffer.byteLength(m[2] ?? "x"));
	}
	samples += `\x1e${n}\x1f${code}\x1f${want}`;
}
writeFileSync("test/data/highlight.txt", samples);
