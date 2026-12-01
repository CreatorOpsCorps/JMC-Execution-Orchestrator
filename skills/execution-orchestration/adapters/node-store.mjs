import {mkdir,readFile,writeFile,rename,link,unlink,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {canonical,evidenceKey,validateEvidence} from '../core/context.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
// Root must be explicitly authorized and private; single checkpoint writer per workflow.
export async function nodeStore(root,scope){if(!root||!scope)throw Error('root and scope required');const dir=join(resolve(root),hash(scope));await mkdir(dir,{recursive:true,mode:0o700});
 const path=(kind,key)=>join(dir,kind+'-'+hash(key)+'.json');
 async function read(kind,key){try{return JSON.parse(await readFile(path(kind,key),'utf8'));}catch(e){if(e.code==='ENOENT')return undefined;throw e;}}
 async function write(kind,key,value,immutable=false){const target=path(kind,key),tmp=target+'.'+randomUUID()+'.tmp';await writeFile(tmp,canonical(value),{mode:0o600,flag:'wx'});try{if(immutable){try{await link(tmp,target);}catch(e){if(e.code!=='EEXIST')throw e;const old=await read(kind,key);if(canonical(old)!==canonical(value))throw Error('immutable evidence conflict');}}else await rename(tmp,target);}finally{await unlink(tmp).catch(()=>{});}}
 return {scope,async put(e){validateEvidence(e);if(e.scope!==scope)throw Error('scope mismatch');const k=evidenceKey(e);await write('evidence',k,e,true);return k;},get:k=>read('evidence',k),async list(){const names=(await readdir(dir)).filter(n=>/^evidence-[a-f0-9]{64}\.json$/.test(n));const rows=[];for(const name of names){const e=JSON.parse(await readFile(join(dir,name),'utf8'));validateEvidence(e);if(e.scope!==scope||name!=='evidence-'+hash(evidenceKey(e))+'.json')throw Error('evidence integrity mismatch');rows.push(e);}return rows;},cacheGet:k=>read('cache',k),cachePut:(k,v)=>write('cache',k,v),checkpointGet:id=>read('checkpoint',id),async checkpointPut(id,cp){if(cp.scope!==scope)throw Error('scope mismatch');await write('checkpoint',id,cp);}};}
