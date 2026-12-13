"""Publish research static files independently of the frontend checkout/build.

Each release preserves its predecessor using hardlinks. Changed files are unlinked
before replacement. After a verified activation, keep five usable rollback points.
"""
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.parse
import urllib.request
import uuid

ROOT = Path('/data/research-library-publisher')
WEB = Path('/var/www/html/financial-data-platform-main/research-library')
RELEASE_ID = re.compile(r'[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}')
ROLLBACK_LIMIT = 5
HOLDINGS = 'automation-2-holdings'
HOLDINGS_PATH = 'content/' + HOLDINGS


def digest(data):
    return hashlib.sha256(data).hexdigest()


def safe_relative(name):
    p = PurePosixPath(name)
    if not name or '\\' in name or p.is_absolute() or '..' in p.parts or str(p) != name:
        raise ValueError('Invalid package path: ' + name)
    return p


def file_hashes(directory):
    result = {}
    for p in sorted(directory.rglob('*')):
        if p.is_symlink():
            raise ValueError('Unexpected symlink inside content: ' + str(p))
        if p.is_file():
            result[p.relative_to(directory).as_posix()] = digest(p.read_bytes())
    return result


def fingerprint(files):
    return digest(json.dumps(files, sort_keys=True, separators=(',', ':')).encode())


def status(web=WEB):
    files = file_hashes(web.resolve(strict=True))
    catalog = json.loads((web / 'catalog.json').read_bytes())
    return {'base': fingerprint(files), 'files': files,
            'collections': [g['id'] for g in catalog['collections']],
            'fingerprint': catalog['fingerprint']}


def replace_link(link, target):
    temporary = link.with_name(link.name + '.next-' + uuid.uuid4().hex)
    temporary.symlink_to(target, target_is_directory=True)
    os.replace(temporary, link)


def validate_catalog(directory, previous, files=None):
    catalog = json.loads((directory / 'catalog.json').read_bytes())
    if not set(previous).issubset({g['id'] for g in catalog['collections']}):
        raise ValueError('Collection loss')
    for entry in catalog['entries'] + catalog['attachments']:
        relative = urllib.parse.unquote(entry['href'])
        safe_relative(relative)
        if not relative.startswith('content/'):
            raise ValueError('Unexpected catalog URL')
        exists = relative in files if files is not None else (directory / relative).is_file()
        if not exists:
            raise ValueError('Missing catalog file: ' + relative)
    return catalog


def probe_catalog(expected):
    url = 'http://127.0.0.1:3667/research-library/catalog.json?verify=' + uuid.uuid4().hex
    with urllib.request.urlopen(url, timeout=15) as response:
        assert digest(response.read()) == expected, 'Served catalog does not match release'
    for url in ['http://127.0.0.1:3667/', 'http://127.0.0.1:3667/api/health']:
        with urllib.request.urlopen(url, timeout=15) as response:
            assert response.status == 200, 'Frontend/API probe failed'


def snapshot_files(directory):
    files = set()
    pending = [directory]
    while pending:
        with os.scandir(pending.pop()) as entries:
            for entry in entries:
                if entry.is_dir(follow_symlinks=False):
                    pending.append(entry.path)
                elif entry.is_file(follow_symlinks=False):
                    files.add(os.path.relpath(entry.path, directory))
                else:
                    raise ValueError('Unexpected link or special file: ' + entry.path)
    return files


def rollback_catalog(directory, required):
    files = snapshot_files(directory)
    if not required.issubset(files):
        raise ValueError('Missing knowledge library entry point: ' + directory.name)
    validate_catalog(directory, [], files)
    if '.sync-manifest.json' in files:
        manifest = json.loads((directory / '.sync-manifest.json').read_bytes())
        for name in manifest['files']:
            if 'content/' + str(safe_relative(name)) not in files:
                raise ValueError('Missing manifest file: ' + name)
    return digest((directory / 'catalog.json').read_bytes())


def managed_directories(parent):
    return {p.name: p for p in parent.iterdir()
            if RELEASE_ID.fullmatch(p.name) and not p.is_symlink() and p.is_dir()}


