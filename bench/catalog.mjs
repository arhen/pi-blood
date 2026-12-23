import {readdirSync,readFileSync,writeFileSync} from "node:fs";
const d="/Users/alva-arhen/.pi/agent/install/releases/1.11.0/node_modules/@earendil-works/pi-ai/dist/providers/data/";
const ok=new Set(["anthropic-messages","openai-completions","openai-responses","google-generative-ai"]);
const rows=[];const skipped={};const compat={};
const n=(x)=>Math.round((x??0)*1000);
for(const f of readdirSync(d).sort()){const j=JSON.parse(readFileSync(d+f));
 for(const [api,ms] of Object.entries(j))for(const m of Object.values(ms)){ if((m.type??"chat")!=="chat")continue; if(!ok.has(m.api)){skipped[m.api]=(skipped[m.api]??0)+1;continue}
  for(const k of Object.keys(m.compat??{}))(compat[m.api]??={})[k]=((compat[m.api]??={})[k]??0)+1;
  const flags=(m.reasoning?"r":"")+(m.input?.includes("image")?"i":"")+(m.compat?.forceAdaptiveThinking?"a":"")+(m.compat?.maxTokensField==="max_tokens"?"m":"")+(m.compat?.supportsDeveloperRole===false?"s":"")+(m.compat?.supportsReasoningEffort===false?"e":"")+(m.thinkingLevelMap?.off===null?"t":"")+(m.compat?.requiresReasoningContentOnAssistantMessages?"c":"")+(m.compat?.allowEmptySignature?"z":"");
  rows.push([m.provider,m.id,m.name,m.api,m.baseUrl,flags,m.contextWindow,m.maxTokens,n(m.cost?.input),n(m.cost?.output),n(m.cost?.cacheRead),n(m.cost?.cacheWrite),m.compat?.thinkingFormat??"",Object.entries(m.thinkingLevelMap??{}).filter(([k,v])=>v!==null&&v!==k).map(([k,v])=>k+"="+v).join(","),["xhigh","max"].filter(k=>m.thinkingLevelMap?.[k]).join(",")].join("\t"));}}
const t=rows.join("\n"); if(t.includes('"#'))throw 1; console.log(rows.length,t.length,skipped,JSON.stringify(compat,null,1));
writeFileSync("/tmp/gen/models.tsv",t);
