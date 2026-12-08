// v3.7.0: trusted-host discovery controller. No untrusted code execution or new authority.
import {createHash} from 'node:crypto';
const hash=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(x)).digest('hex');
const str=x=>typeof x==='string'&&x.trim().length>0&&x.length<=4000;
const token=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(x)&&!['__proto__','constructor','prototype'].includes(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const gates=Object.freeze(['fit','source','license','dependencies','security','runtime','dataHandling','test']);
const copy=x=>structuredClone(x);
const states=['adequate','missing','unknown','denied','transient-error'];
const coverage=['complete','partial','unavailable'];
const refs=x=>Array.isArray(x)&&x.length>0&&x.length<=32&&x.every(token)&&new Set(x).size===x.length;
const requireFns=(o,ks)=>{for(const k of ks)if(typeof o?.[k]!=='function')throw Error('missing trusted binding: '+k)};
export function canonicalCandidate(c){
 if(!c||typeof c.repo!=='string'||typeof c.path!=='string'||typeof c.revision!=='string')throw Error('invalid candidate');
 const m=/^https:\/\/github\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)\/?$/i.exec(c.repo);
 if(!m||! /^[a-f0-9]{40}$/i.test(c.revision))throw Error('invalid immutable GitHub identity');
 const owner=m[1].toLowerCase(),repo=m[2].replace(/\.git$/i,'').toLowerCase();
 if(!repo||repo==='.'||repo==='..'||repo.endsWith('.git')||repo.length>100||owner.length>39)throw Error('invalid repository');
 // Restrict to portable source paths; reject all URL escapes, control characters and ambiguous separators.
 if(c.path.length>512||!c.path.split('/').every(p=>/^[A-Za-z0-9_.-]+$/.test(p)&&p!=='.'&&p!=='..'))throw Error('invalid source path');
 return {repo:`https://github.com/${owner}/${repo}`,path:c.path,revision:c.revision.toLowerCase()};
}
export const candidateId=c=>hash(canonicalCandidate(c));
export function missionIdentity({scope,missionId,sourceVersion,requirements,runtimeRef}){
 if(!token(scope)||scope.toLowerCase()==='global'||!token(missionId)||!token(sourceVersion)||!token(runtimeRef)||!Array.isArray(requirements)||!requirements.length||requirements.length>100)throw Error('invalid mission identity');
 const reqs=requirements.map(r=>{if(!token(r.id)||!str(r.acceptance))throw Error('invalid requirement');return {id:r.id,acceptance:r.acceptance,capability:str(r.capability)?r.capability:r.acceptance,explicitSearch:r.explicitSearch===true};});
 if(requirements.some(r=>Object.hasOwn(r,'explicitSearch')&&typeof r.explicitSearch!=='boolean')||new Set(reqs.map(r=>r.id)).size!==reqs.length)throw Error('invalid explicit search or duplicate requirement');
 return {scope,missionId,sourceVersion,runtimeRef,requirements:reqs.sort((a,b)=>a.id.localeCompare(b.id))};
}
const storedIdentity=i=>({...i,requirements:i.requirements.map(r=>({id:r.id,capabilityHash:hash(r.capability),acceptanceHash:hash(r.acceptance),explicitSearch:r.explicitSearch}))});
function empty(identity){return {schema:2,identity:copy(identity),fingerprint:hash(identity),rounds:0,candidates:0,gaps:{},events:[],revision:0};}
function validate(s,identity){
 if(!s||s.schema!==2||s.fingerprint!==hash(identity)||JSON.stringify(s.identity)!==JSON.stringify(identity)||!Number.isInteger(s.revision)||s.revision<0||!Array.isArray(s.events)||!s.gaps||typeof s.gaps!=='object')throw Error('discovery checkpoint identity mismatch');
 let rounds=0,candidates=0;for(const [k,g] of Object.entries(s.gaps)){
  if(!identity.requirements.some(r=>r.id===k)||!Number.isInteger(g.rounds)||g.rounds<0||g.rounds>2||typeof g.denied!=='boolean'||!g.candidates||Object.keys(g.candidates).length>6||!Array.isArray(g.queries)||g.queries.length!==g.rounds||new Set(g.queries).size!==g.queries.length||!g.queries.every(hex))throw Error('invalid gap state');
  rounds+=g.rounds;candidates+=Object.keys(g.candidates).length;for(const [id,c] of Object.entries(g.candidates))if(candidateId(c.candidate)!==id||!['pending','unqualified','qualified','rejected'].includes(c.status)||!Number.isInteger(c.attempts)||c.attempts<0||c.attempts>2||(c.status==='qualified'&&(!hex(c.binding)||!refs(c.evidence))))throw Error('invalid candidate state');
 }
 if(s.rounds!==rounds||s.candidates!==candidates||rounds>8||candidates>24||s.events.length>250||s.events.some((e,i)=>e.id!==i+1||!identity.requirements.some(r=>r.id===e.requirement))||s.events.filter(e=>e.type==='search_intent').length!==rounds)throw Error('discovery budget or journal invalid');
 for(const [k,g] of Object.entries(s.gaps)){const log=s.events.filter(e=>e.requirement===k);if(g.denied!==log.some(e=>e.type==='denied')||g.rounds!==log.filter(e=>e.type==='search_intent').length||g.queries.some(q=>!log.some(e=>e.type==='search_intent'&&e.queryHash===q)))throw Error('discovery history mismatch');for(const [id,c] of Object.entries(g.candidates))if(c.attempts!==log.filter(e=>e.type==='candidate_intent'&&e.candidateId===id).length)throw Error('candidate history mismatch');}return s;
}
function event(s,requirement,type,extra={}){if(s.events.length>=250)throw Error('discovery journal review required');s.events.push({id:s.events.length+1,requirement,type,...extra});}
const gap=(s,id)=>s.gaps[id]??(s.gaps[id]={rounds:0,queries:[],denied:false,candidates:{}});
// store is a private, authorized CAS transaction adapter; assertMission checks identity against trusted mission authority.
// No caller-generated new ID is accepted merely because it is syntactically valid.
export async function openDiscoveryController({identity,store,host,create=false}){
 requireFns(store,['read','transact','list','withLease']);requireFns(host,['assertMission','classify','sanitizeQuery','search','readSource','audit','test','attest','planRoute','authorizeRoute']);
 if(typeof create!=='boolean'||await host.assertMission(copy(identity),{create})!==true)throw Error('mission authority not established');
 identity=missionIdentity(identity);const persisted=storedIdentity(identity);const key=hash([identity.scope,identity.missionId]);
 await store.transact(key,old=>{if(old)return validate(old,persisted);if(!create)throw Error('missing durable discovery checkpoint');return empty(persisted);});
 const read=async()=>validate(await store.read(key),persisted);
 const change=async fn=>{let answer;await store.transact(key,old=>{const s=validate(old,persisted);answer=fn(s);s.revision++;return s});return copy(answer);};
 let active=false;
 const metrics=async()=>{const s=await read();return {rounds:s.rounds,candidates:s.candidates,qualified:Object.values(s.gaps).flatMap(g=>Object.values(g.candidates)).filter(c=>c.status==='qualified').length,attempts:s.events.filter(e=>e.type==='candidate_intent').length,searchResults:s.events.filter(e=>e.type==='search_result').reduce((a,e)=>(a[e.coverage]++,a),{complete:0,partial:0,unavailable:0}),events:s.events.length};};
 async function classify(req,ctx){
  // A previously observed authorization denial is a sticky veto; not overridden by renamed classification.
  if(ctx?.journal?.some(e=>['authorization_denied','authorization_error'].includes(e.type))){await change(s=>{const g=gap(s,req.id);if(!g.denied){g.denied=true;event(s,req.id,'denied');}return null});return {route:'denied',inventory:'unknown'};}
  const result=await host.classify({requirement:copy(req),context:copy(ctx),identity:copy(identity)});
  if(!result||!states.includes(result.route)||!coverage.includes(result.inventory)||!refs(result.evidence))throw Error('unverified gap classification');
  const a=await host.attest({kind:'classification',identity:copy(identity),requirement:copy(req),classification:copy(result)});
  if(a!==true)throw Error('classification attestation failed');
  await change(s=>{const g=gap(s,req.id);if(result.route==='denied'&&!g.denied){g.denied=true;event(s,req.id,'denied',{evidence:result.evidence});}const classification={route:result.route,inventory:result.inventory,evidence:result.evidence};if(JSON.stringify(g.classification)!==JSON.stringify(classification)){g.classification=classification;event(s,req.id,'classification',{classification});}return null});return result;
 }
 async function evaluate(req,c,ctx){
  const id=candidateId(c);const existing=(await read()).gaps[req.id]?.candidates[id];
  if(existing?.status==='rejected'||existing?.attempts>=2)return null;
  let reassessment=[];if(existing?.attempts){if(typeof host.reassess!=='function')return null;const proof=await host.reassess({candidate:copy(c),previous:copy(existing),identity:copy(identity),requirement:copy(req)});if(!refs(proof?.evidence)||proof.evidence.some(e=>[...(existing.reassessment??[]),...(existing.evidence??[])].includes(e))||await host.attest({kind:'reassessment',candidate:copy(c),proof:copy(proof),previous:copy(existing),identity:copy(identity),requirement:copy(req)})!==true)return null;reassessment=proof.evidence;}
  const claim=await change(s=>{const g=gap(s,req.id);if(g.denied)return false;let x=g.candidates[id];if(!x){if(Object.keys(g.candidates).length>=6||s.candidates>=24)return false;x=g.candidates[id]={candidate:c,status:'pending',attempts:0};s.candidates++;}if(x.attempts>=2||x.status==='rejected')return false;x.attempts++;x.reassessment=reassessment;event(s,req.id,'candidate_intent',{candidateId:id,reassessment});return true});if(!claim)return null;
  let source,binding,audit,test,reason='unqualified',evidence=[],negativeEvidence=[],testEvidence=[];
  try{
   source=await host.readSource(copy(c));
   if(!source||candidateId(source.candidate)!==id||typeof source.content!=='string'||!source.content.length||source.content.length>262144||!refs(source.evidence))throw Error('source invalid');
   const contentHash=hash(source.content);
   const base={candidate:c,contentHash,scope:identity.scope,sourceVersion:identity.sourceVersion,runtimeRef:identity.runtimeRef,capability:req.capability,acceptance:req.acceptance};binding=hash(base);
   // Each gate must carry a candidate-bound proof; independent trusted attestation is required for the actual source and result.
   audit=await host.audit({candidate:copy(c),source:copy(source),binding,requirement:copy(req),identity:copy(identity)});
   const validProof=async(k,p)=>p?.binding===binding&&p?.gate===k&&p?.verified===true&&refs(p.evidence)&&await host.attest({kind:'gate',gate:k,binding,base:copy(base),proof:copy(p)})===true;
   let ok=true;for(const k of gates.slice(0,-1)){const p=audit?.[k];if(!await validProof(k,p)){ok=false;break;}evidence.push(...p.evidence);}
   if(!ok){for(const k of gates.slice(0,-1)){const p=audit?.[k];if(p?.binding===binding&&p.gate===k&&p.verified===false&&refs(p.evidence)&&await host.attest({kind:'negative-gate',gate:k,binding,base:copy(base),proof:copy(p)})===true){negativeEvidence.push(...p.evidence);if(['security','dataHandling','license'].includes(k))reason='rejected';}}throw Error('audit failed');}
   // test only the reviewed native adaptation; never execute candidate source or install dependencies.
   test=await host.test({candidate:copy(c),binding,requirement:copy(req),identity:copy(identity),audit:copy(audit),context:copy(ctx)});
   if(!await validProof('test',test)){if(test?.binding===binding&&test.gate==='test'&&test.verified===false&&refs(test.evidence)&&await host.attest({kind:'negative-gate',gate:'test',binding,base:copy(base),proof:copy(test)})===true)negativeEvidence.push(...test.evidence);throw Error('test proof invalid');}
   testEvidence=test.evidence;
   evidence=[...new Set([...source.evidence,...evidence,...test.evidence])];if(!refs(evidence))throw Error('invalid evidence set');
   reason='qualified';
  }catch{ /* no raw retrieved text or exception retained */ }
  // Scope lease serializes historical proof checks across mission instances. The durable store remains authoritative.
  const previousProofs=(await store.list(identity.scope)).flatMap(row=>{try{validate(row,row.identity);return row.events.filter(e=>e.type==='qualified'&&hex(e.binding)&&refs(e.testEvidence));}catch{return [];}});
  const status=await change(s=>{const g=gap(s,req.id),x=g.candidates[id];if(g.denied){x.status='rejected';return 'rejected';}
   // Prevent a proof of a representative test from qualifying two different candidate bindings, even if a defective host attester accepts it.
   if(reason==='qualified'&&[...previousProofs,...s.events].some(z=>z.type==='qualified'&&z.binding&&z.binding!==binding&&z.testEvidence?.some(e=>testEvidence.includes(e)))){reason='unqualified';}
   x.status=reason;x.binding=binding??null;x.evidence=reason==='qualified'?evidence:[...new Set(negativeEvidence)].slice(0,32);x.testEvidence=reason==='qualified'?testEvidence:[];event(s,req.id,reason,{candidateId:id,binding:binding??null,evidence:x.evidence,verifiedNegative:reason!=='qualified'&&x.evidence.length>0,testEvidence:x.testEvidence});return reason});
  if(status!=='qualified')return null;
  const plan=await host.planRoute({candidate:copy(c),binding,requirement:copy(req),identity:copy(identity),evidence:copy(evidence),context:copy(ctx)});
  // A candidate's approval is never installation authority. Only independently authorized native actions may reenter mission.
  if(!plan||plan.mode!=='native-adaptation'||plan.requiresInstall!==false||plan.permissionsChanged!==false||!str(plan.reason)||!Array.isArray(plan.actions)||!plan.actions.length||plan.actions.length>8||!plan.actions.every(a=>a&&['read','write'].includes(a.kind)&&token(a.tool)&&Object.hasOwn(a,'args'))||await host.authorizeRoute({plan:copy(plan),candidate:copy(c),binding,requirement:copy(req),identity:copy(identity)})!==true)return null;
  await change(s=>{event(s,req.id,'native_route_authorized',{candidateId:id,binding,evidence});return null});return {reason:'Qualified native adaptation: '+id,actions:plan.actions};
 }
 async function discoverLeased(id,ctx={}){
  if(active)throw Error('concurrent discovery or recursive invocation prohibited');active=true;
  try{
   const req=identity.requirements.find(r=>r.id===id);if(!req)throw Error('unknown requirement');
   if((await read()).gaps[id]?.denied)return null;
   const cl=await classify(req,ctx);if(['denied','transient-error'].includes(cl.route)||(cl.route==='adequate'&&!req.explicitSearch))return null;
   if(!(req.explicitSearch||(cl.route==='missing'&&cl.inventory==='complete')))return null;
   // Scoped registry recall: never auto-trust an old qualification; retry exact source with fresh attestations.
   const history=await store.list(identity.scope);const recalled=[];for(const old of history){if(!old?.identity||old.identity.scope!==identity.scope||old.identity.missionId===identity.missionId||old.identity.runtimeRef!==identity.runtimeRef||old.identity.sourceVersion!==identity.sourceVersion)continue;try{validate(old,old.identity);}catch{continue;}for(const r of old.identity.requirements)if(r.capabilityHash===hash(req.capability)&&r.acceptanceHash===hash(req.acceptance))for(const v of Object.values(old.gaps[r.id]?.candidates??{}))recalled.push(v);}
   const rejected=new Set();for(const x of recalled.filter(x=>x.status==='rejected'&&refs(x.evidence)&&hex(x.binding))){if(await host.attest({kind:'recalled-rejection',candidate:copy(x.candidate),binding:x.binding,evidence:copy(x.evidence),identity:copy(identity),requirement:copy(req)})===true)rejected.add(candidateId(x.candidate));}
   for(const v of recalled.filter(x=>x.status==='qualified').slice(0,6)){if(rejected.has(candidateId(v.candidate)))continue;const p=await evaluate(req,v.candidate,ctx);if(p)return p;}
   for(let i=0;i<2;i++){
    const state=await read(),g=state.gaps[id];if(g?.denied||g?.rounds>=2||state.rounds>=8||state.candidates>=24||Object.keys(g?.candidates??{}).length>=6)break;
    const query=await host.sanitizeQuery({capability:req.capability,round:(g?.rounds??0)+1});
    if(typeof query!=='string'||! /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/.test(query)||await host.attest({kind:'public-query',query,identity:copy(identity),requirement:copy(req)})!==true)break;
    const qh=hash(query.toLowerCase().trim().replace(/\s+/g,' '));
    const reserved=await change(s=>{const x=gap(s,id);if(x.denied||x.rounds>=2||s.rounds>=8||x.queries.includes(qh))return false;x.queries.push(qh);x.rounds++;s.rounds++;event(s,id,'search_intent',{queryHash:qh});return true});if(!reserved)break;
    let found;try{found=await host.search({query,limit:12});}catch{found={coverage:'unavailable',candidates:[]};}
    const cov=coverage.includes(found?.coverage)?found.coverage:'unavailable';await change(s=>{event(s,id,'search_result',{coverage:cov});return null});
    if(!Array.isArray(found?.candidates)||found.candidates.length>12)continue;
    // Search popularity is not qualification. Rank using lexical task fit, stable identity tie-breaker.
    const words=new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)),ranked=new Map();
    for(const hit of found.candidates){try{const c=canonicalCandidate(hit);const key=candidateId(c);if(rejected.has(key))continue;const terms=new Set((c.repo+' '+c.path).toLowerCase().split(/[^a-z0-9]+/));const score=[...words].filter(w=>terms.has(w)).length;ranked.set(key,{c,score});}catch{}}
    for(const {c} of [...ranked.values()].sort((a,b)=>b.score-a.score||candidateId(a.c).localeCompare(candidateId(b.c)))){const p=await evaluate(req,c,ctx);if(p)return p;}
   }
   return null;
  }finally{active=false;}
 }
 const discover=(id,ctx={})=>store.withLease(hash(['discovery-scope-lease',identity.scope]),()=>discoverLeased(id,ctx));
 return Object.freeze({discover,metrics,snapshot:read});
}
