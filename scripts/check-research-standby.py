import hashlib
import json
from pathlib import Path
import runpy
import shutil
import tempfile
import unittest
from unittest.mock import patch

sync = runpy.run_path(str(Path(__file__).with_name('sync-research-standby.py')))
pub = sync['pub']


class StandbyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.primary = self.base / 'source'
        self.primary.mkdir()
        (self.primary / 'releases').mkdir()
        self.backup = self.base / 'replica'
        self.wire = self.base / 'wire'
        self.web = self.base / 'research-library'
        self.web.mkdir()
        (self.web / 'unique').write_text('unique target archive')
        self.ids = []
        self.serve = patch.dict(sync['apply'].__globals__, check_http=self.probe)
        self.serve.start()

    def tearDown(self):
        self.serve.stop()
        self.tmp.cleanup()

    def probe(self, base, release, files):
        self.assertEqual(self.web.resolve().name, release)
        self.assertEqual(hashlib.sha256((self.web/'catalog.json').read_bytes()).hexdigest(), files['catalog.json'])

    def publish(self):
        n = len(self.ids)
        name = '20261203T1200%02dZ-%08x' % (n, n)
        p = self.primary / 'releases' / name
        p.mkdir()
        (p/'_ui').mkdir()
        (p/'content').mkdir()
        for rel in ('index.html', '_ui/catalog.css', '_ui/catalog.js'):
            (p/rel).write_text('shared')
        (p/'content'/'page').write_text('page'+str(n))
        (p/'.sync-manifest.json').write_text(json.dumps({'files':['page']}))
        (p/'catalog.json').write_text(json.dumps({'fingerprint':str(n), 'collections':[{'id':'a'}],
                                                  'attachments':[], 'entries':[{'href':'content/page'}]}))
        prev = list(reversed(self.ids[-5:]))
        self.ids.append(name)
        pub['replace_link'](self.primary/'current', p)
        pub['write_record'](self.primary/'last-publish.json', {
            'status':'published', 'release':str(p), 'rollback':str(p.parent/prev[0]) if prev else None,
            'revision':'commit'+str(n), 'fingerprint':str(n), 'retention':{'rollbacks':prev}})
        return name

    def copy(self):
        sync['export'](self.primary,self.wire)
        return sync['apply'](self.backup,self.web,self.wire,'http://localhost')

    def test_bootstrap_incremental_history_and_transport_independence(self):
        for _ in range(6):
            self.publish()
        result = self.copy()
        self.assertEqual(result['versions'],6)
        self.assertEqual((Path(result['bootstrap_backup'])/'unique').read_text(),'unique target archive')
        old = self.ids[0]
        new = self.publish()
        self.copy()
        self.assertFalse((self.backup/'releases'/old).exists())
        self.assertFalse((self.wire/'manifests'/(old+'.json')).exists())
        removed = hashlib.sha256(b'page0').hexdigest()
        self.assertFalse((self.wire/'objects'/removed[:2]/removed).exists())
        self.assertEqual(sorted(p.name for p in (self.backup/'releases').iterdir()),self.ids[-6:])
        self.assertEqual(sync['apply'](self.backup,self.web,self.wire,'http://localhost',True)['current'],new)
        head = json.loads((self.wire/'current.json').read_bytes())
        f = self.wire/'manifests'/(head['current']+'.json')
        h = json.loads(f.read_bytes())['content/page']
        obj = self.wire/'objects'/h[:2]/h
        self.assertNotEqual((self.web/'content/page').stat().st_ino,obj.stat().st_ino)
        self.assertEqual((self.web/'index.html').stat().st_ino, (self.backup/'releases'/self.ids[-2]/'index.html').stat().st_ino)
        shutil.rmtree(self.wire)
        self.assertEqual((self.web/'content/page').read_text(),'page6')

    def test_corrupt_transfer_or_http_failure_keeps_last_accepted_site(self):
        old=self.publish()
        self.copy()
        new=self.publish()
        sync['export'](self.primary,self.wire)
        sha=hashlib.sha256(b'page1').hexdigest()
        obj=self.wire/'objects'/sha[:2]/sha
        obj.unlink()  # Model replacement by transport; never alter an immutable source inode.
        obj.write_bytes(b'bad')
        with self.assertRaisesRegex(ValueError,'invalid transport object'):
            sync['apply'](self.backup,self.web,self.wire,'http://localhost')
        self.assertEqual(self.web.resolve().name,old)
        obj.write_bytes(b'page1')
        with patch.dict(sync['apply'].__globals__, check_http=lambda *args: (_ for _ in ()).throw(OSError('HTTP down'))):
            with self.assertRaisesRegex(OSError,'HTTP down'):
                sync['apply'](self.backup,self.web,self.wire,'http://localhost')
        self.assertEqual(self.web.resolve().name,old)
        self.assertFalse((self.backup/'releases'/new).exists())
        self.assertEqual(self.copy()['current'],new)

    def test_unsuccessful_publication_and_old_export_do_not_change_the_replica(self):
        self.publish()
        self.copy()
        self.publish()
        record=self.primary/'last-publish.json'
        accepted=json.loads(record.read_bytes())
        pending = dict(accepted,retention={'pending':True,'rollbacks':self.ids[:1]})
        pub['write_record'](record,pending)
        with self.assertRaisesRegex(ValueError,'fully accepted'):
            sync['export'](self.primary,self.wire)
        self.assertEqual(self.web.resolve().name,self.ids[0])
        older=self.base/'old-wire'
        shutil.copytree(self.wire,older)
        pub['write_record'](record,accepted)
        self.copy()
        with self.assertRaisesRegex(ValueError,'older source'):
            sync['apply'](self.backup,self.web,older,'http://localhost')

    def test_original_symlink_and_live_files_survive_first_bootstrap(self):
        original=self.base/'independent-content'
        self.web.rename(original)
        self.web.symlink_to(original)
        self.publish()
        result=self.copy()
        self.assertEqual(Path(result['bootstrap_backup']).resolve(),original)
        (original/'unique').write_text('changed after adoption')
        self.assertEqual((self.backup/'before-sync/unique').read_text(),'unique target archive')

    def test_corrupt_retained_tree_and_unmanaged_site_are_not_overwritten(self):
        first=self.publish()
        self.copy()
        self.publish()
        (self.backup/'releases'/first/'content/page').write_text('tampered')
        with self.assertRaisesRegex(ValueError,'Snapshot bytes differ'):
            self.copy()
        outside=self.base/'outside'
        outside.mkdir()
        pub['replace_link'](self.web,outside)
        with self.assertRaisesRegex(ValueError,'no longer follows'):
            self.copy()

    def test_first_probe_failure_restores_the_original_directory(self):
        self.publish()
        sync['export'](self.primary,self.wire)
        def unavailable(*args):
            raise OSError('web probe failed')
        with patch.dict(sync['apply'].__globals__, check_http=unavailable):
            with self.assertRaisesRegex(OSError,'web probe failed'):
                sync['apply'](self.backup,self.web,self.wire,'http://localhost')
        self.assertFalse(self.web.is_symlink())
        self.assertEqual((self.web/'unique').read_text(),'unique target archive')
        self.assertFalse((self.backup/'last-publish.json').exists())
        self.assertEqual(self.copy()['versions'],1)

    def test_busy_primary_leaves_last_export_intact_and_then_retries(self):
        previous = self.publish()
        self.copy()
        new = self.publish()
        with sync['lock'](self.primary/'publish.lock'):
            with self.assertRaises(BlockingIOError):
                sync['export'](self.primary,self.wire)
        self.assertEqual(json.loads((self.wire/'current.json').read_bytes())['current'],previous)
        self.assertEqual(self.copy()['current'],new)

    def test_interrupted_cleanup_retries_without_another_version(self):
        for _ in range(6):
            self.publish()
        self.copy()
        new = self.publish()
        with patch.dict(sync['apply'].__globals__,cleanup=lambda *a: (_ for _ in ()).throw(OSError('busy'))):
            with self.assertRaisesRegex(OSError,'busy'):
                self.copy()
        self.assertEqual(self.web.resolve().name,new)
        self.assertEqual(self.copy()['status'],'current')
        self.assertFalse((self.backup/'releases'/self.ids[0]).exists())

    def test_preseed_copies_only_verified_old_site_bytes_without_switching_or_aliasing(self):
        oldest = self.publish()
        self.publish()
        sync['export'](self.primary,self.wire)
        old_site = self.primary/'releases'/oldest
        lane = self.base/'inbox'/'knowledge'
        lane.mkdir(parents=True)
        (lane.parent/'.ai-stock-pull-inbox').write_text('ai-stock standby v1\n')
        metadata = self.base/'metadata'
        metadata.mkdir()
        shutil.copy2(self.wire/'current.json',metadata/'current.json')
        shutil.copytree(self.wire/'manifests',metadata/'manifests')
        result = sync['preseed'](metadata,lane,old_site)
        self.assertGreater(result['copied_bytes'],0)
        self.assertGreater(result['remaining_objects'],0)  # New release files must be fetched.
        self.assertFalse((lane/'current.json').exists())
        h=hashlib.sha256(b'page0').hexdigest()
        cached=lane/'objects'/h[:2]/h
        self.assertNotEqual(cached.stat().st_ino,(old_site/'content/page').stat().st_ino)
        old_site.joinpath('content/page').write_text('old edited')
        self.assertEqual(cached.read_bytes(),b'page0')
        self.assertEqual(sync['preseed'](metadata,lane,old_site)['copied_objects'],0)
        self.assertTrue((self.web/'unique').is_file())


if __name__ == '__main__':
    unittest.main()
