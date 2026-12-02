#!/usr/bin/env python3
"""JMC Plugin Intelligence Architecture 1.0. Local, dependency-free navigation index.
Source documents remain authoritative; graph labels and inferred links are navigation only.
"""
import argparse, hashlib, json, re, sys, os, collections, pathlib, tempfile
from pathlib import Path, PurePosixPath
SCHEMA='jmc.pia.index.v1'; CORE='1.0.0'
TEXT_EXT={'.md','.py','.mjs','.js','.json','.yaml','.yml','.toml','.txt','.csv','.ts','.kt'}
STOP=set('a an and are as at be by for from has have how i in is it of on or that the this to use what when with you your'.split())
REF=re.compile(r'(?:\.\./)*(?:references|scripts|core|adapters|tools|tests|skills)/[A-Za-z0-9_.@/-]+\.(?:md|json|py|mjs|js|yaml|yml|txt|csv|toml|ts|kt)')

def canonical(o): return json.dumps(o,ensure_ascii=False,sort_keys=True,separators=(',',':'))
def digest(b): return hashlib.sha256(b).hexdigest()
def atomic(path,obj):
    p=Path(path);p.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile('w',encoding='utf-8',dir=p.parent,delete=False) as f:
        tmp=f.name; f.write(canonical(obj)+'\n')
    os.replace(tmp,p)
def safe(rel):
    p=PurePosixPath(rel)
    if not rel or '\\' in rel or p.is_absolute() or any(x in ('.','..') for x in p.parts) or str(p)!=rel: raise ValueError('unsafe path: '+rel)
    return rel

def resolved(root,rel):
    safe(rel); p=root/rel
    if p.is_symlink() or not p.resolve().is_relative_to(root.resolve()): raise ValueError('unsafe file: '+rel)
    return p

def kind(p):
    if re.fullmatch(r'skills/[^/]+/SKILL\.md',p): return 'skill'
    if '/tests/' in '/'+p or Path(p).name.startswith('test_') or '.test.' in p: return 'test'
    if Path(p).suffix in ('.py','.mjs','.js','.kt','.ts'): return 'utility'
    if 'contract' in p or 'protocol' in p: return 'contract'
    if 'rules' in Path(p).name: return 'rule'
    if '/references/' in '/'+p: return 'reference'
    return 'document'

def included(p):
    if any(x in {'.git','__pycache__','node_modules','knowledge-routing','licenses','notices','fixtures'} or x=='pia-core' for x in PurePosixPath(p).parts): return False
    if p.endswith('plugin.json') or Path(p).suffix.lower() not in TEXT_EXT: return False
    if any(x in p.lower() for x in ('source-inventory','source_inventory','source-audit','source_register','archive-inventory','archive_inventory','third-party-notices','source-notes','test-results','test_results','/license')): return False
    return True

def terms(s):return {t for t in re.findall(r'[\w]+',s.casefold()) if len(t)>1 and t not in STOP}
def label(p,text):
    m=re.search(r'^description:\s*([^\n]+)',text,re.M) if kind(p)=='skill' else None
    if not m: m=re.search(r'^#\s+([^\n]+)',text,re.M)
    return (m.group(1).strip().strip('"\'') if m else Path(p).stem.replace('-',' ').replace('_',' '))[:420]

def record(p,b):
    text=b.decode('utf-8'); lines=text.splitlines(); sections=[]
    for i,line in enumerate(lines,1):
        m=re.match(r'^(#{1,6})\s+(.+?)\s*#*$',line)
        if m: sections.append([i,len(m.group(1)),m.group(2)[:160]])
    sections=sections[:150]
    # Keep only navigational headings, not arbitrary body text or private examples.
    return {'path':p,'kind':kind(p),'label':label(p,text),'sha256':digest(b),'bytes':len(b),'lines':len(lines),'headings':sections,'mentions':sorted(set(REF.findall(text))),'provenance':'source-bytes'}

def resolve_link(src,raw,paths):
    import posixpath
    base=posixpath.dirname(src); candidates=[posixpath.normpath(posixpath.join(base,raw)),posixpath.normpath(raw)]
    if src.startswith('skills/'):
        scope='/'.join(src.split('/')[:2]);candidates.insert(1,posixpath.normpath(posixpath.join(scope,raw)))
    exact=[p for p in dict.fromkeys(candidates) if p in paths]
    if len(exact)==1:return exact[0]
    if len(exact)>1:return None
    found=[p for p in paths if p.endswith('/'+raw)]
    return found[0] if len(found)==1 else None

