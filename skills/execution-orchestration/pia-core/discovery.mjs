/** Live skill metadata, not instruction text or permissions. No host assumptions. */
const URI = /^skills:\/\/plugins\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/;
const STOP = new Set('a an and are as at be by for from has have how i in is it of on or that the this to use what when with you your me my can please want'.split(' '));
const tokens = (s) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(x=>x.length>1&&!STOP.has(x))??[]);
const compare = (a,b) => a<b?-1:a>b?1:0;
const sorted = (a) => [...a].sort(compare);
export function reconcileSkills(live, previous=null) {
  if (!Array.isArray(live)) throw Error('Live skill inventory must be a complete array');
  const records = new Map();
  for (const item of live) {
    if (!item || typeof item.uri !== 'string' || typeof item.description !== 'string') throw Error('Malformed live skill inventory');
    const m = URI.exec(item.uri);
    if (!m || [m[1],m[2]].some(x=>x==='.'||x==='..')) throw Error('Unsupported skill URI; do not treat this as complete coverage');
    const record = {uri:item.uri,plugin:m[1],skill:m[2],description:item.description};
    if (records.has(item.uri) && records.get(item.uri).description !== item.description) throw Error('Conflicting skill metadata');
    records.set(item.uri,record);
  }
  const skills = [...records.values()].sort((a,b)=>compare(a.uri,b.uri));
  if (previous && (previous.schema !== 'jmc.pia.live-skills.v1'||!Array.isArray(previous.skills))) throw Error('Invalid prior snapshot');
  const before = new Map((previous?.skills??[]).map(x=>[x.uri,x.description]));
  const added = [], changed = [], unchanged = [], removed = [];
  for (const x of skills) {if (!before.has(x.uri)) added.push(x.uri);else if(before.get(x.uri)!==x.description) changed.push(x.uri);else unchanged.push(x.uri);}
  for (const uri of before.keys()) if (!records.has(uri)) removed.push(uri);
  return {schema:'jmc.pia.live-skills.v1',status:'live-metadata',skills,delta:{added:sorted(added),changed:sorted(changed),removed:sorted(removed),unchanged:sorted(unchanged)},notice:'Availability is a live host observation only; metadata equality does not prove source equality. Read selected current skills.'};
}
export function selectSkills(snapshot, query, {plugin=null,jmcOnly=true,limit=6}={}) {
  if (!snapshot || snapshot.schema!=='jmc.pia.live-skills.v1'||!Array.isArray(snapshot.skills)) throw Error('Invalid skill snapshot');
  if (typeof query!=='string'||!Number.isInteger(limit)||limit<1||limit>30) throw Error('Invalid query/limit');
  const q=tokens(query), matches=[];
  const inScope=snapshot.skills.filter(s=>plugin?s.plugin===plugin:(!jmcOnly||s.plugin.startsWith('jmc-')));
  for (const s of inScope) {
    const name=tokens(s.skill),description=tokens(s.description),owner=tokens(s.plugin);
    let score=0; for (const term of q) score+=4*Number(name.has(term))+2*Number(description.has(term))+Number(owner.has(term));
    if (score>0) matches.push({...s,score});
  }
  matches.sort((a,b)=>b.score-a.score||compare(a.uri,b.uri));
  return {status:matches.length?'navigation-only':'no-lexical-match',candidates:matches.slice(0,limit),coverage:{visible:snapshot.skills.length,inScope:inScope.length,matched:matches.length,returned:Math.min(matches.length,limit)},notice:'Read actual current selected skills; lexical misses are not proof of absence. Static graph references are not live skill availability.'};
}
export async function discoverSkills(adapter,query,options={},previous=null) {
  if (typeof adapter?.listSkills!=='function') return {status:'unavailable',candidates:[],notice:'No live host inventory; do not promote cached skills to current availability.'};
  try {const snapshot=reconcileSkills(await adapter.listSkills(),previous);return {snapshot,packet:selectSkills(snapshot,query,options)};}
  catch(e) {return {status:'unavailable',candidates:[],notice:String(e.message??e)};}
}
