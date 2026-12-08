// ECC-inspired original implementation. Trusted caller owns authorization, data minimization,
// attestation and storage root. This module is not a host hook or a security sandbox.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,link,unlink,readdir,lstat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {discoveryLearningProjection} from './discovery-mission.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const token=s=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(s);
const validTags=a=>Array.isArray(a)&&a.length>0&&a.length<=12&&a.every(token)&&new Set(a).size===a.length;
const kinds=new Set(['verified_success','verified_failure','user_correction','user_approval','retirement']);
const negative=e=>['verified_failure','user_correction','retirement'].includes(e.kind);
const scrub=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|(?:bearer\s+|(?:password|token|secret|api[_ -]?key)\s*[:=]|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,})/i.test(s);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function normalize(e,scope){
 if(!e||e.scope!==scope||!token(e.lesson)||!token(e.run)||!token(e.evidence)||!token(e.revision)||!kinds.has(e.kind)||!validTags(e.tags)||!scrub(e.advice))throw Error('invalid observation');
 return {scope,lesson:e.lesson,run:e.run,evidence:e.evidence,revision:e.revision,kind:e.kind,tags:[...e.tags].sort(),advice:e.advice.trim()};
}
const serial=e=>JSON.stringify(e);
const recordId=e=>hash(serial(e));
// v1 records are deliberately not imported or promoted: original provenance was insufficient.
// A trusted caller can re-attest minimal observations into v2; negative v1 records need review too.
export async function openLearningStore({root,scope,authorize,attest,review}){
 if(typeof root!=='string'||!root||!token(scope)||scope.toLowerCase()==='global'||typeof authorize!=='function'||typeof attest!=='function'||typeof review!=='function')throw Error('authorized scoped store and trusted bindings required');
 if(await authorize({operation:'open',scope})!==true)throw Error('learning storage denied');
 const base=join(resolve(root),hash(scope)),dir=join(base,'learning-v2');await mkdir(dir,{recursive:true,mode:0o700});
 async function legacyGuard(){try{const names=await readdir(join(base,'learning-v1'));if(names.some(n=>/^[a-f0-9]{64}\.json$/.test(n)))throw Error('legacy observations require explicit reconciliation');}catch(e){if(e.code!=='ENOENT')throw e;}}
 async function ensureDir(){const st=await lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('invalid learning directory');}
 await ensureDir();
 async function confirm(e){
  if(await review(structuredClone(e))!==true)throw Error('observation not approved for storage/use');
  const a=await attest(structuredClone(e));
  if(!a||a.verified!==true||!token(a.independenceKey))throw Error('unattested observation');
  return {verified:true,independenceKey:a.independenceKey};
 }
 async function list(){
  if(await authorize({operation:'read',scope})!==true)throw Error('learning read denied');await ensureDir();await legacyGuard();
  const names=(await readdir(dir)).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).sort();if(names.length>10000)throw Error('learning registry review required');
  const rows=[];for(const name of names){
   if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
   const path=join(dir,name),st=await lstat(path);if(!st.isFile()||st.isSymbolicLink()||st.size>4096)throw Error('invalid learning file');
   const raw=JSON.parse(await readFile(path,'utf8')),e=normalize(raw.observation,scope);
   if(!equal(raw.observation,e)||name!==recordId(e)+'.json')throw Error('learning integrity failure');
   const a=await confirm(e);if(!equal(raw.attestation,a))throw Error('learning attestation changed');rows.push({observation:e,attestation:a});
  }return rows;
 }
 return {scope,async record(input){const e=normalize(input,scope);if(await authorize({operation:'record',scope,observation:structuredClone(e)})!==true)throw Error('learning write denied');await ensureDir();const a=await confirm(e);
  const id=recordId(e),dest=join(dir,id+'.json'),temp=dest+'.'+randomUUID()+'.tmp',row={observation:e,attestation:a};await writeFile(temp,JSON.stringify(row),{flag:'wx',mode:0o600});try{try{await link(temp,dest);return {stored:true,id};}catch(err){if(err.code!=='EEXIST')throw err;const st=await lstat(dest);if(!st.isFile()||st.isSymbolicLink()||st.size>4096)throw Error('invalid learning file');const old=JSON.parse(await readFile(dest,'utf8'));if(!equal(old,row))throw Error('conflicting observation');return {stored:false,id};}}finally{await unlink(temp).catch(()=>{});}},
 async retrieve({tags,revision,limit=5}){if(!validTags(tags)||!token(revision)||!Number.isInteger(limit)||limit<1||limit>20)throw Error('invalid retrieval');const groups=new Map();for(const row of await list()){
  const e=row.observation;if(!groups.has(e.lesson))groups.set(e.lesson,[]);groups.get(e.lesson).push(row);
 }return [...groups].map(([lesson,all])=>{
  const rows=all.filter(r=>r.observation.revision===revision);if(!rows.length)return null;
  if(!rows.some(r=>r.observation.tags.some(t=>tags.includes(t))))return null;
  // Conservative: corrections/failures/retirement veto this lesson across revisions until reviewed
  // replacement under a new lesson ID. Same-run contradictions cannot be discarded as duplicates.
  const negatives=all.filter(r=>negative(r.observation));const conflict=new Set(rows.map(r=>r.observation.advice)).size!==1;
  const positives=rows.filter(r=>r.observation.kind==='verified_success');
  // Conservative joint matching: a row contributes only if all three identifiers are unused.
  // This may undercount ambiguous histories but can never promote on marginal counts alone.
  const runs=new Set(),proofs=new Set(),independent=new Set();
  for(const p of positives){const e=p.observation,k=p.attestation.independenceKey;if(runs.has(e.run)||proofs.has(e.evidence)||independent.has(k))continue;runs.add(e.run);proofs.add(e.evidence);independent.add(k);}
  const successes=runs.size;
  const state=conflict||negatives.length?'review':successes>=3?'established':'candidate';
  return {lesson,advice:state==='established'?rows[0].observation.advice:null,state,successes,contradictions:negatives.length,evidence:[...new Set([...rows,...negatives].map(r=>r.observation.evidence))],scope,revision};
 }).filter(Boolean).sort((a,b)=>(a.state==='established'?0:a.state==='review'?1:2)-(b.state==='established'?0:b.state==='review'?1:2)||b.successes-a.successes||a.lesson.localeCompare(b.lesson)).slice(0,limit);},list};
}
// Explicit native host bridge. Learning exceptions are isolated from mission execution and outcome.
// Trusted host callbacks must actually use recall when appropriate; no automatic host interception.
export async function runLearningMission({runMission,mission,store,tags,revision,projectLessons,onLearning}){
 if(typeof runMission!=='function'||!mission)throw Error('mission binding required');
 const gaps=[],writes=[];let learning=[],recallStatus='unavailable';
 const gap=phase=>{if(!gaps.includes(phase))gaps.push(phase);};
 if(mission.discovery){
  if(typeof mission.discovery.projectDiscoveryLessons!=='function')gap('discovery_projection_unavailable');
  else projectLessons=discoveryLearningProjection({projectLessons,projectDiscoveryLessons:mission.discovery.projectDiscoveryLessons,onGap:gap});
 }
 if(!token(mission.scope)||!token(mission.sourceVersion)||revision!==mission.sourceVersion){gap('identity_mismatch');store=null;}
 if(!store||store.scope!==mission.scope){gap('store_unavailable');store=null;}
 if(store)try{learning=await store.retrieve({tags,revision});if(!Array.isArray(learning))throw Error('invalid recall');recallStatus='verified_read';}catch{learning=[];gap('recall_failed');}
 async function notify(x){if(typeof onLearning!=='function'){gap('observer_unavailable');return;}try{await onLearning(structuredClone(x));}catch{gap('observer_failed');}}
 await notify({phase:'before',learning,recallStatus,gaps});
 const seen=new Set();
 async function retain(value,phase){
  if(!store||typeof projectLessons!=='function'){gap('retention_unavailable');return;}
  try{const candidates=await projectLessons(structuredClone(value),{phase});if(!Array.isArray(candidates)||candidates.length>50)throw Error('invalid projection');
   for(const row of candidates){try{if(row.revision!==revision||row.scope!==mission.scope)throw Error('projection scope mismatch');const id=recordId(normalize(row,mission.scope));if(seen.has(id))continue;const w=await store.record(row);seen.add(id);writes.push(w);}catch{gap('record_failed');}}
  }catch{gap('projection_failed');}
 }
 // Preserve the mandatory mission checkpoint and its error semantics. Capture only new journal evidence.
 let cursor=-1,discoveryCursor=-1;const original=mission.onCheckpoint;
 const bound=typeof original==='function'?{...mission,onCheckpoint:async cp=>{await original(cp);const n=cp?.journal?.length,d=cp?.discovery?.events?.length??-1;if(Number.isInteger(n)&&(n>cursor||d>discoveryCursor)){cursor=n;discoveryCursor=d;await retain(cp,'checkpoint');}}}:mission;
 // Mission exceptions propagate unchanged, with already-persisted checkpoint observations intact.
 const result=await runMission(bound);await retain(result,'completion');
 if(mission.discovery&&writes.length){try{if(typeof store?.list!=='function')throw Error('readback unavailable');const rows=await store.list();const ids=new Set(rows.map(r=>recordId(normalize(r.observation,mission.scope))));if(writes.some(w=>!ids.has(w.id)))throw Error('readback mismatch');}catch{gap('discovery_learning_readback_unverified');}}
 await notify({phase:'after',writes,gaps,recallStatus});return {result,learning,writes,gaps,recallStatus};
}
