"""Export verified knowledge snapshots and activate them on a read-only follower."""
import argparse
import contextlib
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import stat
import tempfile
import urllib.request


pub = runpy.run_path(str(Path(__file__).with_name('activate-research-library.py')))
ID = pub['RELEASE_ID']
SHA = re.compile('[a-f0-9]{64}')
FORMAT = 'ai-stock-knowledge/1'
REQUIRED = {'index.html', '_ui/catalog.js', '_ui/catalog.css', 'catalog.json'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def dump(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':')) + '\n').encode()


def atomic(path, data):
    fd, temp = tempfile.mkstemp(dir=path.parent, prefix='.tmp-')
    try:
        with os.fdopen(fd, 'wb') as writer:
            writer.write(data)
            os.fchmod(writer.fileno(), 0o644)
            writer.flush()
            os.fsync(writer.fileno())
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


@contextlib.contextmanager
def lock(path, mode=fcntl.LOCK_EX):
    with path.open('a') as f:
        fcntl.flock(f, mode | fcntl.LOCK_NB)
        yield


def owned(directory, role):
    require(directory.is_absolute() and directory.resolve() == directory,
            'Expected a real absolute directory: ' + str(directory))
    directory.mkdir(parents=True, exist_ok=True)
    marker = directory / ('.knowledge-' + role)
    if marker.exists():
        require(not marker.is_symlink() and marker.read_text().strip() == FORMAT, 'Unexpected replica storage marker')
    else:
        require(not any(directory.iterdir()), 'Refusing to adopt a nonempty unmarked directory: ' + str(directory))
        atomic(marker, (FORMAT + '\n').encode())


def file_sha(path, memo):
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode), 'Expected a regular file: ' + str(path))
    key = s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns
    if key not in memo:
        h = hashlib.sha256()
        with path.open('rb') as reader:
            for block in iter(lambda: reader.read(1024 * 1024), b''):
                h.update(block)
        memo[key] = h.hexdigest()
    return memo[key]


def source_record(root):
    p = root / 'last-publish.json'
    with p.open('rb') as f:
        rec = json.load(f)
        stamp = os.fstat(f.fileno()).st_mtime_ns
    current = (root / 'current').resolve(strict=True)
    retention = rec['retention']
    ids = [current.name, *retention['rollbacks']]
    require(current == Path(rec['release']) and current.parent == root / 'releases', 'Publisher current changed')
    require(rec['status'] == 'published' and not retention.get('pending') and not retention.get('warning'),
            'Waiting for a fully accepted content release')
    validate_ids(ids)
    require(not ids[1:] or Path(rec['rollback']).name == ids[1], 'Publisher rollback pointer disagrees with history')
    return {'format': FORMAT, 'current': ids[0], 'rollbacks': ids[1:], 'revision': rec['revision'],
            'fingerprint': rec['fingerprint'], 'published_ns': stamp}


def validate_ids(ids):
    require(1 <= len(ids) <= pub['ROLLBACK_LIMIT'] + 1 and len(set(ids)) == len(ids)
            and all(isinstance(n, str) and ID.fullmatch(n) for n in ids), 'Invalid published release set')


def store_object(source, dest):
    if not dest.parent.is_dir():
        dest.parent.mkdir()
        dest.parent.chmod(0o755)
    if dest.exists():
        require(not dest.is_symlink() and dest.is_file(), 'Invalid transport object')
        return
    if source.stat().st_dev == dest.parent.stat().st_dev and source.stat().st_mode & stat.S_IROTH:
        os.link(source, dest)
    else:
        with tempfile.NamedTemporaryFile(dir=dest.parent, prefix='.obj-', delete=False) as f:
            tmp = Path(f.name)
        try:
            shutil.copyfile(source, tmp)
            tmp.chmod(0o644)
            os.replace(tmp, dest)
        finally:
            tmp.unlink(missing_ok=True)