def check_storage(root):
    releases = root / 'releases'
    retired = root / '.retired-releases'
    for path in (releases, retired):
        if path.resolve() != path or path.parent != root:
            raise ValueError('Unexpected publisher storage path: ' + str(path))
        path.mkdir(exist_ok=True)
    # rmtree does not follow symlinks, but would cross a nested bind mount.
    for line in Path('/proc/self/mountinfo').read_text().splitlines():
        mount = Path(re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1], 8)), line.split()[4]))
        if any(p == mount or p in mount.parents for p in (releases, retired)):
            raise ValueError('Mounted path in publisher storage: ' + str(mount))
    return releases, retired


def prune_releases(root, web, release, previous, history):
    releases, retired = check_storage(root)
    if web.resolve(strict=True) != release or (root / 'current').resolve(strict=True) != release:
        raise ValueError('Live knowledge library pointer changed')
    managed = managed_directories(releases)
    if managed.get(release.name) != release:
        raise ValueError('Current release is outside managed storage')
    required = {name for name in ('index.html', '_ui/catalog.js', '_ui/catalog.css') if (release / name).is_file()}
    seen = {rollback_catalog(release, required)}
    direct = [previous.name] if previous.parent == releases else []
    if direct and previous.name not in managed:
        raise ValueError('Recorded previous release is unavailable')
    # The stored order breaks same-second ties. Legacy/unrecorded snapshots
    # get a full validation before they can take an available rollback slot.
    order = list(dict.fromkeys([*direct, *(history or []), *sorted(managed, reverse=True)]))
    keep, duplicates, invalid = [], [], []
    for name in order:
        if name == release.name or name not in managed:
            continue
        try:
            key = rollback_catalog(managed[name], required)
        except (AssertionError, FileNotFoundError, KeyError, TypeError, ValueError) as error:
            if name in direct:
                raise ValueError('Direct rollback failed validation: ' + name) from error
            invalid.append(name)
            continue
        if name in direct or key not in seen:
            keep.append(name)
            seen.add(key)
        else:
            duplicates.append(name)
        if len(keep) == ROLLBACK_LIMIT:
            break
    keep.extend(duplicates[:ROLLBACK_LIMIT - len(keep)])
    if invalid and len(keep) < ROLLBACK_LIMIT:
        raise ValueError('Too few verified replacements for damaged history: ' + ', '.join(invalid))
    survivors = set(keep) | {release.name}
    obsolete = [p for name, p in managed.items() if name not in survivors]
    for link in releases.iterdir():
        if link.is_symlink():
            target = link.resolve()
            if any(p == target or p in target.parents for p in obsolete):
                raise ValueError('A release alias references a retiree: ' + link.name)
    for path in obsolete:
        path.rename(retired / path.name)
    removed = 0
    for name, path in managed_directories(retired).items():
        if name in survivors:
            raise ValueError('Retired release name conflicts with a retained release: ' + name)
        shutil.rmtree(path)
        removed += 1
    # Keep actual publication order, including releases with the same UTC second.
    return {'rollbacks': [name for name in order if name in keep], 'removed': removed}


def write_record(path, result):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(result, indent=2) + '\n')
    os.replace(tmp, path)


def previous_order(record, previous, releases):
    try:
        prior = json.loads(record.read_bytes())
        history = prior['retention']['rollbacks']
        last = Path(prior['release'])
    except (FileNotFoundError, KeyError, TypeError, ValueError):
        return None  # First install, legacy record, or incomplete history.
    if not isinstance(history, list) or not all(isinstance(n, str) and RELEASE_ID.fullmatch(n) for n in history):
        return None
    # The actual live version can differ from the recorded one after a manual rollback.
    recent = [p.name for p in (previous, last) if p.parent == releases and RELEASE_ID.fullmatch(p.name)]
    return list(dict.fromkeys(recent + history))


