import {canonical} from './context.mjs';
import {validatePlan} from './execution.mjs';
import {runDiscoveryMission} from './discovery-mission.mjs';

const nonempty=x=>typeof x==='string'&&x.trim().length>0;
const clone=x=>structuredClone(x);
const actionKey=a=>canonical({kind:a.kind,tool:a.tool,args:a.args});
const actionOK=a=>a&&['read','write'].includes(a.kind)&&nonempty(a.tool)&&Object.hasOwn(a,'args')&&(canonical(a),true);
const evidenceOK=e=>Array.isArray(e)&&e.length>0&&e.every(nonempty);
const errorInfo=(e,project)=>{try{const p=project(e);return {message:String(p?.message??'Diagnostic unavailable').slice(0,2000),code:String(p?.code??'UNKNOWN').slice(0,120),ref:typeof p?.ref==='string'?p.ref.slice(0,500):null};}catch{return {message:'Diagnostic projection failed',code:'PROJECTION_FAILED',ref:null};}};
const safeError=e=>({code:e?.code??e?.name??'ERROR',message:String(e?.message??e).replace(/(?:Bearer\s+|(?:password|token|secret|api[_ -]?key)\s*[:=]\s*)[^\s,;]+/gi,'[REDACTED]').slice(0,2000)});

