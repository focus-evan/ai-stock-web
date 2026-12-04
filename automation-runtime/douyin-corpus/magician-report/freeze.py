"""Record observations and write-once reviewed judgments for the report."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path

from judgments import atomic_json, collect, read_json, validate_record, stamp
from market import TZ, capture


def intake(batch, path, now):
    previous = read_json(path) if path.exists() else {}
    selected = next((s for s in batch.get('scans', []) if s['slug'] == 'ma-zong' and s['status'] == 'complete'), None)
    observed = selected.get('scanned_at') if selected else None
    when = stamp(observed).isoformat() if observed else now.isoformat()
    by_id = {x['aweme_id']: x for x in previous.get('items', [])}
    for row in batch.get('items', []):
        if row['slug'] != 'ma-zong':
            continue
        seen = by_id.get(row['aweme_id'], {}).get('observed_at', when)
        fields = {k: row[k] for k in ('slug', 'aweme_id', 'published_at', 'description', 'source_url') if k in row}
        by_id[row['aweme_id']] = {**fields, 'observed_at': seen}
    scanned_at = when if selected else previous.get('scanned_at')
    if scanned_at and previous.get('scanned_at'):
        scanned_at = max(scanned_at, previous['scanned_at'], key=stamp)
    records = sorted(by_id.values(), key=lambda r: stamp(r['published_at']), reverse=True)[:200]
    atomic_json(path, {'scanned_at': scanned_at, 'items': records})
    return {'count': len(records), 'scanned_at': scanned_at}


def freeze(works, draft, folder, now):
    work_id = str(draft['work_id'])
    work = works[work_id]
    if not work['points'] or stamp(work['published_at']) > now:
        raise ValueError('必须使用已发布并完成复核的文稿')
    rows = [validate_record(case, work) for case in draft['judgments']]
    if any(not row['id'].startswith(work_id+':') for row in rows):
        raise ValueError('判断编号须绑定原作品')
    snapshot = {
        'work_id': work_id, 'recorded_at': now.isoformat(),
        'transcript_sha256': hashlib.sha256(work['transcript'].encode()).hexdigest(), 'judgments': rows,
    }
    folder.mkdir(parents=True, exist_ok=True)
    file = folder/(work_id+'.json')
    try:
        with file.open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(snapshot, stream, indent=2, ensure_ascii=False)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
    except FileExistsError:
        previous = read_json(file)
        if previous['judgments'] != rows or previous['transcript_sha256'] != snapshot['transcript_sha256']:
            raise ValueError('已冻结的原判断保留，复核更正另行保留记载')
        return {'status': 'exists', 'work_id': work_id}
    return {'status': 'recorded', 'work_id': work_id, 'count': len(rows)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('intake', 'freeze', 'quotes'))
    parser.add_argument('--batch', type=Path)
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('--account', type=Path)
    parser.add_argument('--draft', type=Path)
    parser.add_argument('--judgments', type=Path)
    args = parser.parse_args()
    now = dt.datetime.now(TZ)
    if args.action == 'intake':
        result = intake(read_json(args.batch), args.state, now)
    elif args.action == 'quotes':
        book = read_json(args.state) if args.state.exists() else {}
        result = capture(book, now)
        if result.get('boards'):
            atomic_json(args.state, book)
    else:
        records = read_json(args.draft)
        works = collect(read_json(args.account), read_json(args.state))
        result = [freeze(works, draft, args.judgments, now) for draft in records]
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
