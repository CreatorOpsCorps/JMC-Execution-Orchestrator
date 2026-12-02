// Pure evaluation helpers. The host owns observed evidence, storage, rendering and execution.
export const dimensions=Object.freeze(['routing','context','decomposition','efficiency','quality','verification','recovery','redundancy','autonomy','integrity']);
const validStates=new Set(['verified','pending','failed','stale','unknown']);
const nonempty=x=>typeof x==='string'&&x.trim().length>0;
const evidence=x=>Array.isArray(x)&&x.length>0&&x.every(nonempty);
export function progress(items){
 if(items==null)return {verified:0,total:null,percent:null};
 if(!Array.isArray(items)||new Set(items.map(x=>x.id)).size!==items.length||items.some(x=>!nonempty(x.id)||!validStates.has(x.status)))throw Error('invalid acceptance matrix');
 const counts=Object.fromEntries([...validStates].map(s=>[s,0]));
 for(const x of items)counts[x.status==='verified'&&!evidence(x.evidence)?'unknown':x.status]++;
 return {...counts,total:items.length,percent:items.length?Math.round(counts.verified/items.length*100):null};
}
export function qualification(scores={}, {critical='none',accepted=false,final=false}={}){
 if(!['none','suspected','verified'].includes(critical))throw Error('invalid critical gate');
 let sum=0,known=0,applicable=0;const values={};
 for(const d of dimensions){const x=scores[d]; if(x?.score==='NA'&&nonempty(x.reason)){values[d]='NA';continue;} applicable++;
 if(Number.isInteger(x?.score)&&x.score>=0&&x.score<=10&&evidence(x.evidence)&&nonempty(x.reason)){values[d]=x.score;known++;sum+=x.score;}else values[d]='U';}
 const complete=applicable>0&&known===applicable,normalized=complete?Math.round(sum/(10*applicable)*100):null;
 const status=critical==='verified'?'FAILED':critical==='suspected'?'BLOCKED':!final||!accepted||!complete?'PROVISIONAL':normalized>=90?'QUALIFIED':normalized>=80?'OPERATIONAL':normalized>=70?'NEEDS IMPROVEMENT':'FAILED';
 return {values,sum,possibleKnown:known*10,known,applicable,normalized,status};
}
export function checkpointDecision(current,previous=null,{manual=false}={}){
 if(!nonempty(current.scope)||!nonempty(current.revision)||!nonempty(current.fingerprint)||!Number.isInteger(current.exchange)||current.exchange<0)throw Error('missing checkpoint identity');
 if(previous&&previous.scope!==current.scope)throw Error('scope mismatch');
 if(manual)return {emit:true,reasons:['manual']};
 if(!current.substantial)return {emit:false,reasons:[]};
 if(!previous)return {emit:true,reasons:['baseline']};
 const reasons=[];const changed=current.fingerprint!==previous.fingerprint;
 if(current.revision!==previous.revision)reasons.push('scope revision');
 if(current.terminal&&current.terminal!==previous.terminal)reasons.push('terminal');
 if(changed){if(current.stageEvent&&current.stageEvent!==previous.stageEvent)reasons.push('stage');if(current.blockerEvent&&current.blockerEvent!==previous.blockerEvent)reasons.push('blocker/recovery');if(current.handoffEvent&&current.handoffEvent!==previous.handoffEvent)reasons.push('handoff');if(current.exchange-previous.exchange>=10)reasons.push('work interval');}
 return {emit:reasons.length>0,reasons};
}
