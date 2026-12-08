/** Route binding and execution evidence. Trusted host adapter required; no global tool interception. */
const str=x=>typeof x==='string'&&x.trim().length>0;
const list=x=>Array.isArray(x)&&x.every(str)&&new Set(x).size===x.length;
const uri=/^skills:\/\/plugins\/[\w.-]+\/[\w.-]+$/;
const validUri=x=>str(x)&&uri.test(x)&&!x.split('/').some(y=>y==='.'||y==='..');
const requireFn=(obj,keys)=>{for(const k of keys)if(typeof obj?.[k]!=='function')throw Error('missing trusted host binding: '+k)};
function index(items,key,check){if(!Array.isArray(items))throw Error('inventory unavailable');const m=new Map();for(const item of items){if(!check(item)||m.has(item[key]))throw Error('invalid or ambiguous inventory: '+key);m.set(item[key],item)}return m;}
export async function openRoutingSession(host,{scope,sourceVersion}){
 if(!str(scope)||!str(sourceVersion))throw Error('scope and version required');
 requireFn(host,['listSkills','listTools','readSkill','readToolContract','applySkill','matchTool','invoke','verifyResult','authorize','validateArgs','journal']);
 const skills=index(await host.listSkills(),'uri',x=>x&&validUri(x.uri)&&str(x.description));
 const tools=index(await host.listTools(),'name',x=>x&&str(x.name)&&str(x.description));
 const loaded=new Map(),contracts=new Map(),completed=new Map(),attempted=new Set(),inFlight=new Set(),locked=new Map();
 async function loadSkill(id){
  if(!skills.has(id))throw Error('skill not exposed: '+id);
  if(loaded.has(id))return loaded.get(id);
  const s=await host.readSkill(id);
  if(!s||s.uri!==id||!str(s.content)||!str(s.sourceRef))throw Error('canonical skill not loaded: '+id);
  // Host must load required dependencies and apply rules; a read or a name alone is not proof.
  const a=await host.applySkill({skill:s,scope,sourceVersion});
  if(a?.applied!==true||!list(a.evidence)||!a.evidence.length)throw Error('skill application not evidenced: '+id);
  const receipt={uri:id,sourceRef:s.sourceRef,evidence:a.evidence};
  await host.journal({event:'skill-applied',scope,sourceVersion,...receipt});loaded.set(id,receipt);return receipt;
 }
 async function contract(name){
  if(!tools.has(name))throw Error('tool not exposed: '+name);
  if(contracts.has(name))return contracts.get(name);
  const c=await host.readToolContract(name);
  if(!c||c.name!==name||!str(c.contractRef)||!str(c.description)||!['read','write'].includes(c.kind))throw Error('tool contract unavailable: '+name);
  contracts.set(name,c);return c;
 }
 async function run(requirement,selection){
  if(!requirement||!str(requirement.id)||!str(requirement.capability)||!str(requirement.acceptance)||!list(requirement.skills)||!requirement.skills.every(validUri)||!['read','write'].includes(requirement.kind)||!selection||!str(selection.tool)||!Object.hasOwn(selection,'args'))throw Error('invalid route requirement');
  const fingerprint=JSON.stringify([requirement.capability,requirement.acceptance,requirement.kind,[...requirement.skills].sort()]);
  if(locked.has(requirement.id)&&locked.get(requirement.id)!==fingerprint)throw Error('requirement changed; reconcile mission scope');
  locked.set(requirement.id,fingerprint);
  if(completed.has(requirement.id)||inFlight.has(requirement.id))throw Error('requirement already verified or in flight');
  inFlight.add(requirement.id);
  try{
  const requiredSkills=[];for(const id of requirement.skills)requiredSkills.push(await loadSkill(id));
  const c=await contract(selection.tool);
  if(c.kind!==requirement.kind)throw Error('tool kind mismatch');
  const match=await host.matchTool({requirement,contract:c,scope,sourceVersion});
  if(match?.match!==true||!str(match.reason))throw Error('tool does not satisfy required capability');
  const validated=await host.validateArgs({contract:c,args:selection.args,scope,sourceVersion});
  if(validated?.valid!==true||!Object.hasOwn(validated,'args'))throw Error('tool arguments not validated');
  if(requirement.kind==='write'&&(await host.authorize({requirement,contract:c,args:validated.args,scope,sourceVersion}))!==true)throw Error('write not authorized');
  // Never repeat a write in this session after an uncertain outcome; use existing mission reconciliation before opening a new route.
  if(requirement.kind==='write'&&attempted.has(requirement.id))throw Error('write outcome requires reconciliation');
  await host.journal({event:'tool-intent',scope,sourceVersion,requirement:requirement.id,capability:requirement.capability,tool:c.name,contractRef:c.contractRef,reason:match.reason,skills:requiredSkills.map(s=>s.uri)});
  if(requirement.kind==='write')attempted.add(requirement.id);
  let response;
  try{response=await host.invoke({name:c.name,args:validated.args,kind:c.kind,scope,sourceVersion});}
  catch(e){await host.journal({event:'tool-unresolved',scope,sourceVersion,requirement:requirement.id,tool:c.name,reason:'invocation failed; inspect redacted host diagnostic'});throw Error('invocation failed; inspect host diagnostic');}
  if(!response||response.isError===true||response.result?.isError===true||!str(response.resultRef)){
   await host.journal({event:'tool-unresolved',scope,sourceVersion,requirement:requirement.id,tool:c.name,reason:'error or missing observed result reference'});throw Error('no successful observed tool result');
  }
  const verification=await host.verifyResult({requirement,contract:c,response,scope,sourceVersion});
  if(verification?.accepted!==true||!list(verification.evidence)||!verification.evidence.length){await host.journal({event:'tool-unverified',scope,sourceVersion,requirement:requirement.id,tool:c.name,resultRef:response.resultRef});throw Error('required postcondition unverified');}
  const receipt={requirement:requirement.id,tool:c.name,contractRef:c.contractRef,resultRef:response.resultRef,skills:requiredSkills,evidence:verification.evidence};
  await host.journal({event:'route-verified',scope,sourceVersion,...receipt});completed.set(requirement.id,receipt);return receipt;
  } finally {inFlight.delete(requirement.id)}
 }
 return Object.freeze({inventory:()=>({skills:[...skills.keys()],tools:[...tools.keys()]}),run,completion(ids){if(!list(ids)||!ids.length)throw Error('required IDs needed');const missing=ids.filter(id=>!completed.has(id));return {ok:!missing.length,missing,receipts:ids.filter(id=>completed.has(id)).map(id=>structuredClone(completed.get(id)))}}});
}