def write_catalog_overview(directory, catalog):
    overview = {key: catalog[key] for key in ('version', 'fingerprint', 'syncedAt', 'categories', 'collections')
                if key in catalog}
    overview.update(reportCount=len(catalog['entries']), attachmentCount=len(catalog['attachments']))
    data = json.dumps(overview, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    path = directory / 'catalog-overview.json'
    if not path.exists() or path.read_bytes() != data:
        path.unlink(missing_ok=True)  # Previous snapshots may share this inode.
        path.write_bytes(data)
        path.chmod(0o644)


def holdings_path(name):
    parts = urllib.parse.unquote(name or '').replace('\\', '/').strip('/').lower().split('/')
    return parts[0] == HOLDINGS or parts[:2] == ['content', HOLDINGS]


def private_entry(item):
    return any(holdings_path(item.get(k)) for k in ('id', 'collection', 'href'))


def public_portal(data):
    # The source portal and historical copies contain both a card and a table row.
    # Work on matched bytes only; don't reserialize unrelated sections of reports.
    def keep(match):
        block = match.group()
        return b'' if re.search(rb'''href\s*=\s*["'][^"']*\bautomation-2-holdings/''', block, re.I) else block
    for tag in (b'tr', b'a'):
        data = re.sub(b'<' + tag + rb'\b[^>]*>.*?</' + tag + rb'\s*>', keep, data, flags=re.S | re.I)
    return data


def retirement_plan(directory):
    """Return replacements without writing into a source snapshot or its hardlinks."""
    catalog = json.loads((directory / 'catalog.json').read_bytes())
    changes = {}
    counts = {}
    for key in ('collections', 'entries', 'attachments'):
        before = catalog[key]
        catalog[key] = [entry for entry in before if not private_entry(entry)]
        counts[key] = len(before) - len(catalog[key])
    edited = any(counts.values())
    private = directory / HOLDINGS_PATH
    archived = file_hashes(private) if private.is_dir() else {}
    removed_bytes = sum((private / name).stat().st_size for name in archived)
    manifest_path = directory / '.sync-manifest.json'
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_bytes())
        files = [f for f in manifest['files'] if not holdings_path(f)]
        hashes = {k: v for k, v in manifest.get('sourceHashes', {}).items() if not holdings_path(k)}
        if files != manifest['files'] or hashes != manifest.get('sourceHashes', {}):
            manifest.update(files=files, sourceHashes=hashes)
            changes['.sync-manifest.json'] = json.dumps(manifest, ensure_ascii=False, indent=2).encode() + b'\n'
    portals = {'content/index.html'}
    for entry in catalog['entries']:
        href = urllib.parse.unquote(entry['href'])
        if re.search(r'/portal[-_]before\.html?$', href, re.I) or '当前持仓利多利空晨报' in entry.get('searchText', ''):
            portals.add(href)
            for key in ('searchText', 'description'):
                if key in entry:
                    cleaned = re.sub(r'当前持仓利多利空晨报\s*(?:根据持仓扫描早间利多、利空、风险级别和重点关注个股。)?\s*', '', entry[key])
                    edited |= cleaned != entry[key]
                    entry[key] = cleaned
    # Historical mirrors might still be present but absent from the current catalog.
    portals.update(p.relative_to(directory).as_posix() for p in (directory / 'content').rglob('portal?before.html'))
    delta = -removed_bytes if any(counts.values()) else 0
    for name in portals:
        target = directory / safe_relative(name)
        if not name.startswith('content/') or not target.is_file():
            continue
        original = target.read_bytes()
        cleaned = public_portal(original)
        if original != cleaned:
            changes[name] = cleaned
            delta += len(cleaned) - len(original)
    if edited or changes:
        if 'totalBytes' in catalog:
            catalog['totalBytes'] = max(0, catalog['totalBytes'] + delta)
        catalog['fingerprint'] = digest(('retire-holdings:' + catalog['fingerprint']).encode())
        catalog['syncedAt'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        changes['catalog.json'] = json.dumps(catalog, ensure_ascii=False, separators=(',', ':')).encode() + b'\n'
    summary_path = directory / 'catalog-overview.json'
    stale = summary_path.exists() and any(private_entry(x) for x in json.loads(summary_path.read_bytes())['collections'])
    info = {'removed': counts, 'privateFiles': len(archived), 'privateBytes': removed_bytes,
            'changed': sorted(changes), 'updateOverview': bool(stale or changes)}
    return changes, info


def preserve_holdings(root, previous, baseline):
    """Keep the last live copy outside both the served tree and rolling retention."""
    source = previous / HOLDINGS_PATH
    if not source.is_dir():
        return None
    if source.resolve() != source or root.resolve() != root:
        raise ValueError('Unexpected private archive source or root')
    store = root / 'private-holdings'
    if store.resolve() != store or store.is_relative_to(previous):
        raise ValueError('Invalid private holdings archive location')
    store.mkdir(mode=0o700, exist_ok=True)
    store.chmod(0o700)
    expected = {name[len(HOLDINGS_PATH) + 1:]: value for name, value in baseline['files'].items()
                if name.startswith(HOLDINGS_PATH + '/')}
    destination = store / fingerprint(expected)
    if destination.is_symlink():
        raise ValueError('Invalid private holdings archive')
    if not destination.exists():
        with tempfile.TemporaryDirectory(dir=store) as temp:
            copy = Path(temp) / HOLDINGS
            shutil.copytree(source, copy)
            if file_hashes(copy) != expected:
                raise ValueError('Holdings archive verification failed')
            copy.rename(destination)
    elif file_hashes(destination) != expected:
        raise ValueError('Existing holdings archive does not match')
    return str(destination)


DY_ACCOUNTS = ('ma-zong', 'quan-neng-ye-ren')
DY_BOARD = 'content/douyin/magician-review/report.json'


def dy_paths(value):
    """Catalog IDs, hrefs and source manifests use two different path roots."""
    path = urllib.parse.unquote(value or '').removeprefix('content/')
    return path == 'douyin' or path.startswith('douyin/')


def dy_row(row):
    return any(dy_paths(row.get(key)) for key in ('collection', 'id', 'href'))


def dy_regressions(previous, staging):
    """The transport base verifies concurrent writes, not the age of the source."""
    failures = []
    for slug in DY_ACCOUNTS:
        name = 'content/douyin/accounts/' + slug + '/account_data.json'
        if not (previous / name).is_file() or (previous / name).samefile(staging / name):
            continue
        before, after = (json.loads((root / name).read_bytes()) for root in (previous, staging))
        def ids(dataset):
            return {str(item['aweme_id']) for item in dataset['items']}
        def latest(dataset):
            return max((item['published_at'][:16] for item in dataset['items']), default='')
        def scanned(dataset):
            return (dataset.get('sync', {}).get('scanned_at') or '')[:16].replace('T', ' ')
        # Explicit tombstones remain records. A stale export cannot silently remove IDs.
        if before['account']['slug'] != after['account']['slug'] or before['account']['name'] != after['account']['name']:
            failures.append(slug + ':identity')
        elif ids(before) - ids(after):
            failures.append(slug + ':missing-works')
        elif latest(after) < latest(before) or scanned(after) < scanned(before):
            failures.append(slug + ':stale')
    if (previous / DY_BOARD).is_file() and not (previous / DY_BOARD).samefile(staging / DY_BOARD):
        before, after = (json.loads((root / DY_BOARD).read_bytes()) for root in (previous, staging))
        def dated(report):
            return {item['id'] for item in report['judgments'] if item.get('kind') == 'direction'}
        if (after.get('generated_at', '') < before.get('generated_at', '') or dated(before) - dated(after)):
            failures.append('magician-review:stale')
    return failures


def preserve_douyin(previous, staging, members):
    """Keep one coherent Douyin snapshot while still publishing unrelated reports.

    The HTML portal, transcripts, account pages, board ledger and manifests are
    generated together. Never combine stale account lists with newer transcripts.
    All edits are in staging, breaking links before writing to protect rollback.
    """
    if not (previous / 'content/douyin').is_dir():
        return []
    failures = dy_regressions(previous, staging)
    metadata = ('.sync-manifest.json', 'catalog.json')
    old_manifest, manifest = (json.loads((root / metadata[0]).read_bytes()) for root in (previous, staging))
    old_catalog, catalog = (json.loads((root / metadata[1]).read_bytes()) for root in (previous, staging))
    # Some publishers ship only a catalog, without the corresponding account data.
    def references(obj):
        return {row['href'] for group in ('entries', 'attachments') for row in obj[group] if dy_row(row)}
    if references(old_catalog) - references(catalog):
        failures.append('douyin:missing-links')
    for key in ('files', 'sourceHashes'):
        if any(dy_paths(k) for k in set(old_manifest[key]) - set(manifest[key])):
            failures.append('douyin:missing-' + key)
    if not failures:
        return []
    delta = 0
    for member in members:
        name = member.name
        if not name.startswith('content/douyin/'):
            continue
        prior = previous / name
        target = staging / name
        delta -= target.stat().st_size
        target.unlink()
        if prior.is_file():
            delta += prior.stat().st_size
            os.link(prior, target)
    for key in ('collections', 'entries', 'attachments'):
        catalog[key] = [row for row in catalog[key] if not dy_row(row)] + [
            row for row in old_catalog[key] if dy_row(row)]
    manifest['files'] = sorted([k for k in manifest['files'] if not dy_paths(k)] +
                               [k for k in old_manifest['files'] if dy_paths(k)])
    manifest['sourceHashes'] = {k: v for k, v in manifest['sourceHashes'].items() if not dy_paths(k)}
    manifest['sourceHashes'].update({k: v for k, v in old_manifest['sourceHashes'].items() if dy_paths(k)})
    if 'totalBytes' in catalog:
        catalog['totalBytes'] = max(0, catalog['totalBytes'] + delta)
    catalog['fingerprint'] = fingerprint({'mergedSources': manifest['sourceHashes'], 'origin': catalog['fingerprint']})
    for name, obj in zip(metadata, (manifest, catalog)):
        target = staging / name
        target.unlink()
        target.write_bytes((json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + '\n').encode())
        target.chmod(0o644)
    return failures


def build_release(archive, members, request, baseline, web, release, staging):
    if release.exists() or release.is_symlink():
        raise FileExistsError(release)
    staging.mkdir()
    try:
        shutil.copytree(web.resolve(strict=True), staging, copy_function=os.link, dirs_exist_ok=True)
        for member in members:
            if member.name == '_publish-request.json':
                continue
            destination = staging / member.name
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.unlink(missing_ok=True)  # Break hardlink; never overwrite a prior release.
            with archive.extractfile(member) as source, destination.open('wb') as output:
                shutil.copyfileobj(source, output)
            destination.chmod(0o644)
        for name, expected in request['files'].items():
            assert digest((staging / name).read_bytes()) == expected, 'Hash mismatch: ' + name
        preserved = preserve_douyin(web.resolve(strict=True), staging, members)
        # Older publishers still upload a merged copy of the retired collection.
        # Validate every supplied byte first, then filter only the staged release.
        changes, retirement = retirement_plan(staging)
        for name, data in changes.items():
            target = staging / name
            target.unlink()
            target.write_bytes(data)
            target.chmod(0o644)
        private = staging / HOLDINGS_PATH
        if private.exists():
            if private.resolve() != private or not private.is_dir():
                raise ValueError('Invalid staged holdings path')
            shutil.rmtree(private)
        catalog = validate_catalog(staging, set(baseline['collections']) - {HOLDINGS})
        write_catalog_overview(staging, catalog)
        retirement['archive'] = preserve_holdings(release.parent.parent, web.resolve(strict=True), baseline)
        staging.rename(release)
        return catalog, retirement, preserved
    except Exception:
        shutil.rmtree(staging)
        raise


def activate(bundle, root=ROOT, web=WEB, probe=probe_catalog):
    root.mkdir(parents=True, exist_ok=True)
    with (root / 'publish.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        record = root / 'last-publish.json'
        baseline = status(web)
        previous = web.resolve(strict=True)
        history = previous_order(record, previous, root / 'releases')
        with tarfile.open(bundle, 'r:gz') as archive:
            members = archive.getmembers()
            assert len({m.name for m in members}) == len(members), 'Duplicate archive paths'
            for member in members:
                safe_relative(member.name)
                assert member.isfile(), 'Only regular package files allowed'
            request = json.load(archive.extractfile('_publish-request.json'))
            assert request['base'] == baseline['base'], 'Live content changed; retry against new baseline'
            for name in request['files']:
                safe_relative(name)
            assert all(m.name == '_publish-request.json' or m.name in request['files'] for m in members)
            changed_bytes = sum(m.size for m in members)
            assert shutil.disk_usage(root).free > changed_bytes + 512 * 1024**2, 'Insufficient content-release headroom'
            release_id = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ-') + uuid.uuid4().hex[:8]
            release = root / 'releases' / release_id
            retired = root / '.retired-releases'
            if release.parent.resolve() != release.parent or retired.resolve() != retired:
                raise ValueError('Publisher storage points outside its configured directory')
            release.parent.mkdir(exist_ok=True)
            retired.mkdir(exist_ok=True)
            staging = retired / release_id
            catalog, retirement, preserved = build_release(archive, members, request, baseline, web, release, staging)
            current = root / 'current'
            previous_target = os.readlink(current) if current.is_symlink() else None
            bootstrap = None
            previous_web_link = os.readlink(web) if web.is_symlink() else None
            replace_link(current, release)
            try:
                if not web.is_symlink():
                    bootstrap = web.with_name('research-library.rollback-' + release_id)
                    os.replace(web, bootstrap)
                    replace_link(web, current)
                elif web.resolve() != current.resolve():
                    replace_link(web, current)
                served_digest = digest((release / 'catalog.json').read_bytes())
                probe(served_digest)
                result = {'status': 'published', 'release': str(release),
                          'rollback': str(bootstrap or previous_target), 'revision': request['revision'],
                          'fingerprint': catalog['fingerprint'], 'collections': len(catalog['collections']),
                          'pages': len(catalog['entries']), 'changedFiles': len(members) - 1,
                          'retirement': retirement, 'catalogSha256': served_digest, 'retention': {'pending': True}}
                if preserved:
                    result['preservedDouyin'] = preserved
                if history is not None:
                    result['retention']['rollbacks'] = history
                write_record(record, result)
            except Exception:
                if previous_target:
                    replace_link(current, previous_target)
                else:
                    current.unlink(missing_ok=True)
                if bootstrap:
                    web.unlink()
                    os.replace(bootstrap, web)
                elif previous_web_link:
                    replace_link(web, previous_web_link)
                if web.resolve() != release and current.resolve() != release:
                    release.rename(staging)
                    shutil.rmtree(staging)
                raise
            try:
                result['retention'] = prune_releases(root, web, release, previous, history)
            except Exception as error:
                result['retention']['warning'] = str(error)
                print('Research release retention pending:', error, file=sys.stderr)
            try:
                write_record(record, result)
            except OSError as error:
                result['retention']['warning'] = 'Cannot record retention outcome: ' + str(error)
                print(result['retention']['warning'], file=sys.stderr)
            return result


def retire_holdings(root=ROOT, web=WEB, *, revision=None, probe=probe_catalog):
    previous = (root / 'current').resolve(strict=True)
    if previous != web.resolve(strict=True) or previous.parent != root / 'releases':
        raise ValueError('Expected the managed current library')
    baseline = status(web)
    _, info = retirement_plan(previous)
    if not revision:
        return {'status': 'dry-run', 'source': str(previous), **info}
    if not re.fullmatch(r'[a-f0-9]{7,64}', revision):
        raise ValueError('Use the published script commit as --revision')
    if not info['updateOverview'] and not (previous / HOLDINGS_PATH).exists():
        return {'status': 'unchanged', **info}
    # No replacement payload. Reuse normal activation locking, baseline comparison,
    # validation, atomic swap, probe, retention and rollback.
    request = {'base': baseline['base'], 'revision': revision, 'files': {'catalog.json': baseline['files']['catalog.json']}}
    with tempfile.TemporaryDirectory(dir=root) as temp:
        request_file = Path(temp) / '_publish-request.json'
        request_file.write_text(json.dumps(request))
        bundle = Path(temp) / 'retire.tar.gz'
        with tarfile.open(bundle, 'w:gz') as archive:
            archive.add(request_file, arcname=request_file.name)
        return activate(bundle, root, web, probe)


if __name__ == '__main__':
    if sys.argv[1:] == ['status']:
        print(json.dumps(status(), separators=(',', ':')))
    elif sys.argv[1:] == ['retire-holdings', '--dry-run']:
        print(json.dumps(retire_holdings()))
    elif len(sys.argv) == 4 and sys.argv[1:3] == ['retire-holdings', '--revision']:
        print(json.dumps(retire_holdings(revision=sys.argv[3])))
    elif len(sys.argv) == 3 and sys.argv[1] == 'activate':
        bundle = Path(sys.argv[2]).resolve(strict=True)
        assert bundle.parent == ROOT / 'incoming', 'Bundle must be in dedicated incoming directory'
        print(json.dumps(activate(bundle)))
        bundle.unlink()  # Only the successfully consumed transport bundle, never a release.
    else:
        raise SystemExit('Usage: activate-research-library.py status | activate <bundle> | retire-holdings (--dry-run | --revision <commit>)')
