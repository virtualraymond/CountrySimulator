"""Turn t-WORLD-NN-BUILD.txt replay logs into times.csv: python -B collect.py FOLDER OUT"""
import csv, glob, os, re, sys
line = re.compile(r'(\d+) week (\d+) rows \d+ inventory \S+ routes (\S+) plan \S+ prepare (\S+) alloc (\S+) gc (\S+)')
with open(sys.argv[2], 'w', newline='') as f:
    out = csv.writer(f, lineterminator='\n')
    out.writerow('world pair build round week routes_ms prepare_ms alloc_mb gc'.split())
    for path in sorted(glob.glob(os.path.join(sys.argv[1], 't-*.txt'))):
        _, world, n, build = os.path.basename(path)[:-4].split('-')
        for text in open(path):
            m = line.match(text)
            if m: out.writerow([world, (int(n) + 1) // 2, build, *m.groups()])
