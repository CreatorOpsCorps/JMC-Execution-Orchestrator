// Actual recovery integration at the existing runMission public entry point.
import {openDiscoveryController} from './capability-gap.mjs';
export async function runDiscoveryMission({runCore,mission}){
 const d=mission.discovery;if(!d||typeof d!=='object'||typeof mission.onCheckpoint!=='function')throw Error('discovery bindings and mission checkpoint required');
 const identity={scope:mission.scope,sourceVersion:mission.sourceVersion,missionId:d.missionId,runtimeRef:d.runtimeRef,requirements:mission.requirements};
 if(mission.checkpoint&&(mission.checkpoint.scope!==mission.scope||mission.checkpoint.sourceVersion!==mission.sourceVersion))throw Error('mission checkpoint mismatch');
 const {discovery,...opts}=mission;let controller,last;
 try{controller=await openDiscoveryController({identity,store:d.store,host:d.host,create:!mission.checkpoint&&d.create===true});}catch{last='discovery_store_or_binding_unavailable';}
 const original=mission.recover;
 const validateGate=async(g,ctx)=>{
  if(typeof mission.validateGate!=='function'||await mission.validateGate(g,ctx)!==true)return false;
  if(ctx.journal?.some(e=>['authorization_denied','authorization_error'].includes(e.type)))return true;
  const state=controller?await controller.snapshot().catch(()=>null):null;const current=state?.gaps[ctx.requirement?.id];
  if(!current?.classification)return false;
  if(current.denied||current.classification.route==='adequate'||current.classification.route==='transient-error')return true;
  // Search exhaustion alone is not a hard gate. Require separate trusted attestation of actual missing authority/input.
  return current.rounds>=2&&await d.host.attest({kind:'hard-gate-after-discovery',gate:structuredClone(g),classification:current.classification,requirement:ctx.requirement,scope:mission.scope})===true;
 };
 // Discovery is a recovery proposal, not acceptance. Independent mission work and safe native fallback continue.
 const recover=async(req,ctx)=>{
  if(controller)try{const route=await controller.discover(req.id,ctx);if(route)return route;}catch{last='discovery_unavailable';}
  return typeof original==='function'?original(req,ctx):null;
 };
 // A missing controller is not a reason to claim a missing-capability gate. Trusted host may still establish other gates.
 const result=await runCore({...opts,recover,validateGate,onCheckpoint:async cp=>{
   const snapshot=controller?await controller.snapshot().catch(()=>null):null;await mission.onCheckpoint({...cp,discovery:snapshot,discoveryStatus:snapshot?(last??'recorded'):(last??'unavailable')});
 }});
 const snapshot=controller?await controller.snapshot().catch(()=>null):null;
 return {...result,checkpoint:{...result.checkpoint,discovery:snapshot,discoveryStatus:last??'recorded'},discovery:snapshot,discoveryStatus:last??'recorded',discoveryMetrics:controller?await controller.metrics().catch(()=>null):null};
}
// ECC bridge uses trusted scoped projection; discovery qualification alone is not production success.
export function discoveryLearningProjection({projectLessons,projectDiscoveryLessons,onGap=()=>{}}){
 return async(value,meta)=>{
  let ordinary=[],additional=[];
  try{if(typeof projectLessons==='function')ordinary=await projectLessons(value,meta);if(!Array.isArray(ordinary)||ordinary.length>50)throw Error('ordinary projection invalid');}catch{ordinary=[];onGap('projection_failed');}
  const cp=value?.checkpoint??value,d=value?.discovery??cp?.discovery;
  if(d&&typeof projectDiscoveryLessons==='function')try{
   const verified=Object.entries(cp.states??{}).filter(([,s])=>s.status==='verified').map(([id,s])=>({id,evidence:s.evidence}));
   const proposed=await projectDiscoveryLessons(structuredClone(d),{...meta,verified:structuredClone(verified)});
   if(!Array.isArray(proposed)||ordinary.length+proposed.length>50)throw Error('discovery projection invalid');
   for(const row of proposed){
    const event=d.events.find(e=>e.id===row.discoveryEventId&&e.requirement===row.requirementId);
    let allowed=false;
    if(row.kind==='verified_failure')allowed=event?.verifiedNegative===true&&event.evidence?.includes(row.evidence);
    if(row.kind==='verified_success'&&event?.type==='native_route_authorized'&&verified.some(r=>r.id===event.requirement&&r.evidence.includes(row.evidence))){
     const trace=(cp.journal??[]).filter(e=>e.requirement===event.requirement);
     const last=trace.findLastIndex(e=>e.type==='recovery_planned');
     allowed=last>=0&&trace[last].reason==='Qualified native adaptation: '+event.candidateId&&trace.slice(last+1).some(e=>e.type==='action_intent')&&trace.slice(last+1).some(e=>e.type==='verified'&&e.evidence?.includes(row.evidence));
    }
    if(!allowed){onGap('discovery_projection_unattested');continue;}additional.push(row);
   }
  }catch{onGap('discovery_projection_failed');}
  return [...ordinary,...additional];
 };
}