def export(root, exchange):
    owned(exchange, 'export')
    manifests = exchange / 'manifests'
    objects = exchange / 'objects'
    manifests.mkdir(exist_ok=True)
    objects.mkdir(exist_ok=True)
    for path in (exchange, manifests, objects):
        path.chmod(0o755)  # The restricted transport user reads this export.
    head = exchange / 'current.json'
    pending = root / '.standby-export-pending'
    with lock(root / 'standby-export.lock'):
        desired = source_record(root)
        ids = [desired['current'], *desired['rollbacks']]
        last = json.loads(head.read_bytes()) if head.is_file() else {}
        if not pending.exists() and all(last.get(k) == v for k, v in desired.items()):
            return {'status': 'current', 'current': ids[0], 'versions': len(ids)}
        pending.touch()
        memo, referenced, fingerprints = {}, set(), {}
        for name in ids:
            snapshot = root / 'releases' / name
            require(snapshot.resolve(strict=True) == snapshot and snapshot.is_dir(), 'Invalid source snapshot ' + name)
            p = manifests / (name + '.json')
            old_digest = last.get('manifests', {}).get(name)
            if old_digest and p.is_file() and file_sha(p, memo) == old_digest:
                files = json.loads(p.read_bytes())
            else:
                pub['rollback_catalog'](snapshot, REQUIRED)
                files = {}
                for rel in sorted(pub['snapshot_files'](snapshot)):
                    src = snapshot / rel
                    value = file_sha(src, memo)
                    files[rel] = value
                    store_object(src, objects / value[:2] / value)
                atomic(p, dump(files))
            referenced.update(files.values())
            fingerprints[name] = file_sha(p, memo)
        desired['manifests'] = fingerprints
        # Only the final pointer comparison and rename need the publisher's lock.
        with lock(root / 'publish.lock', fcntl.LOCK_SH):
            require(all(desired[k] == v for k, v in source_record(root).items()), 'Source changed during export')
            atomic(head, dump(desired))
        for p in manifests.glob('*.json'):
            if ID.fullmatch(p.stem) and p.stem not in ids:
                p.unlink()
        for p in objects.glob('*/*'):
            if SHA.fullmatch(p.name) and p.name[:2] == p.parent.name and p.name not in referenced:
                p.unlink()
        pending.unlink()
        return {'status': 'exported', 'current': ids[0], 'versions': len(ids), 'unique_objects': len(referenced)}


def load_state(exchange):
    current = exchange / 'current.json'
    require(current.resolve(strict=True) == current and current.is_file(), 'Invalid knowledge export head')
    data = current.read_bytes()
    head = json.loads(data)
    ids = [head['current'], *head['rollbacks']]
    validate_ids(ids)
    require(head['format'] == FORMAT and set(ids) == set(head['manifests']), 'Invalid knowledge export')
    states = {}
    for name in ids:
        p = exchange / 'manifests' / (name + '.json')
        require(p.resolve(strict=True) == p and p.is_file(), 'Invalid manifest path')
        payload = p.read_bytes()
        require(pub['digest'](payload) == head['manifests'][name], 'Manifest not synchronized: ' + name)
        files = json.loads(payload)
        require(REQUIRED.issubset(files), 'Incomplete knowledge manifest: ' + name)
        for rel, value in files.items():
            pub['safe_relative'](rel)
            require(rel != '.' and isinstance(value, str) and SHA.fullmatch(value), 'Invalid object in knowledge manifest')
        states[name] = files
    return data, head, states


def preseed(metadata, exchange, web):
    """Seed the receiving transport cache from verified bytes already on the old site."""
    raw, head, states = load_state(metadata)
    marker = exchange.parent / '.ai-stock-pull-inbox'
    require(exchange.name == 'knowledge' and exchange.resolve(strict=True) == exchange and
            not marker.is_symlink() and marker.read_text() == 'ai-stock standby v1\n',
            'Expected an existing, dedicated knowledge receiving lane')
    live = web.resolve(strict=True)
    require(live.is_dir() and exchange != live and live not in exchange.parents and exchange not in live.parents,
            'The receiving cache must be separate from the served knowledge site')
    objects = exchange / 'objects'
    require(objects.resolve() == objects, 'Unexpected transport object directory')
    objects.mkdir(exist_ok=True)
    by_path = {}
    for files in states.values():
        for rel, value in files.items():
            by_path.setdefault(rel, set()).add(value)
    wanted = set().union(*by_path.values())
    verified, memo = set(), {}
    for value in wanted:
        p = objects / value[:2] / value
        require(p.resolve() == p, 'Unexpected link in receiving cache')
        if p.exists() and file_sha(p, memo) == value:
            verified.add(value)
    existing = len(verified)
    copied_bytes = 0
    for rel, alternatives in by_path.items():
        if alternatives <= verified:
            continue
        src = live / rel
        if not src.is_file() or src.resolve() != src:
            continue
        value = file_sha(src, memo)
        if value not in alternatives or value in verified:
            continue
        obj = objects / value[:2] / value
        obj.parent.mkdir(exist_ok=True)
        # Copy to a fresh inode and check the copy: the old site can change
        # while it is being read and must never share writable cache inodes.
        fd, temp_name = tempfile.mkstemp(dir=obj.parent, prefix='.seed-')
        tmp = Path(temp_name)
        try:
            os.close(fd)
            shutil.copyfile(src, tmp)
            if file_sha(tmp, memo) != value:
                continue
            tmp.chmod(0o644)
            os.replace(tmp, obj)
            verified.add(value)
            copied_bytes += obj.stat().st_size
        finally:
            tmp.unlink(missing_ok=True)
    require((metadata/'current.json').read_bytes() == raw, 'Source metadata changed during preseed')
    return {'status': 'preseeded', 'current': head['current'], 'total_objects': len(wanted),
            'already_verified': existing, 'copied_objects': len(verified)-existing,
            'copied_bytes': copied_bytes, 'remaining_objects': len(wanted)-len(verified)}


