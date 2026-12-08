// Concrete public GitHub read-only adapter. Host must approve each network request; no credentials, redirects or code execution.
import {createHash} from 'node:crypto';
import {canonicalCandidate,candidateId} from '../core/capability-gap.mjs';
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const ownerRepo=c=>canonicalCandidate(c).repo.slice('https://github.com/'.length);
export function createGitHubDiscoveryAdapter({authorize,request=globalThis.fetch,attestQuery}){
 if(typeof authorize!=='function'||typeof request!=='function'||typeof attestQuery!=='function')throw Error('trusted network bindings required');
 async function get(path){
  if(!path.startsWith('/'))throw Error('invalid API path');const url=new URL(path,'https://api.github.com');if(url.origin!=='https://api.github.com'||await authorize({method:'GET',url:url.href})!==true)throw Error('network denied');
  const r=await request(url.href,{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(15000),headers:{Accept:'application/vnd.github+json','User-Agent':'JMC-Discovery/3.7'}});
  if(!r?.ok||r.redirected||r.url&&new URL(r.url).origin!==url.origin)throw Error('GitHub read failed');
  // Bound actual bytes before parsing, not just Content-Length.
  if(!r.body?.getReader)throw Error('bounded response reader unavailable');const reader=r.body.getReader();let total=0;const parts=[];try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>2_000_000)throw Error('GitHub response too large');parts.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}return JSON.parse(Buffer.concat(parts).toString('utf8'));
 }
 async function search({query,limit=12}){
  if(typeof query!=='string'||! /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,119}$/.test(query)||!Number.isInteger(limit)||limit<1||limit>12||await attestQuery(query)!==true)throw Error('unsafe public query');
  const search=await get('/search/repositories?q='+encodeURIComponent(query+' in:name,description,readme')+'&per_page=6');
  if(!Array.isArray(search.items)||!Number.isInteger(search.total_count)||search.total_count<search.items.length||typeof search.incomplete_results!=='boolean')throw Error('invalid repository response');let coverage=search.incomplete_results||search.total_count>search.items.length?'partial':'complete';const candidates=[];
  for(const item of search.items.slice(0,6)){
   if(item.private!==false||typeof item.full_name!=='string'||! /^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(item.full_name)||typeof item.default_branch!=='string'||!item.default_branch)continue;
   try{const repo=ownerRepo({repo:'https://github.com/'+item.full_name,revision:'0'.repeat(40),path:'SKILL.md'});const commit=await get('/repos/'+repo+'/commits/'+encodeURIComponent(item.default_branch));if(!sha(commit.sha)||!sha(commit.commit?.tree?.sha))throw Error('unpinned commit');const t=await get('/repos/'+repo+'/git/trees/'+commit.commit.tree.sha+'?recursive=1');if(t.truncated)coverage='partial';if(!Array.isArray(t.tree))throw Error('invalid tree');
    for(const row of t.tree.filter(x=>x.type==='blob'&&typeof x.path==='string'&&/(^|\/)SKILL\.md$/i.test(x.path)).slice(0,limit)){
     try{candidates.push(canonicalCandidate({repo:'https://github.com/'+item.full_name,revision:commit.sha,path:row.path}));}catch{}if(candidates.length>=limit)return {coverage:'partial',candidates};}
   }catch{coverage='partial';}
  }return {coverage,candidates};
 }
 async function readSource(input){const c=canonicalCandidate(input),path=c.path.split('/').map(encodeURIComponent).join('/'),data=await get('/repos/'+ownerRepo(c)+'/contents/'+path+'?ref='+c.revision);
  if(data.type!=='file'||data.path!==c.path||data.encoding!=='base64'||typeof data.content!=='string'||!sha(data.sha)||!Number.isInteger(data.size)||data.size<1||data.size>262144)throw Error('invalid source');const b64=data.content.replace(/\n/g,'');if(!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)||b64.length%4)throw Error('invalid encoding');const bytes=Buffer.from(b64,'base64');if(bytes.length!==data.size||bytes.toString('base64')!==b64)throw Error('source length mismatch');if(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==data.sha)throw Error('blob hash mismatch');const content=new TextDecoder('utf-8',{fatal:true}).decode(bytes);return {candidate:c,content,evidence:['github-blob:'+data.sha],candidateId:candidateId(c)};
 }
 return Object.freeze({search,readSource});
}
