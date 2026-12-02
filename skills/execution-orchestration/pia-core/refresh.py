#!/usr/bin/env python3
"""Refresh a local authorized plugin's complete source graph. Never edit its source.
Generated snapshot lives in a separate writable directory. Reuse unchanged records.
"""
import argparse,json,sys
from pathlib import Path
import knowledge as k

def refresh(root,policy,output,previous=None):
    root=Path(root).resolve(); output=Path(output).resolve()
    if output==root or output.is_relative_to(root):
        raise ValueError('output must be outside plugin root (avoid indexing generated output)')
    manifest=root/'plugin.json'
    if not manifest.exists():manifest=root/'.codex-plugin/plugin.json'
    m=json.loads(manifest.read_text(encoding='utf-8'))
    old=k.read_index(previous) if previous else None
    if old and old['plugin']!=m['name']:raise ValueError('previous graph belongs to another plugin')
    graph=k.scan(root,policy,old)
    if graph['scan']['skipped']:raise ValueError('incomplete source scan: '+k.canonical(graph['scan']['skipped']))
    check=k.verify(graph,root)
    if check['status']!='verified':raise ValueError('source changed during scan: '+k.canonical(check))
    # A single atomic snapshot is authoritative; other projections are regenerated on demand.
    graph['refresh_status']='verified-local-source'
    k.atomic(output,graph)
    return {'status':'refreshed','plugin':graph['plugin'],'version':graph['version'],'nodes':len(graph['nodes']),'edges':len(graph['edges']),'counts':{n:len(v) for n,v in graph['scan'].items()},'graph':str(output)}

def main():
    a=argparse.ArgumentParser();a.add_argument('root');a.add_argument('--policy',required=True);a.add_argument('--out',required=True);a.add_argument('--previous');x=a.parse_args()
    try:
        r=refresh(x.root,json.loads(Path(x.policy).read_text(encoding='utf-8')),x.out,x.previous)
        print(k.canonical(r));return 0
    except (ValueError,OSError,KeyError,TypeError) as e:
        print(k.canonical({'status':'blocked','reason':str(e)}));return 1
if __name__=='__main__':sys.exit(main())
