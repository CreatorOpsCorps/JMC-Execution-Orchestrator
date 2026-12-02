import unittest,tempfile,json
from pathlib import Path
import refresh,knowledge as k

class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.base=Path(self.t.name);self.root=self.base/'plugin';self.root.mkdir();self.out=self.base/'map.json';self.p={'pinned':['skills/controller/SKILL.md'],'requires':[]}
        self.write('plugin.json','{"name":"jmc-test","version":"1.0.0"}')
        self.write('skills/controller/SKILL.md','---\nname: controller\ndescription: Controller\n---\n# Controller\n')
        self.write('skills/planning/SKILL.md','---\nname: planning\ndescription: requirements\n---\n# Planning\n')
    def tearDown(self):self.t.cleanup()
    def write(self,p,t):
        f=self.root/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_text(t,encoding='utf-8')
    def run_refresh(self,previous=None):return refresh.refresh(self.root,self.p,self.out,previous)
    def test_incremental_add_change_remove(self):
        self.run_refresh();self.write('skills/planning/SKILL.md','---\nname: planning\ndescription: user story development\n---\n# Planning\n');self.write('skills/new/SKILL.md','# New skill\n');r=self.run_refresh(self.out)
        self.assertEqual(r['counts']['changed'],2);self.assertEqual(r['counts']['reused'],1)
        d=k.read_index(self.out);self.assertEqual(k.rank(d,'user story')[0][1],'skills/planning/SKILL.md');(self.root/'skills/new/SKILL.md').unlink();r=self.run_refresh(self.out);self.assertEqual(r['counts']['deleted'],1)
    def test_missing_pin_blocks_preserves_prior(self):
        self.run_refresh();before=self.out.read_bytes();(self.root/'skills/controller/SKILL.md').unlink();self.assertRaises(ValueError,self.run_refresh,self.out);self.assertEqual(self.out.read_bytes(),before)
    def test_wrong_plugin_blocks(self):
        self.run_refresh();self.write('plugin.json','{"name":"jmc-other","version":"1.0.0"}');self.assertRaises(ValueError,self.run_refresh,self.out)
    def test_bad_utf8_blocks(self):
        self.run_refresh();(self.root/'skills/planning/SKILL.md').write_bytes(b'\xff');self.assertRaises(ValueError,self.run_refresh,self.out)
    def test_reference_change_and_version_bump(self):
        self.run_refresh();self.write('plugin.json','{"name":"jmc-test","version":"1.1.0"}');self.write('skills/planning/references/story.md','# user story\n');self.write('skills/planning/SKILL.md','# Planning\nRead references/story.md\n');self.run_refresh(self.out);d=k.read_index(self.out);self.assertEqual(d['version'],'1.1.0');self.assertIn(['skills/planning/SKILL.md','skills/planning/references/story.md','mentions'],d['edges'])
    def test_output_inside_root_rejected(self):self.assertRaises(ValueError,refresh.refresh,self.root,self.p,self.root/'map.json')
    def test_same_version_content_change_detected(self):
        self.run_refresh();self.write('skills/planning/SKILL.md','# changed without version bump\n');self.assertEqual(self.run_refresh(self.out)['counts']['changed'],1)
if __name__=='__main__':unittest.main()
