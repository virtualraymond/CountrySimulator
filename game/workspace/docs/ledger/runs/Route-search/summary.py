"""Summarise paired route-step replays. Standard library only.

python -B summary.py times.csv
Columns: world,pair,build,round,week,routes_ms,prepare_ms,alloc_mb,gc
"""
import csv, statistics, sys
from collections import defaultdict

rows = list(csv.DictReader(open(sys.argv[1], newline='')))
runs = defaultdict(lambda: defaultdict(list))
for r in rows:
    kind = 'first' if r['round'] == '0' else 'later'
    runs[r['world'], kind, r['pair']][r['build']].append(r)
groups = defaultdict(list)
for (world, kind, pair), builds in runs.items():
    if set(builds) != {'base', 'new'} or [r['round'] for r in builds['base']] != [r['round'] for r in builds['new']]:
        raise SystemExit(f'Incomplete pair {pair} in {world}')
    groups[world, kind].append(builds)
for (world, kind), pairs in sorted(groups.items()):
    for field in ('routes_ms', 'prepare_ms', 'alloc_mb'):
        old, new = ([statistics.median(float(r[field]) for r in p[b]) for p in pairs] for b in ('base', 'new'))
        faster = sum(b < a for a, b in zip(old, new))
        a, b = statistics.median(old), statistics.median(new)
        print(f'{world:8} {kind:5} {field:10} before {a:7.2f} ({min(old):.2f}-{max(old):.2f})  '
              f'after {b:7.2f} ({min(new):.2f}-{max(new):.2f})  {100*(b/a-1):+6.1f}%  lower in {faster}/{len(pairs)} pairs')
