// Pure context planning. UTF-8 bytes are a deterministic budget proxy, not tokens.
const encoder = new TextEncoder();
export const byteCount = value => encoder.encode(typeof value === 'string' ? value : JSON.stringify(value)).length;
export const canonical = value => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return JSON.stringify(value);
  if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  throw Error('non-JSON data');
};
const words = s => new Set(String(s).toLowerCase().match(/[\p{L}\p{N}_-]+/gu)??[]);
export const relevance = (query, text) => {const a=words(query), b=words(text); return [...a].filter(x=>b.has(x)).length / Math.max(1,a.size);};
const requiredString = (x,label) => {if(typeof x!=='string'||!x.trim()) throw Error('missing '+label); return x;};
export function validateEvidence(e) {
  for(const k of ['id','scope','source','version','content']) requiredString(e[k],k);
  if(!['verified','inferred','unresolved','stale'].includes(e.status)) throw Error('invalid evidence status');
  if(e.range!==undefined && (typeof e.range!=='string'||!e.range)) throw Error('invalid range');
  return e;
}
export const evidenceKey = e => canonical([e.scope,e.source,e.version,e.range??'',e.id]);
export function dedupeEvidence(records) {
  const groups = new Map(), keys = new Map();
  for(const e of records){validateEvidence(e);const k=evidenceKey(e), signature=canonical([e.content,e.status]);
    if(keys.has(k)&&keys.get(k)!==signature) throw Error('conflicting evidence identity');keys.set(k,signature);
    const exact=canonical([e.scope,e.content,e.status]);
    if(!groups.has(exact)) groups.set(exact,{content:e.content,status:e.status,refs:[],mandatory:false,layer:4});
    const g=groups.get(exact);if(!g.refs.some(r=>evidenceKey(r)===k))g.refs.push({id:e.id,scope:e.scope,source:e.source,version:e.version,...(e.range?{range:e.range}:{})});
    g.mandatory ||= e.mandatory===true; g.layer=Math.min(g.layer,Number.isInteger(e.layer)&&e.layer>=0&&e.layer<=4?e.layer:3);
  } return [...groups.values()];
}
export function buildContext({scope,objective,constraints=[],openIssues=[],records=[],query=objective,budget,measure=byteCount,expectedVersions={},reserve=0,rank=relevance,includeUnmatched=false}){
  requiredString(scope,'scope');requiredString(objective,'objective');if(!Number.isFinite(budget)||budget<=0||!Number.isFinite(reserve)||reserve<0||reserve>=budget)throw Error('invalid budget');
  const effective=budget-reserve;
  const scoped=records.filter(e=>e.scope===scope).map(e=>Object.hasOwn(expectedVersions,e.source)&&expectedVersions[e.source]!==e.version?{...e,status:'stale'}:e);
  const groups=dedupeEvidence(scoped);const mandatory=groups.filter(g=>g.mandatory||g.layer===0);const candidates=groups.filter(g=>!g.mandatory&&g.layer!==0).map(g=>{const score=rank(query,g.content+' '+g.refs.map(r=>r.source).join(' '));if(!Number.isFinite(score))throw Error('invalid relevance score');return {g,score};});const optional=candidates.filter(x=>includeUnmatched||x.score>0).sort((a,b)=>b.score-a.score||a.g.layer-b.g.layer||canonical(a.g.refs).localeCompare(canonical(b.g.refs))).map(x=>x.g);
  const base={scope,objective,constraints,openIssues,evidence:[],coverage:{eligible:scoped.length,groups:groups.length,omitted:candidates.length,unmatched:candidates.length-optional.length,stale:scoped.filter(e=>e.status==='stale').length}};
  // Recompute serialized cost at each insertion, including metadata. Never return an oversized context as successful.
  const size=x=>{const n=measure(JSON.stringify(x));if(!Number.isFinite(n)||n<0)throw Error('invalid measurement');return n;};
  let out={...base,evidence:mandatory};
  if(size(out)>effective)return {ok:false,reason:'MANDATORY_OVERFLOW',required:size(out),budget:effective,mandatoryRefs:mandatory.flatMap(g=>g.refs),coverage:base.coverage};
  if(mandatory.some(g=>g.status==='stale'||g.status==='unresolved')) return {ok:false,reason:'MANDATORY_EVIDENCE_UNRESOLVED',mandatoryRefs:mandatory.flatMap(g=>g.refs),coverage:base.coverage};
  for(const g of optional){const candidate={...out,evidence:[...out.evidence,g],coverage:{...out.coverage,omitted:out.coverage.omitted-1}};if(size(candidate)<=effective)out=candidate;}
  return {ok:true,context:out,used:size(out),budget:effective};
}
export function project(value,fields){if(!Array.isArray(fields)||fields.some(k=>typeof k!=='string'))throw Error('invalid fields');if(Array.isArray(value))return value.map(v=>project(v,fields));if(!value||typeof value!=='object')throw Error('expected object');return Object.fromEntries(fields.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));}
export const cacheKey=({scope,tool,version,args,sourceVersion})=>canonical([requiredString(scope,'scope'),requiredString(tool,'tool'),requiredString(version,'version'),requiredString(sourceVersion,'sourceVersion'),args]);
export function diffInventory(before,after){const a=new Map(before.map(x=>[x.id,x.version])),b=new Map(after.map(x=>[x.id,x.version]));return {added:after.filter(x=>!a.has(x.id)),changed:after.filter(x=>a.has(x.id)&&a.get(x.id)!==x.version),unchanged:after.filter(x=>a.get(x.id)===x.version),removed:before.filter(x=>!b.has(x.id))};}