def verify_tree(directory, files, memo, reuse):
    require(directory.resolve(strict=True) == directory, 'Unexpected snapshot link')
    require(pub['snapshot_files'](directory) == set(files), 'Snapshot paths differ: ' + directory.name)
    for rel, value in files.items():
        p = directory / rel
        require(file_sha(p, memo) == value, 'Snapshot bytes differ: ' + str(p))
        reuse[value] = p
    pub['rollback_catalog'](directory, REQUIRED)


def materialize(exchange, stage, files, memo, reuse):
    stage.mkdir()
    for rel, value in files.items():
        dest = stage / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        if value in reuse:
            os.link(reuse[value], dest)
        else:
            obj = exchange / 'objects' / value[:2] / value
            require(obj.resolve(strict=True) == obj and obj.is_file(), 'Missing transport object ' + value)
            # The receiver may subsequently replace transfer files; own all served inodes.
            shutil.copyfile(obj, dest)
            dest.chmod(0o644)
            require(file_sha(dest, memo) == value, 'Incomplete or invalid transport object ' + value)
            reuse[value] = dest
    pub['rollback_catalog'](stage, REQUIRED)


def check_http(base, version, files):
    # Nginx can inject the display theme into HTML. Check verbatim JSON and JS.
    for rel in ('catalog.json', '_ui/catalog.js'):
        url = base.rstrip('/') + '/research-library/' + rel + '?verify=' + version
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(url, timeout=30) as response:
            require(response.status == 200 and pub['digest'](response.read()) == files[rel],
                    'HTTP response does not match release: ' + rel)


def exchange_paths(a, b):
    # Atomic even on the first install when the served path is an ordinary directory.
    libc = ctypes.CDLL(None, use_errno=True)
    if hasattr(libc, 'renameat2'):
        result = libc.renameat2(-100, os.fsencode(a), -100, os.fsencode(b), 2)
    else:
        # Older glibc on otherwise supported Linux kernels has no renameat2 wrapper.
        numbers = {'x86_64': 316, 'aarch64': 276}
        result = libc.syscall(numbers[os.uname().machine], -100, os.fsencode(a), -100, os.fsencode(b), 2)
    if result:
        e = ctypes.get_errno()
        raise OSError(e, os.strerror(e), str(a))


def cleanup(root, states):
    # root is a dedicated, marked follower root. Source release and application
    # history, incoming packages, and the pre-sync copy never enter this directory.
    releases, retired = pub['check_storage'](root)
    for name, p in pub['managed_directories'](releases).items():
        if name not in states:
            p.rename(retired / name)
    for name, p in pub['managed_directories'](retired).items():
        require(name not in states, 'A retained version also appears in retired storage')
        shutil.rmtree(p)


