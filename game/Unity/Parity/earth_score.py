"""Compare Chrome snapshot timings against a live Unity Earth player log."""
import argparse
import csv
import json
import math
import re
from pathlib import Path
from statistics import median

# Components folded inside a single C# call but separate on the browser side.
EXTRA = {'Land':'arrive', 'NativeTraders.Spoil':'spoilHeld',
         'NativeTraders.PostSells':'sellerIndex'}


def month_end(week):
    # GameDate is zero-based. Player logs report the completed week count.
    return (week-1)%13 in (3,7,12)


def browser_stage(snapshot, label):
    parts = snapshot.get('parts') or {}
    # The browser marks two additional boundaries inside month-end investment.
    if label == 'investment' and month_end(snapshot['week']):
        keys = ('investment', 'plan', 'afterPlan')
        if any(parts.get(k) is None for k in keys):
            return None
        return sum(parts[k] for k in keys)
    return parts.get(label)


def growth(pairs, out):
    """Separate inclusive method observations from stage intervals per launch."""
    with (out/'growth.csv').open('w', newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['pair','kind','name','year1_ms','year2_ms','extra_ms',
                         'ordinary_extra_ms','month_end_extra_ms','calls_y1','calls_y2',
                         'ms_per_call_y1','ms_per_call_y2','weeks_seen_y1','weeks_seen_y2'])
        for index,(elapsed, methods, stages) in enumerate(pairs,1):
            totals = {}
            def add(kind, name, week, ms, calls):
                yearly = totals.setdefault((kind,name), [[0.,0.,0,set()] for _ in range(2)])
                row = yearly[(week-1)//52]
                row[int(month_end(week))] += ms
                row[2] += calls
                row[3].add(week)
            for week,(_,ms) in enumerate(elapsed,1):
                add('elapsed','unity',week,ms,1)
            for week,label,_,ms,*_ in stages:
                if label != 'heap':
                    add('stage',label,week,ms,1)
            for week,name,_,native in methods:
                if native:
                    add('method',name,week,native[0],native[1])
            for (kind,name),(a,b) in totals.items():
                x,y = sum(a[:2]),sum(b[:2])
                delta = [y-x,b[0]-a[0],b[1]-a[1]] if a[3] and b[3] else [None]*3
                writer.writerow([index,kind,name,x if a[3] else None,y if b[3] else None,
                                 *delta,a[2],b[2],x/a[2] if a[2] else None,
                                 y/b[2] if b[2] else None,len(a[3]),len(b[3])])


def read_pair(folder):
    if (folder/'rejected').exists():
        raise ValueError(f'Contaminated timing in {folder}')
    js = json.loads((folder/'chrome.json').read_text(encoding='utf-8-sig'))
    log = (folder/'player.log').read_text(encoding='utf-8-sig')
    if (folder/'run.json').exists():
        meta = json.loads((folder/'run.json').read_text(encoding='utf-8-sig'))
        if 'autosave' in meta or 'compiler' in meta or 'autosave' in js or 'CHECK autosave=' in log:
            compiler = meta.get('compiler')
            if (meta.get('autosave') is not False or js.get('autosave') is not False
                    or compiler not in ('Release','Master')
                    or f'CHECK autosave=off compiler={compiler}' not in log):
                raise ValueError('Unverified autosave or compiler settings')
    elif 'autosave' in js or 'CHECK autosave=' in log:
        raise ValueError('Missing run manifest')
    weeks = js['seen']
    ids = list(range(1, len(weeks)+1))
    raw = re.findall(r'CHECK week=(\d+) elapsed=(\d+)', log)
    if (not weeks or js['hash'] != '05fb044297f1738b' or 'CHECK done' not in log
            or [s['week'] for s in weeks] != ids or [int(i) for i, _ in raw] != ids):
        raise ValueError(f'Incomplete or mismatched campaign in {folder}')
    elapsed = [(float(s['roundtrip']), int(ms)) for s, (_, ms) in zip(weeks, raw)]
    if not all(math.isfinite(x) and x > 0 for row in elapsed for x in row):
        raise ValueError('Invalid timing')
    native, row, stages, week = [], {}, [], 1
    if (folder/'stages.txt').exists():
        for line in (folder/'stages.txt').read_text().splitlines():
            fields = line.split()
            if fields[0] == 'pair':
                _, name, ms, calls, peak = fields
                if name in row:
                    raise ValueError('Duplicate timer '+name)
                row[name] = float(ms), int(calls), float(peak)
            elif fields[0] == 'heap':
                stages.append((week,'heap',None,None,None,None,int(fields[1])))
                week += 1
                native.append(row)
                row = {}
            else:
                label,ms,heap_delta,gc = fields
                stages.append((week,label,browser_stage(weeks[week-1],label),
                               float(ms),float(heap_delta),int(gc),None))
        if len(native) != len(weeks) or row:
            raise ValueError('Incomplete Unity trace')
    methods = []
    for week, (snapshot, cs) in enumerate(zip(weeks, native), 1):
        browser = snapshot['pairs']
        if not isinstance(browser, dict):
            raise ValueError('Missing browser trace')
        for key in sorted((browser.keys() | cs.keys()) - set(EXTRA.values())):
            b, u = browser.get(key), cs.get(key)
            if b and key in EXTRA:
                extra = browser.get(EXTRA[key])
                b = (b[0]+extra[0], b[1], None) if extra else None
            methods.append((week, key, b, u))
    return elapsed, methods, stages


def score(folders, out):
    metadata = [json.loads((f/'run.json').read_text(encoding='utf-8-sig'))
                if (f/'run.json').exists() else {} for f in folders]
    if len({tuple(m.get(k) for k in ('revision','assembly','mode','weeks','scenario','compiler','autosave')) for m in metadata})>1:
        raise ValueError('Mixed builds or scenarios')
    if len({f.resolve() for f in folders}) != len(folders):
        raise ValueError('Duplicate capture')
    if 'autosave' not in metadata[0]:
        print('Historical capture: autosave and compiler settings unverified')
    pairs = [read_pair(f) for f in folders]
    for m,(weeks,methods,_) in zip(metadata,pairs):
        if m and (m['weeks']!=len(weeks) or (m['mode']=='trace')!=bool(methods)):
            raise ValueError('Results disagree with run manifest')
    n = len(pairs[0][0])
    if n > 104:
        raise ValueError('Expected at most 104 weeks')
    if any(len(e) != n or bool(m) != bool(pairs[0][1]) for e,m,_ in pairs):
        raise ValueError('Mixed windows or instrumentation')
    out.mkdir(parents=True, exist_ok=True)
    if n == 104:
        growth(pairs, out)
    with (out/'weeks.csv').open('w', newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['pair','week','chrome_ms','unity_ms'])
        for i,(elapsed,_,_) in enumerate(pairs,1):
            for week,(chrome,unity) in enumerate(elapsed,1):
                writer.writerow([i,week,chrome,unity])
    for end in sorted({n,8,26,52,104}):
        if end > n:
            continue
        for label, month in [('all',None),('normal',False),('month-end',True)]:
            rows = [[r for i,r in enumerate(e[:end],1) if month is None or (month_end(i))==month]
                    for e,_,_ in pairs]
            if not rows[0]:
                continue
            b,u = [median(sum(r[k] for r in run) for run in rows) for k in (0,1)]
            print(f'{end} weeks {label} Chrome {b:.2f} Unity {u:.2f} ms {u/b:.3f}x')
    if not pairs[0][1]:
        return
    with (out/'stages.csv').open('w',newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['pair','week','label','chrome_stage_ms','unity_ms',
                         'unity_heap_change_MB','collections','end_heap_bytes'])
        for i,(_,_,stages) in enumerate(pairs,1):
            writer.writerows((i,*stage) for stage in stages)
    data = {}
    with (out/'methods.csv').open('w',newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['pair','week','method','chrome_ms','chrome_calls','chrome_peak_ms',
                         'unity_ms','unity_calls','unity_peak_ms'])
        for i,(_,methods,_) in enumerate(pairs,1):
            for week,key,b,u in methods:
                writer.writerow([i,week,key,*(b or ['']*3),*(u or ['']*3)])
                data.setdefault(key,[]).append((b,u))
    ranking = []
    for key, rows in data.items():
        if any(not b or not u for b,u in rows):
            ranking.append([key,'unmatched',None,None,None,None,None,None])
            continue
        bms,ums = [sum(pair[k][0] for pair in rows)/len(pairs) for k in (0,1)]
        bc,uc = [sum(pair[k][1] for pair in rows) for k in (0,1)]
        if not min(bms,ums,bc,uc):
            ranking.append([key,'below resolution',bms,ums,bc,uc,None,None])
            continue
        ranking.append([key,'matched counts' if bc==uc else 'different counts',
                        bms,ums,bc,uc,(ums/uc)/(bms/bc), (ums-bms)*52/n])
    with (out/'ranking.csv').open('w',newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['method','coverage','chrome_ms_per_run','unity_ms_per_run',
                         'chrome_calls','unity_calls','per_call_ratio','projected_gap_ms_per_year'])
        writer.writerows(sorted(ranking,key=lambda row: row[-1] if row[-1] is not None else -math.inf,reverse=True))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    parser.add_argument('pairs',type=Path,nargs='+')
    args = parser.parse_args()
    score(args.pairs,args.out)
