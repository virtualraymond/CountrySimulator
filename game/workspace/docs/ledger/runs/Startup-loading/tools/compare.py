import sys
from pathlib import Path
from PIL import Image, ImageChops
a,b=map(Path,sys.argv[1:3])
A={p.relative_to(a) for p in a.rglob('*.png')}; B={p.relative_to(b) for p in b.rglob('*.png')}
print('only before',sorted(map(str,A-B)),'only after',sorted(map(str,B-A)))
same=0
for n in sorted(A&B):
    x,y=(Image.open(r/n).convert('RGBA') for r in (a,b))
    if x.size!=y.size: print(n,'SIZE',x.size,y.size); continue
    d=ImageChops.difference(x,y); m=max(e[1] for e in d.getextrema())
    if m==0: same+=1; continue
    h=[max(p) for p in d.getdata()]
    print(n,'max',m,'changed px',sum(v>0 for v in h),'of',len(h),'over 8:',sum(v>8 for v in h))
print('identical',same,'of',len(A&B))
