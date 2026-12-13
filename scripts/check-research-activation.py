import datetime
import fcntl
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import uuid

spec = importlib.util.spec_from_file_location('activation', Path(__file__).with_name('activate-research-library.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ActivationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='research-publish-test-')
        self.base = Path(self.temp.name)
        self.web = self.base / 'web'
        self.root = self.base / 'publisher'
        (self.web / 'content').mkdir(parents=True)
        self.catalog = {'fingerprint': 'old', 'collections': [{'id': 'test'}],
                        'entries': [{'href': 'content/report.html'}], 'attachments': []}
        (self.web / 'catalog.json').write_text(json.dumps(self.catalog))
        (self.web / 'content/report.html').write_text('old')
        (self.web / 'index.html').write_text('<title>Research</title>')
        (self.web / '_ui').mkdir()
        (self.web / '_ui/catalog.js').write_text('')
        (self.web / '_ui/catalog.css').write_text('')

    def tearDown(self):
        self.temp.cleanup()

    def bundle(self, baseline=None, *, version='new'):
        catalog = {**self.catalog, 'fingerprint': version}
        manifest = {'files': ['report.html'], 'sourceHashes': {'report.html': hashlib.sha256(version.encode()).hexdigest()}}
        files = {'catalog.json': json.dumps(catalog).encode(), 'content/report.html': version.encode(),
                 '.sync-manifest.json': json.dumps(manifest).encode()}
        request = {'base': baseline or module.status(self.web)['base'], 'revision': 'test',
                   'files': {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}
        files['_publish-request.json'] = json.dumps(request).encode()
        bundle = self.base / 'delta.tar.gz'
        with tarfile.open(bundle, 'w:gz') as archive:
            for name, data in files.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
        return bundle

    def publish(self, version):
        return module.activate(self.bundle(version=version), self.root, self.web, lambda _: None)

    def releases(self):
        return {p for p in (self.root / 'releases').iterdir() if p.is_dir() and not p.is_symlink()
                and p.name[:1].isdigit()}

    def test_older_douyin_snapshot_cannot_hide_works_across_publishers(self):
        for name in module.DY_ACCOUNTS:
            with self.subTest(account=name), tempfile.TemporaryDirectory() as tmp:
                base = Path(tmp)
                live = base / 'live'
                path = 'content/douyin/accounts/' + name + '/account_data.json'
                slug = 'douyin/accounts/' + name + '/videos/new_123.html'
                for rel in [path, 'content/' + slug, module.DY_BOARD, 'content/douyin/index.html', 'content/other/x']:
                    (live / rel).parent.mkdir(parents=True, exist_ok=True)
                    (live / rel).write_text('old')
                data = {'account': {'slug': name, 'name': 'author'}, 'items': [
                    {'aweme_id': '123', 'published_at': '2026-12-12 14:21'},
                    {'aweme_id': '122', 'published_at': '2026-12-04 11:50'}],
                    'sync': {'scanned_at': '2026-12-12 15:51'}}
                board = {'generated_at': '2026-12-12', 'judgments': [{'id': '123:demo', 'kind': 'direction'}]}
                catalog = {'entries': [{'id': slug, 'href': 'content/' + slug}], 'attachments': [],
                           'collections': [{'id': 'douyin'}], 'fingerprint': 'fresh'}
                manifest = {'files': [slug], 'sourceHashes': {slug: 'valid'}}
                for rel, obj in [(path, data), (module.DY_BOARD, board), ('catalog.json', catalog),
                                 ('.sync-manifest.json', manifest)]:
                    (live / rel).write_text(json.dumps(obj))
                original = module.file_hashes(live)

                def replay(changes):
                    stage = base / uuid.uuid4().hex
                    shutil.copytree(live, stage, copy_function=module.os.link)
                    for rel, obj in changes.items():
                        (stage / rel).unlink(missing_ok=True)
                        (stage / rel).write_text(json.dumps(obj))
                    reasons = module.preserve_douyin(live, stage, [tarfile.TarInfo(x) for x in changes])
                    self.assertEqual(module.file_hashes(live), original)
                    return stage, reasons

                older = dict(data, items=data['items'][1:])
                stage, reasons = replay({path: older, module.DY_BOARD: dict(board, judgments=[]),
                    'content/douyin/index.html': 'stale', 'content/other/x': 'new',
                    '.sync-manifest.json': {'files': ['other/x'], 'sourceHashes': {'other/x': 'new'}},
                    'catalog.json': dict(catalog, entries=[{'id': 'other/x', 'href': 'content/other/x'}])})
                self.assertIn(name + ':missing-works', reasons)
                self.assertIn('magician-review:stale', reasons)
                self.assertEqual(json.loads((stage / path).read_bytes()), data)
                self.assertEqual(json.loads((stage / module.DY_BOARD).read_bytes()), board)
                self.assertEqual((stage / 'content/douyin/index.html').read_text(), 'old')
                self.assertEqual(json.loads((stage / 'content/other/x').read_bytes()), 'new')
                self.assertEqual(len(json.loads((stage / 'catalog.json').read_bytes())['entries']), 2)
                self.assertEqual(json.loads((stage / '.sync-manifest.json').read_bytes())['sourceHashes'],
                                 {slug: 'valid', 'other/x': 'new'})
                self.assertTrue(replay({'catalog.json': dict(catalog, entries=[])})[1])
                self.assertTrue(replay({path: dict(data, sync={'scanned_at': '2026-11-19'})})[1])
                self.assertTrue(replay({module.DY_BOARD: dict(board, generated_at='2026-12-04')})[1])
                newer = dict(data, items=data['items'] + [{'aweme_id': '124', 'published_at': '2026-12-13 12:00'}])
                stage, reasons = replay({path: newer})
                self.assertEqual(reasons, [])
                self.assertEqual(json.loads((stage / path).read_bytes()), newer)
                self.assertEqual(replay({'content/other/x': 'new'})[1], [])

    def test_success_keeps_previous_bytes_and_web_pointer(self):
        result = module.activate(self.bundle(), self.root, self.web, lambda _: None)
        self.assertEqual((self.web / 'content/report.html').read_text(), 'new')
        self.assertEqual((Path(result['rollback']) / 'content/report.html').read_text(), 'old')
        self.assertTrue(self.web.is_symlink())
        self.assertEqual(result['collections'], 1)

    def add_legacy_holdings(self):
        private = self.web / module.HOLDINGS_PATH
        private.mkdir()
        (private / 'latest.json').write_text('private')
        (private / 'latest.html').write_text('history')
        self.catalog['collections'].append({'id': module.HOLDINGS})
        self.catalog['entries'].append({'id': module.HOLDINGS + '/latest.html',
                                        'href': module.HOLDINGS_PATH + '/latest.html'})
        self.catalog['attachments'].append({'collection': module.HOLDINGS, 'href': module.HOLDINGS_PATH + '/latest.json'})
        self.catalog['entries'].append({'id': 'index.html', 'href': 'content/index.html',
                                        'searchText': '当前持仓利多利空晨报 其他专题'})
        (self.web / 'content/index.html').write_text(
            '<a href="automation-2-holdings/latest.html">old</a>'
            '<table><tr><td><a href="automation-2-holdings/latest.html">old</a></td></tr></table>'
            '<a href="report.html">keep</a>')
        (self.web / 'catalog.json').write_text(json.dumps(self.catalog))
        (self.web / '.sync-manifest.json').write_text(json.dumps({
            'files': ['report.html', module.HOLDINGS + '/latest.html'],
            'sourceHashes': {module.HOLDINGS + '/latest.html': 'old'}}))
        module.write_catalog_overview(self.web, self.catalog)

    def test_retirement_is_dry_runnable_private_and_idempotent(self):
        previous = Path(self.publish('initial')['release'])
        self.add_legacy_holdings()
        old = module.file_hashes(previous)
        preview = module.retire_holdings(self.root, self.web)
        self.assertEqual(preview['removed'], {'entries': 1, 'attachments': 1, 'collections': 1})
        self.assertEqual(module.file_hashes(previous), old)
        self.assertFalse((self.root / 'private-holdings').exists())
        probes = []
        result = module.retire_holdings(self.root, self.web, revision='abcdef0', probe=probes.append)
        self.assertEqual(probes, [module.digest((self.web / 'catalog.json').read_bytes())])
        self.assertEqual(module.file_hashes(previous), old)
        self.assertFalse((self.web / module.HOLDINGS_PATH).exists())
        for name in ('catalog.json', 'catalog-overview.json', '.sync-manifest.json', 'content/index.html'):
            self.assertNotIn(module.HOLDINGS, (self.web / name).read_text())
        self.assertIn('keep', (self.web / 'content/index.html').read_text())
        self.assertEqual(json.loads((self.web / 'catalog.json').read_bytes())['entries'][1]['searchText'], '其他专题')
        archive = Path(result['retirement']['archive'])
        self.assertEqual((archive / 'latest.html').read_text(), 'history')
        self.assertEqual(archive.parent, self.root / 'private-holdings')
        self.assertEqual(archive.parent.stat().st_mode & 0o077, 0)
        self.assertEqual(module.retire_holdings(self.root, self.web, revision='abcdef0')['status'], 'unchanged')

    def test_old_publisher_cannot_restore_holdings_or_drop_other_collections(self):
        self.add_legacy_holdings()
        result = self.publish('legacy')
        self.assertEqual(result['collections'], 1)
        self.assertEqual((self.web / 'content/report.html').read_text(), 'legacy')
        self.assertFalse((self.web / module.HOLDINGS_PATH).exists())
        self.assertEqual(module.status(self.web)['collections'], ['test'])
        self.catalog['collections'] = [{'id': module.HOLDINGS}]
        with self.assertRaisesRegex(ValueError, 'Collection loss'):
            self.publish('invalid')
        self.assertEqual((self.web / 'content/report.html').read_text(), 'legacy')

    def test_overview_is_derived_from_the_same_release_and_preserved_on_rollback(self):
        first = Path(self.publish('one')['release'])
        first_bytes = (first / 'catalog-overview.json').read_bytes()
        second = Path(self.publish('two')['release'])
        for release, fingerprint in ((first, 'one'), (second, 'two')):
            summary = json.loads((release / 'catalog-overview.json').read_bytes())
            full = json.loads((release / 'catalog.json').read_bytes())
            self.assertEqual(summary['fingerprint'], fingerprint)
            self.assertEqual(summary['collections'], full['collections'])
            self.assertEqual(summary['reportCount'], len(full['entries']))
            self.assertEqual(summary['attachmentCount'], len(full['attachments']))
            self.assertNotIn('entries', summary)
            self.assertNotIn('attachments', summary)
        self.assertEqual((first / 'catalog-overview.json').read_bytes(), first_bytes)

    def test_failed_probe_restores_original_web(self):
        def fail(_):
            raise RuntimeError('HTTP failure')
        with self.assertRaisesRegex(RuntimeError, 'HTTP failure'):
            module.activate(self.bundle(), self.root, self.web, fail)
        self.assertEqual((self.web / 'content/report.html').read_text(), 'old')

    def test_concurrent_release_is_rejected_before_swap(self):
        with self.assertRaisesRegex(AssertionError, 'Live content changed'):
            module.activate(self.bundle('stale-baseline'), self.root, self.web, lambda _: None)
        self.assertEqual((self.web / 'content/report.html').read_text(), 'old')

    def test_paths_cannot_escape_release(self):
        for value in ['../outside', '/etc/passwd', 'foo/../../outside', 'foo\\bar', './a']:
            with self.assertRaises(ValueError):
                module.safe_relative(value)

    def test_direct_previous_and_newest_distinct_catalogs_survive(self):
        snapshots = [Path(self.publish(v)['release']) for v in ['a', 'b', 'c', 'd', 'e', 'e', 'f', 'f']]
        self.assertEqual(self.releases(), {snapshots[i] for i in (1, 2, 3, 5, 6, 7)})
        self.assertEqual(self.web.resolve(), snapshots[-1])
        record = json.loads((self.root / 'last-publish.json').read_text())
        self.assertEqual(Path(record['rollback']), snapshots[-2])
        bootstrap, = self.base.glob('research-library.rollback-*')
        self.assertEqual((bootstrap / 'content/report.html').read_text(), 'old')

    def test_same_second_and_repeated_catalogs_keep_five_actual_predecessors(self):
        class FixedClock(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 12, 3, 3, 2, 1, tzinfo=tz)

        snapshots = []
        with patch.object(module.datetime, 'datetime', FixedClock):
            for index in range(8):
                # Random suffixes are deliberately reverse-sorted relative to publication order.
                release_uuid = uuid.UUID(int=(0xffffffff - index) << 96)
                with patch.object(module.uuid, 'uuid4', return_value=release_uuid):
                    snapshots.append(Path(self.publish('same')['release']))
        self.assertEqual(self.releases(), set(snapshots[-6:]))

    def test_missing_catalog_target_does_not_displace_a_valid_rollback(self):
        snapshots = [Path(self.publish(v)['release']) for v in 'abcdef']
        (snapshots[4] / 'content/report.html').unlink()
        current = Path(self.publish('g')['release'])
        self.assertEqual(self.releases(), {current, snapshots[5], *snapshots[:4]})
        for path in self.releases():
            self.assertTrue((path / 'content/report.html').is_file())

    def test_first_publish_after_upgrade_keeps_existing_rollback_history(self):
        releases = self.root / 'releases'
        releases.mkdir(parents=True)
        legacy = []
        for i in range(6):
            snapshot = releases / f'20260101T00000{i}Z-0000000{i}'
            shutil.copytree(self.web, snapshot)
            (snapshot / 'catalog.json').write_text(json.dumps({**self.catalog, 'fingerprint': str(i)}))
            legacy.append(snapshot)
        self.web.rename(self.base / 'bootstrap')
        (self.root / 'current').symlink_to(legacy[-1], target_is_directory=True)
        self.web.symlink_to(self.root / 'current', target_is_directory=True)
        record = {'status': 'published', 'release': str(legacy[-1]), 'rollback': str(legacy[-2])}
        (self.root / 'last-publish.json').write_text(json.dumps(record))
        current = Path(self.publish('upgraded')['release'])
        self.assertEqual(self.releases(), {current, *legacy[1:]})

    def test_publish_after_manual_rollback_keeps_actual_previous_and_last_published(self):
        old = [Path(self.publish(v)['release']) for v in 'abcdef']
        module.replace_link(self.root / 'current', old[0])
        result = self.publish('g')
        self.assertEqual(Path(result['rollback']), old[0])
        self.assertEqual(self.web.resolve(), Path(result['release']))
        self.assertEqual(self.releases(), {self.web.resolve(), old[0], *old[2:]})

    def test_empty_or_malformed_history_refills_from_verified_snapshots(self):
        for version in 'abcde':
            self.publish(version)
        record = self.root / 'last-publish.json'
        for history, version in (([], 'f'), ('not a list', 'g')):
            with self.subTest(history=history):
                old = self.releases()
                previous = self.web.resolve()
                metadata = json.loads(record.read_text())
                metadata['retention']['rollbacks'] = history
                record.write_text(json.dumps(metadata))
                result = self.publish(version)
                self.assertEqual(result['status'], 'published')
                self.assertNotIn('warning', result['retention'])
                kept = self.releases() - {Path(result['release'])}
                self.assertIn(previous, kept)
                self.assertEqual(len(kept), 5)
                self.assertLessEqual(kept, old)
                self.assertEqual(set(result['retention']['rollbacks']), {p.name for p in kept})

    def test_failed_publication_and_active_lock_leave_history_intact(self):
        old = [Path(self.publish(v)['release']) for v in 'abcdef']
        with (self.root / 'publish.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                self.publish('locked')
        self.assertEqual(self.releases(), set(old))

        def fail(_):
            raise RuntimeError('HTTP failure')

        with self.assertRaisesRegex(RuntimeError, 'HTTP failure'):
            module.activate(self.bundle(version='failed'), self.root, self.web, fail)
        self.assertEqual(self.web.resolve(), old[-1])
        self.assertTrue(all(p.is_dir() for p in old))
        current = Path(self.publish('g')['release'])
        self.assertEqual(self.releases(), {current, *old[1:]})

    def test_cleanup_error_keeps_success_and_next_publish_retries(self):
        old = [Path(self.publish(v)['release']) for v in 'abcdef']
        with patch.object(module.shutil, 'rmtree', side_effect=OSError('disk temporarily busy')):
            result = self.publish('g')
        self.assertEqual(result['status'], 'published')
        self.assertTrue(result['retention']['warning'])
        current = Path(result['release'])
        self.assertEqual(self.web.resolve(), current)
        final = Path(self.publish('h')['release'])
        self.assertEqual(self.releases(), {final, current, *old[2:]})
        self.assertNotIn('a', [p.read_text() for p in self.root.rglob('content/report.html')])

    def test_external_symlink_is_never_followed_for_removal(self):
        for version in 'abcdef':
            self.publish(version)
        outside = self.base / 'outside'
        outside.mkdir()
        marker = outside / 'only-copy'
        marker.write_text('preserve')
        (self.root / 'releases/20200101T000000Z-00000000').symlink_to(outside, target_is_directory=True)
        result = self.publish('g')
        self.assertEqual(result['status'], 'published')
        self.assertEqual(marker.read_text(), 'preserve')


if __name__ == '__main__':
    unittest.main()
