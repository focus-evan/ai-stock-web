"""Bring the local Douyin renderer up to the published branch before scanning."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

from judgments import atomic_json, read_json, stamp


ROOT = Path(__file__).resolve().parents[3]
BRANCH = 'codex/douyin-corpus-sync'
SOURCE = 'research-library/douyin-source'
MANIFEST = SOURCE + '-manifest.json'


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def sync_source(site):
    if git('branch', '--show-current').decode().strip() != BRANCH:
        raise ValueError('仅在抖音同步分支更新发布基线')
    git('fetch', '--quiet', 'origin', f'refs/heads/{BRANCH}:refs/remotes/origin/{BRANCH}')
    upstream = git('rev-parse', f'origin/{BRANCH}').decode().strip()
    head = git('rev-parse', 'HEAD').decode().strip()
    if upstream == head:
        return head, 0

    git('merge-base', '--is-ancestor', head, upstream)
    if git('status', '--porcelain'):
        raise ValueError('本地有未发布内容，先合并本批记录后再同步')
    old = json.loads(git('show', f'{head}:{MANIFEST}'))['files']
    new = json.loads(git('show', f'{upstream}:{MANIFEST}'))['files']
    if old.keys() - new.keys():
        raise ValueError('远程快照缺少已收录文件，需核对来源')

    # Only replace files still matching the previous snapshot. A retry can
    # recognize files already copied even if the last merge was interrupted.
    changes = []
    for name, digest in new.items():
        if not name.startswith('douyin/') or old.get(name) == digest:
            continue
        path = (site / name).resolve()
        if not path.is_relative_to((site / 'douyin').resolve()):
            raise ValueError('快照文件位于语料目录之外')
        if path.exists():
            local = hashlib.sha256(path.read_bytes()).hexdigest()
            if local == digest:
                continue
            if local != old.get(name):
                raise ValueError(f'本地有待合并的语料变更：{name}')
        changes.append((name, path, digest))

    for name, path, digest in changes:
        data = git('show', f'{upstream}:{SOURCE}/{name}')
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f'远程快照校验失败：{name}')
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
            file.write(data)
        os.replace(file.name, path)
    git('merge', '--ff-only', '--quiet', upstream)
    return upstream, len(changes)


def merge_observations(intake, report):
    saved = read_json(intake) if intake.exists() else {}
    rows = {item['aweme_id']: item for item in saved.get('items', [])}
    for work in report['works']:
        if not work.get('observed_at') or work['id'] in rows:
            continue
        rows[work['id']] = {
            'slug': 'ma-zong', 'aweme_id': work['id'], 'published_at': work['published_at'],
            'source_url': work['url'], 'description': work['title'], 'observed_at': work['observed_at'],
        }
    observed = [time for time in (saved.get('scanned_at'), report.get('scanned_at')) if time]
    merged = {
        'scanned_at': max(observed, key=stamp, default=None),
        'items': sorted(rows.values(), key=lambda item: stamp(item['published_at']), reverse=True)[:200],
    }
    if merged != saved:
        atomic_json(intake, merged)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=Path('D:/Evan/html'))
    parser.add_argument('--intake', type=Path, required=True)
    args = parser.parse_args()
    revision, copied = sync_source(args.site)
    public_report = read_json(ROOT / SOURCE / 'douyin/magician-review/report.json')
    merge_observations(args.intake, public_report)
    print(json.dumps({'revision': revision, 'copied': copied, 'published_scan': public_report['scanned_at']}))