def build(plugin,version,records,policy,source_mode='source-bytes',release=None):
    if not isinstance(records,list) or not records:raise ValueError('empty inventory')
    nodes={}
    for r in records:
        p=safe(r['path']);
        if p in nodes:raise ValueError('duplicate path '+p)
        nodes[p]=dict(r)
    paths=set(nodes);edges=set();unresolved=[]
    for p,r in nodes.items():
        for raw in r.get('mentions',[]):
            dst=resolve_link(p,raw,paths)
            if dst and dst!=p: edges.add((p,dst,'mentions'))
            elif not dst:unresolved.append([p,raw])
        if p.startswith('skills/') and p.count('/')>2:
            owner='/'.join(p.split('/')[:2])+'/SKILL.md'
            if owner in paths:edges.add((owner,p,'contains'))
    for a,b in policy.get('requires',[]):
        if a not in paths or b not in paths:raise ValueError('missing required edge '+a+' -> '+b)
        edges.add((a,b,'requires'))
    pins=policy.get('pinned',[])
    if any(x not in paths for x in pins):raise ValueError('missing pinned path')
    return {'schema':SCHEMA,'core':CORE,'plugin':plugin,'version':version,'source_release':release,'source_mode':source_mode,'nodes':dict(sorted(nodes.items())),'edges':[list(x) for x in sorted(edges)],'pinned':sorted(set(pins)),'unresolved_mentions':sorted(unresolved),'policy':policy}

def read_index(p):
    d=json.loads(Path(p).read_text(encoding='utf-8'))
    if d.get('schema')!=SCHEMA or d.get('core')!=CORE:raise ValueError('unsupported schema/core')
    if not isinstance(d.get('nodes'),dict) or not isinstance(d.get('edges'),list):raise ValueError('malformed graph')
    for p,r in d['nodes'].items():
        safe(p)
        if r.get('path')!=p:raise ValueError('mismatched node')
    for a,b,k in d['edges']:
        if a not in d['nodes'] or b not in d['nodes'] or k not in ('mentions','contains','requires'):raise ValueError('invalid edge')
    if any(p not in d['nodes'] for p in d.get('pinned',[])):raise ValueError('invalid pin')
    return d

def scan(root,policy,previous=None):
    root=Path(root).resolve(); manifest=root/'plugin.json'
    if not manifest.exists():manifest=root/'.codex-plugin/plugin.json'
    m=json.loads(manifest.read_text(encoding='utf-8'));old=(previous or {}).get('nodes',{});out=[];changed=[];reused=[];skipped=[]
    for p in sorted(root.rglob('*')):
        if p.is_symlink() or not p.is_file():continue
        rel=p.relative_to(root).as_posix()
        if not included(rel):continue
        try:
            b=resolved(root,rel).read_bytes(); sha=digest(b)
            prev=old.get(rel,{})
            if prev.get('sha256')==sha and prev.get('provenance')=='source-bytes':out.append(prev);reused.append(rel)
            else:out.append(record(rel,b));changed.append(rel)
        except (UnicodeDecodeError,ValueError,OSError) as e:skipped.append({'path':rel,'reason':type(e).__name__})
    d=build(m['name'],m['version'],out,policy)
    d['scan']={'changed':changed,'reused':reused,'deleted':sorted(set(old)-set(d['nodes'])),'skipped':skipped}
    return d

def verify(d,root,paths=None):
    root=Path(root).resolve();bad=[];unverified=[];checked=[]
    for p in sorted(paths if paths is not None else d['nodes']):
        r=d['nodes'][p]
        if not r.get('sha256'):unverified.append(p);continue
        try:
            if digest(resolved(root,p).read_bytes())!=r['sha256']:bad.append(p)
            else:checked.append(p)
        except (OSError,ValueError):bad.append(p)
    if paths is None:
        for p in root.rglob('*'):
            if p.is_file() and not p.is_symlink():
                rel=p.relative_to(root).as_posix()
                if included(rel) and rel not in d['nodes']:bad.append('new source: '+rel)
    manifest=root/'plugin.json'
    if not manifest.exists():manifest=root/'.codex-plugin/plugin.json'
    try:
        m=json.loads(manifest.read_text(encoding='utf-8'))
        if m['name']!=d['plugin'] or m['version']!=d['version']:bad.append('manifest identity/version')
    except Exception:bad.append('manifest unavailable')
    return {'status':'stale' if bad else 'unverified' if unverified else 'verified','checked':checked,'stale_or_missing':bad,'unverified':unverified}

