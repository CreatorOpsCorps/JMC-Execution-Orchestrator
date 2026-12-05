import test from 'node:test';
import assert from 'node:assert/strict';
import {runMission} from '../core/mission.mjs';
const a=(tool,kind='read',args={})=>({tool,kind,args});
const req=(id,deps=[],initial=a(id))=>({id,deps,initial,acceptance:'actual output verified'});
const base={scope:'test',sourceVersion:'v1',onCheckpoint:async()=>{},verify:async(r,c)=>({accepted:c.value==='pass',evidence:['artifact:test']})};
test('failed first route decomposes, recovers and unlocks dependent work',async()=>{
 const seen=[];const r=await runMission({...base,requirements:[req('build'),req('test',['build']),req('independent')],adapter:{invoke:async x=>{seen.push(x.tool);if(x.tool==='build')throw Error('SDK unavailable');return x.tool==='inspect'?'diagnosed':'pass';}},recover:async()=>({reason:'inspect configuration and use alternate CI',actions:[a('inspect'),a('ci')]})});
 assert.equal(r.reason,'verified');assert.deepEqual(seen,['build','independent','inspect','ci','test']);assert(r.checkpoint.journal.some(e=>e.diagnostic?.message==='SDK unavailable'));
});
test('unsupported blocker rejected, repeated review rejected, independent work retained',async()=>{
 const r=await runMission({...base,maxRecovery:2,requirements:[req('bad'),req('good')],adapter:{invoke:async x=>{if(x.tool==='bad')throw Error('failure');return 'pass';}},recover:async(r,c)=>c.state.recoveries===1?{gate:{condition:'impossible'}}:{reason:'again',actions:[a('bad')]}});
 assert.equal(r.reason,'incomplete_unverified');assert.equal(r.checkpoint.states.good.status,'verified');assert.equal(r.checkpoint.calls,2);assert(r.checkpoint.journal.some(e=>e.type==='gate_rejected'));assert(r.checkpoint.journal.some(e=>e.type==='recovery_rejected'));
});
test('tool success does not prove acceptance',async()=>{const r=await runMission({...base,requirements:[req('x')],adapter:{invoke:async()=>true}});assert.equal(r.ok,false);assert.equal(r.reason,'incomplete_unverified');});
test('actual denied write, no invocation, gate evidence, independent work',async()=>{
 const r=await runMission({...base,requirements:[req('write',[],a('write','write')),req('dependent',['write']),req('other')],validateGate:async()=>true,adapter:{invoke:async x=>{assert.equal(x.tool,'other');return 'pass';}},recover:async(r,c)=>{const id=c.journal.find(e=>e.type==='authorization_denied').id;return {gate:{condition:'authorization denied',missing:'write permission',resume:'authorize operation',isolation:'write only',eventIds:[id],alternatives:[{route:'write',reason:'denied',eventIds:[id]}]}};}});
 assert.equal(r.reason,'hard_gate');assert.equal(r.checkpoint.states.other.status,'verified');assert.equal(r.checkpoint.calls,1);
});
test('ambiguous write never replays after resume; independent branch proceeds',async()=>{
 const requirements=[req('write',[],a('write','write')),req('other')];let writes=0,pending;
 const opts={...base,requirements,authorize:()=>true,adapter:{invoke:async x=>{if(x.kind==='write'){writes++;throw Error('timeout');}return 'pass';}}};
 const r=await runMission({...opts,onCheckpoint:async c=>{if(c.states.write.pending&&!pending)pending=c;}});
 assert.equal(r.reason,'incomplete_unverified');assert.equal(r.checkpoint.states.other.status,'verified');assert(pending);
 const q=await runMission({...opts,checkpoint:pending});assert.equal(writes,1);assert.equal(q.checkpoint.states.write.status,'uncertain');
 const z=await runMission({...opts,checkpoint:r.checkpoint,reconcile:async()=>({outcome:'applied',evidence:['external receipt']}),verify:async(r,c)=>({accepted:!!c.reconciliation,evidence:['readback']})});assert.equal(z.ok,true);assert.equal(writes,1);
});
test('resource exhaustion and cancellation never become completion or hard gate',async()=>{
 const opts={...base,requirements:[req('x'),req('y')],adapter:{invoke:async()=> 'pass'}};
 assert.equal((await runMission({...opts,maxActions:1})).reason,'resource_limit');
 const ctrl=new AbortController();ctrl.abort();assert.equal((await runMission({...opts,signal:ctrl.signal})).reason,'cancelled');
});
test('checkpoint scope and changed acceptance rejected',async()=>{const opts={...base,requirements:[req('x')],adapter:{invoke:async()=> 'pass'}};const r=await runMission(opts);await assert.rejects(runMission({...opts,sourceVersion:'v2',checkpoint:r.checkpoint}));await assert.rejects(runMission({...opts,requirements:[{...req('x'),acceptance:'changed'}],checkpoint:r.checkpoint}));});

test('observed error plus a proposed certificate is not independently confirmed',async()=>{const r=await runMission({...base,requirements:[req('x')],maxRecovery:1,adapter:{invoke:async()=>{throw Error('not installed');}},recover:async(r,c)=>{const id=c.journal.find(e=>e.type==='action_error').id;return {gate:{condition:'not installed',missing:'tool',resume:'install',isolation:'x',eventIds:[id],alternatives:[{route:'local',reason:'failed',eventIds:[id]}]}};}});assert.equal(r.reason,'incomplete_unverified');assert(r.checkpoint.journal.some(e=>e.type==='gate_rejected'));});
test('write returned but failed acceptance requires reconciliation, no replay',async()=>{let writes=0;const r=await runMission({...base,requirements:[req('w',[],a('w','write'))],authorize:()=>true,adapter:{invoke:async()=>{writes++;return 'not accepted';}},reconcile:async()=>({outcome:'applied',evidence:['receipt']}),verify:async(r,c)=>({accepted:!!c.reconciliation,evidence:['verified receipt']})});assert.equal(r.ok,true);assert.equal(writes,1);});
test('unresolved recovery can resume with a larger authorized budget',async()=>{const opts={...base,requirements:[req('x')],adapter:{invoke:async x=>{if(x.tool==='x')throw Error('failure');return 'pass';}}};const r=await runMission({...opts,maxRecovery:0});const q=await runMission({...opts,checkpoint:r.checkpoint,maxRecovery:1,recover:async()=>({reason:'new route',actions:[a('alternate')]})});assert(q.ok);});
