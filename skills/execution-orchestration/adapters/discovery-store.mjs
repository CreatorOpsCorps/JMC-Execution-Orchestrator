// Private single-writer CAS store; authorization and trusted root supplied by host. Crash lock fails closed.
import {mkdir,lstat,readFile,writeFile,rename,unlink,readdir,open} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
const hash=x=>createHash('sha256').update(x).digest('hex');
const valid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export async function openDiscoveryStore({root,scope,authorize}){
 if(typeof root!=='string'||!root||typeof scope!=='string'||! /^[A-Za-z0-9_.:-]{1,120}$/.test(scope)||scope.toLowerCase()==='global'||typeof authorize!=='function'||await authorize({operation:'open',scope})!==true)throw Error('private authorized discovery store required');
 const dir=join(resolve(root),hash(scope),'discovery-v2');await mkdir(dir,{recursive:true,mode:0o700});
 async function check(){const s=await lstat(dir);if(!s.isDirectory()||s.isSymbolicLink())throw Error('invalid store');}
 async function permit(operation,key){if(key!==undefined&&!valid(key)||await authorize({operation,scope,key})!==true)throw Error('discovery store access denied');await check();}
 async function raw(key){try{const path=join(dir,key+'.json'),s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>1048576)throw Error('invalid registry row');const row=JSON.parse(await readFile(path,'utf8'));if(row?.identity?.scope!==scope||hash(JSON.stringify([scope,row.identity.missionId]))!==key)throw Error('registry scope/identity mismatch');return row;}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 return {async withLease(key,fn){await permit('write',key);const path=join(dir,key+'.mission.lock');const h=await open(path,'wx',0o600);try{return await fn()}finally{await h.close();await unlink(path);}},async read(key){await permit('read',key);return raw(key);},async transact(key,fn){await permit('write',key);const lock=join(dir,key+'.lock');const handle=await open(lock,'wx',0o600);let temp;
  try{const prev=await raw(key);const next=fn(structuredClone(prev));if(!next||next.identity?.scope!==scope||hash(JSON.stringify([scope,next.identity.missionId]))!==key)throw Error('registry write identity mismatch');const data=JSON.stringify(next);if(Buffer.byteLength(data)>1048576)throw Error('registry capacity exceeded');temp=join(dir,key+'.'+randomUUID()+'.tmp');await writeFile(temp,data,{flag:'wx',mode:0o600});const f=await open(temp,'r');try{await f.sync()}finally{await f.close()}await rename(temp,join(dir,key+'.json'));temp=null;const d=await open(dir,'r');try{await d.sync()}finally{await d.close()}if(JSON.stringify(await raw(key))!==data)throw Error('registry readback mismatch');}
  finally{if(temp)await unlink(temp).catch(()=>{});await handle.close();await unlink(lock);}},async list(wanted){if(wanted!==scope)throw Error('registry scope mismatch');await permit('list');const names=(await readdir(dir)).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).sort();if(names.length>200)throw Error('registry capacity review required');const rows=[];for(const n of names)rows.push(await raw(n.slice(0,-5)));return rows.filter(Boolean);}};
}