def adjacency(d,kinds=None,reverse=False):
    adj=collections.defaultdict(list)
    for a,b,k in d['edges']:
        if kinds is None or k in kinds:adj[b if reverse else a].append((a if reverse else b,k))
    return adj

def closure(d,seeds,kinds=('requires',),reverse=False):
    adj=adjacency(d,set(kinds),reverse);seen=set(seeds);q=collections.deque(sorted(seen))
    while q:
        for n,_ in adj[q.popleft()]:
            if n not in seen:seen.add(n);q.append(n)
    return sorted(seen)

def rank(d,q):
    qt=terms(q);scores=[]
    if not qt:return []
    for p,r in d['nodes'].items():
        # Search paths, descriptive metadata, and section names. No semantic claim.
        title=terms(r.get('label','')+' '+p.replace('SKILL.md',''))
        headings=terms(' '.join(h[2] for h in r.get('headings',[])))
        score=3*len(qt&title)+len(qt&headings)
        if score:scores.append((score,p))
    return sorted(scores,key=lambda t:(-t[0],t[1]))

def plan(d,q,seeds,budget=48000,root=None,limit=8):
    if budget<1 or limit<0:raise ValueError('positive budget required')
    if any(s not in d['nodes'] for s in seeds):return {'status':'missing-seed','missing':[s for s in seeds if s not in d['nodes']]}
    required=closure(d,set(seeds)|set(d['pinned']))
    # A reference selection also requires its containing skill. Do not expand all contains edges.
    while True:
        owners={ '/'.join(p.split('/')[:2])+'/SKILL.md' for p in required if p.startswith('skills/') and p.count('/')>2}
        expanded=closure(d,set(required)|{p for p in owners if p in d['nodes']})
        if expanded==required:break
        required=expanded
    def project(p):
        r=d['nodes'][p];return {k:r[k] for k in ('path','kind','label','sha256','bytes','lines') if k in r}
    packet={'status':'navigation-only' if not seeds else 'source-check-required','plugin':d['plugin'],'version':d['version'],'core':CORE,'mandatory':[project(p) for p in required],'candidates':[],'coverage':{'indexed_files':len(d['nodes']),'selected_files':len(required),'unresolved_mentions':len(d.get('unresolved_mentions',[]))},'source_mode':d['source_mode'],'notice':'Read exact mandatory source; candidates are lexical navigation, not authority. Confirm task coverage and resolve missing evidence. No automatic authorization.'}
    if root:
        v=verify(d,root,required);packet['verification']=v
        if v['status']=='stale':packet['status']='stale-index'
        elif v['status']=='verified' and seeds:packet['status']='navigation-verified'
    mandatory_bytes=sum(d['nodes'][p].get('bytes',0) for p in required)
    packet['mandatory_source_bytes']=mandatory_bytes;packet['budget_bytes']=budget
    # budget includes selected source estimate AND packet, not host context/tokens.
    if mandatory_bytes+len(canonical(packet).encode('utf-8'))>budget:return {'status':'blocked-budget','mandatory_source_bytes':mandatory_bytes,'budget_bytes':budget,'required':required,'reason':'required source and metadata exceed budget; narrow task or raise budget, never truncate mandatory evidence'}
    for score,p in rank(d,q):
        if p in required:continue
        if len(packet['candidates'])>=limit:break
        packet['candidates'].append({'score':score,**project(p)})
        if mandatory_bytes+len(canonical(packet).encode('utf-8'))>budget:packet['candidates'].pop();break
    return packet

def shortest(d,a,b):
    if a not in d['nodes'] or b not in d['nodes']:raise ValueError('unknown node')
    adj=adjacency(d);q=collections.deque([a]);prev={a:None}
    while q:
        p=q.popleft()
        if p==b:
            r=[]
            while p is not None:r.append(p);p=prev[p]
            return list(reversed(r))
        for n,_ in adj[p]:
            if n not in prev:prev[n]=p;q.append(n)
    return None

def communities(d):
    # Deterministic connected components over source-mention/require links, NOT inferred semantics.
    adj=collections.defaultdict(set)
    for a,b,k in d['edges']:
        if k=='contains':continue
        adj[a].add(b);adj[b].add(a)
    remaining=set(d['nodes']);out=[]
    while remaining:
        x=min(remaining);q=[x];seen={x}
        while q:
            for n in sorted(adj[q.pop()]):
                if n not in seen:seen.add(n);q.append(n)
        remaining-=seen;out.append(sorted(seen))
    return sorted(out,key=lambda a:(-len(a),a[0]))