def apply(root, web, exchange, base, verify_only=False):
    if verify_only:
        require((root / '.knowledge-standby').read_text().strip() == FORMAT, 'Unknown standby root')
    else:
        owned(root, 'standby')
    with lock(root / 'publish.lock', fcntl.LOCK_SH if verify_only else fcntl.LOCK_EX):
        raw, head, states = load_state(exchange)
        releases = root / 'releases'
        current = root / 'current'
        record = root / 'last-publish.json'
        source_digest = pub['digest'](raw)
        old = json.loads(record.read_bytes()) if record.is_file() else {}
        require(head['published_ns'] >= old.get('source_published_ns', 0), 'Ignoring older source snapshot')
        live = releases / head['current']
        backup = (root / 'web-before-sync' if root.stat().st_dev == web.parent.stat().st_dev
                  else web.with_name('.' + web.name + '.before-standby'))
        memo, reuse = {}, {}
        if old or verify_only:
            require(web.is_symlink() and Path(os.path.abspath(web.parent / os.readlink(web))) == current,
                    'Served path no longer follows this replica')
        if old and not verify_only and current.resolve() != Path(old['release']):
            accepted = Path(old['release'])
            require(accepted.parent == releases and accepted.resolve(strict=True) == accepted, 'Missing previously accepted snapshot')
            pub['replace_link'](current, accepted)  # Interrupted after swap, before acceptance.
        if verify_only or (source_digest == old.get('source_manifest_sha256') and current.resolve() == live):
            require(current.resolve(strict=True) == live and web.resolve(strict=True) == live,
                    'Replica current pointer differs from the source')
            if verify_only:
                require(set(pub['managed_directories'](releases)) == set(states), 'Replica release set differs')
                require(not pub['managed_directories'](root / '.retired-releases'), 'Replica has pending retirement')
                for name, files in states.items():
                    verify_tree(releases / name, files, memo, reuse)
            else:
                cleanup(root, states)  # Retry an interrupted retirement.
            check_http(base, live.name, states[live.name])
            return {'status': 'verified' if verify_only else 'current', 'current': live.name, 'versions': len(states)}
        pub['check_storage'](root)
        for name, files in states.items():
            if (releases / name).exists():
                verify_tree(releases / name, files, memo, reuse)
        with tempfile.TemporaryDirectory(prefix='.prepare-', dir=root) as tmp:
            staged = []
            for name, files in states.items():
                if not (releases / name).exists():
                    dest = Path(tmp) / name
                    materialize(exchange, dest, files, memo, reuse)
                    staged.append(dest)
            for path in staged:
                path.rename(releases / path.name)
        catalog = json.loads((live / 'catalog.json').read_bytes())
        require(catalog['fingerprint'] == head['fingerprint'], 'Source catalog fingerprint differs')
        require((exchange / 'current.json').read_bytes() == raw, 'Newer transfer arrived during preparation')
        previous = os.readlink(current) if current.is_symlink() else None
        adopted, created = False, False
        pub['replace_link'](current, live)
        try:
            if not (web.is_symlink() and Path(os.path.abspath(web.parent / os.readlink(web))) == current):
                require(not old, 'Refusing to redirect a manually changed site')
                if web.exists() or web.is_symlink():
                    require(not backup.exists() and not backup.is_symlink(), 'An earlier bootstrap backup exists')
                    if web.is_symlink():
                        # Preserve a standalone copy even if the old publisher prunes its own target later.
                        original = web.resolve(strict=True)
                        baseline = root / 'before-sync'
                        if not baseline.exists():
                            with tempfile.TemporaryDirectory(dir=root, prefix='.baseline-') as tmp:
                                clone = Path(tmp) / 'copy'
                                shutil.copytree(original, clone, symlinks=True)
                                clone.rename(baseline)
                    backup.symlink_to(current, target_is_directory=True)
                    try:
                        exchange_paths(backup, web)
                    except BaseException:
                        backup.unlink()
                        raise
                    adopted = True
                else:
                    web.symlink_to(current, target_is_directory=True)
                    created = True
            check_http(base, live.name, states[live.name])
            rollback = releases / head['rollbacks'][0] if head['rollbacks'] else backup
            atomic(record, dump({'status': 'published', 'release': str(live), 'rollback': str(rollback),
                                 'revision': head['revision'], 'fingerprint': head['fingerprint'],
                                 'pages': len(catalog['entries']), 'collections': len(catalog['collections']),
                                 'retention': {'rollbacks': head['rollbacks']}, 'source_manifest_sha256': source_digest,
                                 'source_published_ns': head['published_ns']}))
        except BaseException:
            if adopted:
                exchange_paths(backup, web)
                backup.unlink()
            elif created:
                web.unlink()
            if previous:
                pub['replace_link'](current, previous)
            else:
                current.unlink(missing_ok=True)
            for stage in staged:
                path = releases / stage.name
                if path != current.resolve():
                    shutil.rmtree(path)
            raise
        cleanup(root, states)
        return {'status': 'activated', 'current': live.name, 'versions': len(states), 'bootstrap_backup': str(backup)
                if backup.exists() or backup.is_symlink() else None}


def main():
    os.umask(0o022)  # Published files and snapshot directories must remain readable by Nginx.
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    for name in ('export', 'apply', 'verify', 'preseed'):
        cmd = sub.add_parser(name)
        cmd.add_argument('--exchange', type=Path, required=True)
        if name != 'preseed':
            cmd.add_argument('--root', type=Path, required=True)
        if name != 'export':
            cmd.add_argument('--web', type=Path, required=True)
        if name == 'preseed':
            cmd.add_argument('--metadata', type=Path, required=True)
        if name in ('apply', 'verify'):
            cmd.add_argument('--base-url', required=True)
    args = parser.parse_args()
    if args.action == 'export':
        result = export(args.root, args.exchange)
    elif args.action == 'preseed':
        result = preseed(args.metadata, args.exchange, args.web)
    else:
        result = apply(args.root, args.web, args.exchange, args.base_url, args.action == 'verify')
    print(json.dumps(result))


if __name__ == '__main__':
    main()
