import json, tempfile, unittest
from pathlib import Path
import knowledge as k
class GraphTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(); self.root=Path(self.tmp.name)
  self.write('plugin.json',json.dumps({'name':'demo','version':'1.0.0'})); self.a='skills/controller/SKILL.md';self.b='skills/editor/SKILL.md';self.c='skills/editor/references/contract.md';self.d='skills/editor/references/voice.md';self.e='skills/editor/references/other.md'
  self.write(self.a,'---\nname: controller\ndescription: Route tasks\n---\n# Controller\n')
  self.write(self.b,'---\nname: editor\ndescription: Manuscript voice editing\n---\n# Editor\nRead references/contract.md and references/voice.md as needed.\n')
  self.write(self.c,'# Authority\nNever change approved claims.\n')
  self.write(self.d,'# Voice\n## Dialogue\nUse appropriate register.\n')
  self.write(self.e,'# Unrelated artwork\n')
  self.policy={'pinned':[self.a],'requires':[[self.b,self.c]]};self.g=k.scan(self.root,self.policy)
 def tearDown(self): self.tmp.cleanup()
 def write(self,p,s): f=self.root/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_text(s,encoding='utf-8')
 def test_source_hash(self): self.assertEqual(k.verify(self.g,self.root)['status'],'verified')
 def test_selectivity(self):
  p=k.plan(self.g,'voice',[self.b],root=self.root);self.assertEqual(p['status'],'navigation-verified');self.assertEqual({x['path'] for x in p['mandatory']},{self.a,self.b,self.c});self.assertNotIn(self.e,{x['path'] for x in p['mandatory']})
 def test_ref_requires_owner(self): self.assertIn(self.b,{x['path'] for x in k.plan(self.g,'',[self.d])['mandatory']})
 def test_budget(self): self.assertEqual(k.plan(self.g,'voice',[self.b],1)['status'],'blocked-budget')
 def test_missing_seed(self): self.assertEqual(k.plan(self.g,'',['invalid'])['status'],'missing-seed')
 def test_no_seed(self): self.assertEqual(k.plan(self.g,'voice',[])['status'],'navigation-only')
 def test_stale(self): self.write(self.c,'# Changed');self.assertEqual(k.plan(self.g,'',[self.b],root=self.root)['status'],'stale-index')
 def test_incremental(self):
  self.write(self.d,'# Changed');g=k.scan(self.root,self.policy,self.g);self.assertEqual(g['scan']['changed'],[self.d]);self.assertIn(self.a,g['scan']['reused'])
 def test_removal(self):
  (self.root/self.e).unlink();g=k.scan(self.root,self.policy,self.g);self.assertIn(self.e,g['scan']['deleted'])
 def test_required_missing(self):
  (self.root/self.c).unlink();self.assertRaises(ValueError,k.scan,self.root,self.policy)
 def test_paths(self): self.assertEqual(k.shortest(self.g,self.b,self.c),[self.b,self.c]);self.assertIsNone(k.shortest(self.g,self.a,self.e))
 def test_reverse(self): self.assertEqual(k.closure(self.g,[self.c],('requires',),True),sorted([self.b,self.c]))
 def test_clusters(self): self.assertIn(sorted([self.b,self.c,self.d]),k.communities(self.g))
 def test_unsafe(self):
  for x in ['../a','/etc/passwd','a/../b','a\\b']:self.assertRaises(ValueError,k.safe,x)
 def test_ambiguity(self):self.assertIsNone(k.resolve_link(self.a,'references/same.md',{'skills/a/references/same.md','skills/b/references/same.md'}))
 def test_source_projection(self):
  self.g['nodes'][self.c].pop('sha256');self.assertEqual(k.verify(self.g,self.root,[self.c])['status'],'unverified')
 def test_rule_retention_on_ref(self): self.assertIn(self.c,{x['path'] for x in k.plan(self.g,'',[self.d])['mandatory']})
 def test_identity(self): self.write('plugin.json',json.dumps({'name':'demo','version':'2.0.0'}));self.assertEqual(k.verify(self.g,self.root)['status'],'stale')
 def test_inferred_mentions_not_require(self): self.assertIn([self.b,self.d,'mentions'],self.g['edges']);self.assertNotIn(self.d,k.closure(self.g,[self.b]))
 def test_unmatched(self): self.assertEqual(k.rank(self.g,'quasar'),[])
 def test_no_source_ready(self): self.assertEqual(k.plan(self.g,'',[self.b])['status'],'source-check-required')
 def test_all_pin(self): self.assertIn(self.a,{x['path'] for x in k.plan(self.g,'',[self.e])['mandatory']})
 def test_duplicate(self): self.assertRaises(ValueError,k.build,'x','1',[self.g['nodes'][self.a]]*2,{})
 def test_deterministic(self): self.assertEqual(k.canonical(k.scan(self.root,self.policy)),k.canonical(self.g))
 def test_new_file(self): self.write('new.md','# New');g=k.scan(self.root,self.policy,self.g);self.assertIn('new.md',g['scan']['changed'])
 def test_exact_source_range(self):
  r=k.source(self.g,self.root,self.d,2,2);self.assertEqual(r['text'],'## Dialogue\n');self.assertEqual(r['status'],'verified-source')
 def test_stale_source_range(self):
  self.write(self.d,'# Modified');self.assertEqual(k.source(self.g,self.root,self.d)['status'],'stale-index')
 def test_verify_new_file(self):
  self.write('new.md','# New');self.assertEqual(k.verify(self.g,self.root)['status'],'stale')
 def test_ecosystem_navigation(self):
  p=k.catalog_query({'schema':'jmc.pia.ecosystem.v1','plugins':[{'plugin':'demo','version':'1','capabilities':[{'path':self.b,'label':'voice editing'}]}]},'voice');self.assertEqual(p['status'],'navigation-only');self.assertEqual(p['candidates'][0]['path'],self.b)
 def test_router_inclusion(self):self.assertTrue(k.included('skills/pia-social-router/SKILL.md'));self.assertFalse(k.included('skills/pia-social-router/pia-core/knowledge.py'))
 def test_cyclic_dependencies(self):
  g=k.build('demo','1',list(self.g['nodes'].values()),{'pinned':[self.a],'requires':[[self.a,self.b],[self.b,self.a]]});self.assertEqual(k.closure(g,[self.a]),sorted([self.a,self.b]))
if __name__=='__main__':unittest.main()
