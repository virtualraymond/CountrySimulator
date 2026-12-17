import json, os, sys, urllib.parse, urllib.request, concurrent.futures as cf
sel = json.load(open('selection.json'))
def get(item):
  inst, path, size = item
  out = os.path.join('raw', inst, path.split('/')[-1])
  os.makedirs(os.path.dirname(out), exist_ok=True)
  if os.path.exists(out) and os.path.getsize(out) == size: return 0
  url = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/' + urllib.parse.quote(path)
  urllib.request.urlretrieve(url, out)
  return 1
with cf.ThreadPoolExecutor(8) as ex: n = sum(ex.map(get, sel))
bad = [p for i, p, s in sel if os.path.getsize(os.path.join('raw', i, p.split('/')[-1])) != s]
print('fetched', n, 'bad', len(bad), bad[:3])