def source(d,root,path,start=1,end=None):
    if path not in d['nodes']:raise ValueError('unknown source path')
    v=verify(d,root,[path])
    if v['status']!='verified':return {'status':'stale-index' if v['status']=='stale' else 'unverified','verification':v}
    b=resolved(Path(root).resolve(),path).read_bytes()
    # Recheck the bytes read, not merely the earlier path snapshot.
    if digest(b)!=d['nodes'][path]['sha256']:return {'status':'stale-index'}
    lines=b.decode('utf-8').splitlines(keepends=True);end=len(lines) if end is None else end
    if start<1 or end<start or end>len(lines):raise ValueError('invalid line range')
    return {'status':'verified-source','path':path,'sha256':digest(b),'start':start,'end':end,'text':''.join(lines[start-1:end])}

def catalog_query(catalog,q,limit=12):
    if catalog.get('schema')!='jmc.pia.ecosystem.v1':raise ValueError('invalid ecosystem schema')
    qt=terms(q);matches=[]
    for p in catalog['plugins']:
        for n in p['capabilities']:
            score=len(qt&terms(p['plugin']+' '+n['path']+' '+n['label']))
            if score:matches.append({'score':score,'plugin':p['plugin'],'version':p['version'],'path':n['path'],'label':n['label']})
    matches.sort(key=lambda x:(-x['score'],x['plugin'],x['path']))
    return {'status':'navigation-only','candidates':matches[:limit],'notice':'Check actual plugin availability and source revision before use. Catalog is not automatic invocation, permission, or cross-project access.'}

def main():
    ap=argparse.ArgumentParser();sub=ap.add_subparsers(dest='cmd',required=True)
    s=sub.add_parser('compile');s.add_argument('root');s.add_argument('--policy',required=True);s.add_argument('--out',required=True);s.add_argument('--previous')
    for cmd in ['query','verify','path','impact','communities','source','catalog']:
        s=sub.add_parser(cmd);s.add_argument('index')
        if cmd in ['query','verify','source']:s.add_argument('--root')
        if cmd=='source':s.add_argument('path');s.add_argument('--start',type=int,default=1);s.add_argument('--end',type=int)
        if cmd=='catalog':s.add_argument('--query',required=True);s.add_argument('--limit',type=int,default=12)
        if cmd=='query':s.add_argument('--query',default='');s.add_argument('--seed',action='append',default=[]);s.add_argument('--budget',type=int,default=48000);s.add_argument('--limit',type=int,default=8)
        if cmd=='path':s.add_argument('start');s.add_argument('end')
        if cmd=='impact':s.add_argument('seed')
    a=ap.parse_args()
    try:
        if a.cmd=='compile':
            p=json.loads(Path(a.policy).read_text());d=scan(a.root,p,read_index(a.previous) if a.previous else None);atomic(a.out,d);r={'status':'compiled','nodes':len(d['nodes']),'edges':len(d['edges']),'scan':d['scan']}
        elif a.cmd=='catalog':r=catalog_query(json.loads(Path(a.index).read_text()),a.query,a.limit)
        else:
            d=read_index(a.index)
            if a.cmd=='query':r=plan(d,a.query,a.seed,a.budget,a.root,a.limit)
            elif a.cmd=='verify':
                if not a.root:raise ValueError('--root required')
                r=verify(d,a.root)
            elif a.cmd=='source':
                if not a.root:raise ValueError('--root required')
                r=source(d,a.root,a.path,a.start,a.end)
            elif a.cmd=='path':r={'path':shortest(d,a.start,a.end)}
            elif a.cmd=='impact':
                if a.seed not in d['nodes']:raise ValueError('unknown seed')
                r={'required_dependents':closure(d,[a.seed],('requires',),True),'possible_dependents':closure(d,[a.seed],('requires','mentions'),True)}
            else:r={'communities':communities(d),'method':'connected components, not semantic clustering'}
        print(canonical(r));return 2 if r.get('status') in ('blocked-budget','stale-index','stale','missing-seed','unverified') else 0
    except (ValueError,OSError,KeyError,TypeError,json.JSONDecodeError) as e:print(canonical({'status':'error','error':str(e)}));return 1
if __name__=='__main__':sys.exit(main())