// Retrieve exact evidence by source and version; never treat missing references as empty content.
export async function retrieveEvidence(store,refs){const found=[],missing=[];for(const r of refs){if(r.scope!==store.scope)throw Error('scope mismatch');const e=await store.get(evidenceKey(r));if(!e){missing.push(r);continue;}validateEvidence(e);if(evidenceKey(e)!==evidenceKey(r))throw Error('evidence integrity mismatch');found.push(e);}return {found,missing};}
// Keep raw values in an authorized evidence store; return a bounded projection only.
export async function compactResult({store,evidence,fields,budget,measure=byteCount}){validateEvidence(evidence);const key=await store.put(evidence);const value=JSON.parse(evidence.content);const projected=project(value,fields);const out={key,source:evidence.source,version:evidence.version,status:evidence.status,projected};if(measure(JSON.stringify(out))<=budget)return {ok:true,result:out};return {ok:false,reason:'PROJECTION_OVERFLOW',key,source:evidence.source,version:evidence.version};}
// Caller explicitly certifies a stable read-only operation and source snapshot. Never cache writes or unknown-version results.
export async function cachedRead({store,scope,tool,version,sourceVersion,args,read,cacheable=false}){if(store.scope!==scope)throw Error('scope mismatch');if(!cacheable)return {hit:false,value:await read(args)};const key=cacheKey({scope,tool,version,sourceVersion,args});const cached=await store.cacheGet(key);if(cached!==undefined)return {hit:true,value:cached};const value=await read(args);canonical(value);await store.cachePut(key,value);return {hit:false,value};}
// Compact completed work without replacing its exact records. Mandatory content is pinned; ordinary summaries are labeled inferred.
export function stageSummary({id,scope,source,version,summary,refs}){if(!Array.isArray(refs)||!refs.length||refs.some(r=>r.scope!==scope))throw Error('valid evidence refs required');return validateEvidence({id,scope,source,version,content:canonical({summary,refs:refs.map(r=>({id:r.id,scope:r.scope,source:r.source,version:r.version,...(r.range?{range:r.range}:{})}))}),status:'inferred',layer:2});}
