import {readdirSync,readFileSync,writeFileSync} from "node:fs";
import {homedir} from "node:os";
// Usage: node bench/catalog.mjs <pi-ai 1.12.0>/dist/providers/data/   (or set PI_AI_DATA)
const d=(process.argv[2]??process.env.PI_AI_DATA??homedir()+"/.pi/agent/install/releases/1.12.0/node_modules/@earendil-works/pi-ai/dist/providers/data")+"/";
const ok=new Set(["anthropic-messages","openai-completions","openai-responses","openai-codex-responses","google-generative-ai","pi-messages","mistral-conversations","azure-openai-responses","google-vertex","bedrock-converse-stream"]);
const rows=[];const skipped={};const compat={};
const n=(x)=>Math.round((x??0)*1000);
const compatOf=(m)=>{const c={...m.compat,...(m.thinkingLevelMap?{thinkingLevelMap:m.thinkingLevelMap}:{}),...(m.cost?.tiers?.length?{tiers:m.cost.tiers}:{})};return Object.keys(c).length?JSON.stringify(c):""};
for(const f of readdirSync(d).sort()){const j=JSON.parse(readFileSync(d+f));
 for(const [api,ms] of Object.entries(j))for(const m of Object.values(ms)){ if((m.type??"chat")!=="chat")continue; if(!ok.has(m.api)){skipped[m.api]=(skipped[m.api]??0)+1;continue}
  for(const k of Object.keys(m.compat??{}))(compat[m.api]??={})[k]=((compat[m.api]??={})[k]??0)+1;
  const flags=(m.reasoning?"r":"")+(m.input?.includes("image")?"i":"")+(m.compat?.forceAdaptiveThinking?"a":"")+(m.compat?.maxTokensField==="max_tokens"?"m":"")+(m.compat?.supportsDeveloperRole===false?"s":"")+(m.compat?.supportsReasoningEffort===false?"e":"")+(m.thinkingLevelMap?.off===null?"t":"")+(m.compat?.requiresReasoningContentOnAssistantMessages?"c":"")+(m.compat?.allowEmptySignature?"z":"");
  rows.push([m.provider,m.id,m.name,m.api,m.baseUrl,flags,m.contextWindow,m.maxTokens,n(m.cost?.input),n(m.cost?.output),n(m.cost?.cacheRead),n(m.cost?.cacheWrite),m.compat?.thinkingFormat??"",Object.entries(m.thinkingLevelMap??{}).filter(([k,v])=>v!==null&&v!==k).map(([k,v])=>k+"="+v).join(","),["xhigh","max"].filter(k=>m.thinkingLevelMap?.[k]).join(","),compatOf(m),m.promptCache?JSON.stringify(m.promptCache):"",m.inputLimits?JSON.stringify(m.inputLimits):""].join("\t"));}}
const t=rows.join("\n"); if(t.includes('"#'))throw 1; console.log(rows.length,t.length,skipped,JSON.stringify(compat,null,1));
const out=new URL("../src/catalog.blood",import.meta.url);
const head=readFileSync(out,"utf8").split('r#"')[0];
writeFileSync(out,head+'r#"'+t+'"#\n');
// A saved list older than this data is not used.
const at=new URL("../src/remote_catalog.blood",import.meta.url);
writeFileSync(at,readFileSync(at,"utf8").replace(/GENERATED_MS: u64 = \d+/,"GENERATED_MS: u64 = "+Date.parse(JSON.parse(readFileSync(d+".manifest.json")).generatedAt)));
