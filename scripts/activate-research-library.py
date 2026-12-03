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
import urllib.parse
import urllib.request
import uuid

ROOT = Path('/data/research-library-publisher')
WEB = Path('/var/www/html/financial-data-platform-main/research-library')
RELEASE_ID = re.compile(r'[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}')
ROLLBACK_LIMIT = 5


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
    catalog = json.loads((web / 'catalog.json').read_text())
    return {'base': fingerprint(files), 'files': files,
            'collections': [g['id'] for g in catalog['collections']],
            'fingerprint': catalog['fingerprint']}


def replace_link(link, target):
    temporary = link.with_name(link.name + '.next-' + uuid.uuid4().hex)
    temporary.symlink_to(target, target_is_directory=True)
    os.replace(temporary, link)


def validate_catalog(directory, previous, files=None):
    catalog = json.loads((directory / 'catalog.json').read_text())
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
        catalog = validate_catalog(staging, baseline['collections'])
        write_catalog_overview(staging, catalog)
        staging.rename(release)
        return catalog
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
            catalog = build_release(archive, members, request, baseline, web, release, staging)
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
                probe(request['files']['catalog.json'])
                result = {'status': 'published', 'release': str(release),
                          'rollback': str(bootstrap or previous_target), 'revision': request['revision'],
                          'fingerprint': catalog['fingerprint'], 'collections': len(catalog['collections']),
                          'pages': len(catalog['entries']), 'changedFiles': len(members) - 1,
                          'retention': {'pending': True}}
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


if __name__ == '__main__':
    if sys.argv[1:] == ['status']:
        print(json.dumps(status(), separators=(',', ':')))
    elif len(sys.argv) == 3 and sys.argv[1] == 'activate':
        bundle = Path(sys.argv[2]).resolve(strict=True)
        assert bundle.parent == ROOT / 'incoming', 'Bundle must be in dedicated incoming directory'
        print(json.dumps(activate(bundle)))
        bundle.unlink()  # Only the successfully consumed transport bundle, never a release.
    else:
        raise SystemExit('Usage: activate-research-library.py status | activate <bundle>')