/** Trusted host bindings only. This is not a security sandbox or an automatic host hook. */
async function runMissionCore({requirements,scope,sourceVersion,adapter,verify,recover,authorize=()=>false,reconcile,validateGate=()=>false,resumeGate,projectError=safeError,onCheckpoint,checkpoint,maxActions=100,maxRecovery=4,signal}){
 if(!nonempty(scope)||!nonempty(sourceVersion)||!requirements?.length||typeof adapter?.invoke!=='function'||typeof verify!=='function'||typeof onCheckpoint!=='function'||!Number.isInteger(maxActions)||maxActions<1||!Number.isInteger(maxRecovery)||maxRecovery<0)throw Error('invalid mission options');
 const nodes=requirements.map(r=>({id:r.id,deps:r.deps,kind:r.initial?.kind,tool:r.initial?.tool,args:r.initial?.args}));
 validatePlan(nodes);
 for(const r of requirements)if(!nonempty(r.acceptance)||!actionOK(r.initial))throw Error('invalid requirement');
 const fingerprint=canonical(requirements), states=new Map(requirements.map(r=>[r.id,{status:'pending',queue:[clone(r.initial)],attempted:[],recoveries:0,evidence:[],gate:null,pending:null}]));
 let journal=[],calls=0;const reconciliationSeen=new Set();
 if(checkpoint){
  if(checkpoint.schema!==1||checkpoint.scope!==scope||checkpoint.sourceVersion!==sourceVersion||checkpoint.fingerprint!==fingerprint||!Array.isArray(checkpoint.journal)||!Number.isInteger(checkpoint.calls)||checkpoint.calls<0||Object.keys(checkpoint.states??{}).length!==states.size)throw Error('mission checkpoint mismatch');
  for(const [id,s] of Object.entries(checkpoint.states)){
   if(!states.has(id)||!['pending','verified','unresolved','hard_gate','uncertain'].includes(s.status)||!Array.isArray(s.queue)||!s.queue.every(actionOK)||!Array.isArray(s.attempted)||!s.attempted.every(nonempty)||!Number.isInteger(s.recoveries)||s.recoveries<0||!Array.isArray(s.evidence)||(s.status==='verified'&&!evidenceOK(s.evidence))||(s.pending&&!actionOK(s.pending)))throw Error('invalid mission checkpoint');
   states.set(id,clone(s));
  }
  for(const r of requirements)if(states.get(r.id).status==='verified'&&r.deps.some(d=>states.get(d).status!=='verified'))throw Error('invalid verified dependency');
  journal=clone(checkpoint.journal);calls=checkpoint.calls;
  // Pending write intent might have reached its destination. Never replay blindly.
  for(const s of states.values())if(s.pending){s.status='uncertain';}
 }
 const snap=()=>({schema:1,scope,sourceVersion,fingerprint,calls,states:clone(Object.fromEntries(states)),journal:clone(journal)});
 const save=async()=>{await onCheckpoint(snap());};
 const emit=(r,type,details={})=>{const event={id:journal.length+1,requirement:r.id,type,...clone(details)};journal.push(event);return event.id;};
 const check=async(r,s,ctx)=>{
  try{const v=await verify(r,ctx);if(v?.accepted===true&&evidenceOK(v.evidence)){s.status='verified';s.evidence=clone(v.evidence);s.queue=[];s.gate=null;emit(r,'verified',{evidence:s.evidence});return true;}
   emit(r,'acceptance_not_met',{evidence:Array.isArray(v?.evidence)?v.evidence.filter(nonempty):[],reason:String(v?.reason??'Acceptance not demonstrated').slice(0,1000)});}
  catch(e){emit(r,'verification_error',{diagnostic:errorInfo(e,projectError)});}return false;
 };
 const ctxFor=(r,s)=>({scope,sourceVersion,requirement:clone(r),state:clone(s),journal:clone(journal.filter(e=>e.requirement===r.id)),dependencies:Object.fromEntries(r.deps.map(d=>[d,clone(states.get(d).evidence)]))});
 let exit=null;
 if(checkpoint){for(const r of requirements){const s=states.get(r.id);if(s.status==='unresolved'&&s.recoveries<maxRecovery&&typeof recover==='function'){s.status='pending';emit(r,'recovery_resumed');}if(s.status==='hard_gate'&&typeof resumeGate==='function'){const resumed=await resumeGate(r,ctxFor(r,s));if(resumed?.allowed===true&&evidenceOK(resumed.evidence)){s.status='pending';s.gate=null;emit(r,'gate_resumed',{evidence:resumed.evidence});}}}}
 await save();
 while(!exit){
  if(signal?.aborted){exit='cancelled';break;}
  const ready=requirements.filter(r=>(states.get(r.id).status==='pending'||(states.get(r.id).status==='uncertain'&&!reconciliationSeen.has(r.id)))&&r.deps.every(d=>states.get(d).status==='verified'));
  if(!ready.length)break;
  for(const r of ready){
   const s=states.get(r.id);
   if(signal?.aborted){exit='cancelled';break;}
   if(s.status==='uncertain'){
    reconciliationSeen.add(r.id);
    if(typeof reconcile!=='function'){emit(r,'reconciliation_required');continue;}
    try{
     const rr=await reconcile(r,ctxFor(r,s));
     if(!['applied','not_applied'].includes(rr?.outcome)||!evidenceOK(rr.evidence)){emit(r,'reconciliation_unresolved');continue;}
     emit(r,'reconciled',{outcome:rr.outcome,evidence:rr.evidence});const previous=s.pending;s.pending=null;s.status='pending';if(rr.outcome==='not_applied'&&previous)s.attempted=s.attempted.filter(k=>k!==actionKey(previous));
     if(rr.outcome==='applied'&&await check(r,s,{...ctxFor(r,s),reconciliation:rr})){await save();continue;}
     // A proven non-applied write may be proposed again by recovery, not automatically replayed.
    }catch(e){emit(r,'reconciliation_error',{diagnostic:errorInfo(e,projectError)});continue;}
   }
   if(s.queue.length===0){
    if(typeof recover!=='function'||s.recoveries>=maxRecovery){s.status='unresolved';emit(r,'recovery_unavailable',{attempts:s.recoveries});await save();continue;}
    s.recoveries++;let proposal;
    try{proposal=await recover(r,ctxFor(r,s));}catch(e){emit(r,'recovery_error',{diagnostic:errorInfo(e,projectError)});await save();continue;}
    if(proposal?.gate){
     const g=proposal.gate, observed=journal.filter(e=>e.requirement===r.id&&['action_error','acceptance_not_met','authorization_denied','reconciled','verification_error'].includes(e.type));
     const ids=Array.isArray(g.eventIds)?g.eventIds:[];let gateApproved=false;try{gateApproved=await validateGate(g,ctxFor(r,s))===true;}catch(e){emit(r,'gate_validation_error',{diagnostic:errorInfo(e,projectError)});}
     // Claims alone are not proof. External gates require a cited observed event plus an explicit missing input and recovery record.
     if(nonempty(g.condition)&&nonempty(g.missing)&&nonempty(g.resume)&&nonempty(g.isolation)&&Array.isArray(g.alternatives)&&g.alternatives.length&&g.alternatives.every(a=>nonempty(a.route)&&nonempty(a.reason)&&Array.isArray(a.eventIds)&&a.eventIds.every(id=>observed.some(e=>e.id===id))&&(a.eventIds.length>0||a.prohibited===true))&&ids.length&&ids.every(id=>observed.some(e=>e.id===id))&&gateApproved){
      s.status='hard_gate';s.gate=clone(g);emit(r,'gate_recorded',{gate:g});
     }else emit(r,'gate_rejected',{reason:'Missing observed evidence, isolation, recovery alternatives or precise missing input'});
     await save();continue;
    }
    const actions=proposal?.actions;
    if(!nonempty(proposal?.reason)||!Array.isArray(actions)||!actions.length||!actions.every(actionOK)){emit(r,'recovery_rejected',{reason:'No executable decomposed recovery route'});await save();continue;}
    const fresh=[];const seen=new Set(s.attempted);
    for(const a of actions){const key=actionKey(a);if(!seen.has(key)){seen.add(key);fresh.push(clone(a));}}
    if(!fresh.length){emit(r,'recovery_rejected',{reason:'Equivalent actions already attempted'});await save();continue;}
    s.queue=fresh;emit(r,'recovery_planned',{reason:proposal.reason,actions:fresh.map(a=>({kind:a.kind,tool:a.tool}))});await save();
   }
   if(calls>=maxActions){exit='resource_limit';break;}
   const a=s.queue.shift();if(!a)continue;const key=actionKey(a);
   if(s.attempted.includes(key)){emit(r,'duplicate_rejected',{tool:a.tool});await save();continue;}
   if(a.kind==='write'){
    let allowed=false;try{allowed=(await authorize(a,ctxFor(r,s)))===true;}catch(e){emit(r,'authorization_error',{diagnostic:errorInfo(e,projectError)});}
    if(!allowed){emit(r,'authorization_denied',{tool:a.tool});s.queue=[];await save();continue;}
    s.pending=clone(a);reconciliationSeen.delete(r.id);
   }
   s.attempted.push(key);calls++;emit(r,'action_intent',{tool:a.tool,kind:a.kind});await save();
   let value;
   try{value=await adapter.invoke(a,ctxFor(r,s));canonical(value);}
   catch(e){emit(r,'action_error',{tool:a.tool,diagnostic:errorInfo(e,projectError)});s.queue=[];if(a.kind==='write')s.status='uncertain';await save();continue;}
   emit(r,'action_returned',{tool:a.tool});await save();
   const verified=await check(r,s,{...ctxFor(r,s),action:clone(a),value});
   if(a.kind==='write'&&!verified){s.status='uncertain';s.queue=[];}else s.pending=null;
   await save();
  }
  // The ready filter prevents repeated reconciliation without new write intent in this invocation.
 }
 const allVerified=requirements.every(r=>states.get(r.id).status==='verified');
 const remaining=requirements.filter(r=>states.get(r.id).status!=='verified');
 const gateClosure=new Set(remaining.filter(r=>states.get(r.id).status==='hard_gate').map(r=>r.id));
 let changed=true;while(changed){changed=false;for(const r of remaining)if(!gateClosure.has(r.id)&&r.deps.some(d=>gateClosure.has(d))&&states.get(r.id).status==='pending'){gateClosure.add(r.id);changed=true;}}
 const reason=allVerified?'verified':exit??(remaining.every(r=>gateClosure.has(r.id))?'hard_gate':'incomplete_unverified');
 await save();
 return {ok:allVerified,reason,checkpoint:snap(),remaining:remaining.map(r=>({id:r.id,status:states.get(r.id).status,dependencies:r.deps.filter(d=>states.get(d).status!=='verified')}))};
}

// The existing public mission entry point now invokes discovery recovery for compatible trusted hosts.
// Legacy/native-only invocations retain execution semantics and report the missing binding.
export async function runMission(options){
 if(options?.discovery)return runDiscoveryMission({runCore:runMissionCore,mission:options});
 const result=await runMissionCore(options);
 return {...result,discoveryStatus:'native_or_unbound'};
}
