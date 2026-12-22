"""python -B player_summary.py player-weeks.csv: paired changes by group of weeks. Standard library only."""
import csv, math, statistics as st, sys
pairs = {}
for r in csv.DictReader(open(sys.argv[1], newline='')):
    pairs.setdefault(r['pair'], {})[int(r['week'])] = (float(r['before_ms']), float(r['after_ms']))
if len(pairs) != 6 or any(sorted(p) != list(range(1, 21)) for p in pairs.values()):
    raise SystemExit('Expected six pairs of weeks 1 to 20')
for name, a, b in (('week 1', 1, 1), ('weeks 2-5', 2, 5), ('weeks 6-16', 6, 16), ('weeks 17-20', 17, 20), ('all 20', 1, 20)):
    n = b - a + 1
    old, new = ([sum(p[w][k] for w in range(a, b + 1)) / n for p in pairs.values()] for k in (0, 1))
    logs = [math.log(y / x) for x, y in zip(old, new)]
    m, h = st.mean(logs), 2.570582 * st.stdev(logs) / math.sqrt(6)
    lo, mid, hi = (100 * math.expm1(v) for v in (m - h, m, m + h))
    print(f'{name:12} before {st.median(old):6.1f} after {st.median(new):6.1f} ms a week, change {mid:+.1f}% '
          f'(95% {lo:+.1f} to {hi:+.1f}), faster in {sum(y < x for x, y in zip(old, new))} of 6')
