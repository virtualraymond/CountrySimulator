"""Build the expanded scenario from cached public geography. See maps/earth.md."""
import runpy
import json, math, sys, shapefile
from collections import defaultdict
from pathlib import Path
import numpy as np
from PIL import Image
from shapely import STRtree, Point, get_parts, union_all, make_valid
from shapely.geometry import shape
from shapely.ops import nearest_points

src = Path(sys.argv[1])
dest = Path('data/earth1836')
dest.mkdir(exist_ok=True)

def detail():
    # 16 x 8 geographic sheets, one Mercator column group in memory at once.
    target = dest / 'heights'
    target.mkdir(exist_ok=True)
    lat = np.radians(np.linspace(85, -85, 7736))
    row = (1 - np.arcsinh(np.tan(lat)) / math.pi) * 8192 - .5
    lo = row.astype(int)
    frac = (row - lo).astype('f')[:, None]
    for i in range(16):
        band = np.empty((16384, 1024), dtype='f')
        for j in range(64):
            for k in range(4):
                with Image.open(src / 'z6' / f'{4*i+k}-{j}.png') as image:
                    rgb = np.asarray(image, dtype='f')
                    band[256*j:256*j+256, 256*k:256*k+256] = rgb[:,:,0]*256 + rgb[:,:,1] - 32768
        metres = band[lo]*(1-frac) + band[lo+1]*frac
        pixels = np.minimum(255, np.sqrt(metres.clip(0))*2.8).astype('uint8')
        for j in range(8):
            Image.fromarray(pixels[967*j:967*j+967]).save(target / f'{i}-{j}.png')

if '--detail' in sys.argv:
    detail()
    sys.exit()

def read(p):
    return json.loads(Path(p).read_text(encoding='utf8'))
def save(name, obj):
    (dest/(name+'.json')).write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),encoding='utf8')
def records(theme):
    return shapefile.Reader(str(src/('ne_10m_'+theme+'.zip'))).iterShapeRecords()
def polygons(g):
    return [a for a in get_parts(g) if a.geom_type=='Polygon' and a.area>0]
def largest(g):
    return max(polygons(g),key=lambda a:a.area)

old = {r['id']:r for r in read('data/earth/states.json')['rows']}
countries = read('data/earth/nations.json')['rows']
base = {r['properties']['id']:shape(r['geometry']) for r in read('maps/earth.geojson')['features']}
families = {}
for group in ('can','rus sib','chn xin man canx','ind hyd myso awd raj pun','pak snd','deu bav sax han bad wur hes hol','pol gal pos','ukr lvv','rou tra mol','ita sic sar venx tus','zaf zul','nga oyo','dza alg','fra guf occ','bra amz','gbr sco','jpn kyu'):
    families[group[:3]]=group.split()
groups=defaultdict(list)
for f in read(src/'admin.json')['features']:
    if not f['geometry']: continue
    p=f['properties']
    g=make_valid(shape(f['geometry']))
    if not g.area: continue
    if g.geom_type=='GeometryCollection': g=union_all(polygons(g))
    a=p['adm0_a3'].lower()
    name=p['name'] if a=='usa' else p.get('name_en') or p['name'] or a.upper()
    if a=='deu' and 'Baden' in name:
        from shapely.geometry import Polygon
        mask=Polygon([(6,50),(8.8,50),(8.85,49),(8.45,48.5),(8.6,48),(9.3,47.75),(9.3,46),(6,46)])
        groups['bad'].append(('Baden',g.intersection(mask)))
        groups['wur'].append(('Württemberg',g.difference(mask)))
        continue
    if a=='ind' and name=='Karnataka':
        key='myso'
    elif a=='usa':
        key=next((key for key,codes in [('ala','AK'),('haw','HI'),('cal','CA NV UT AZ NM'),('tex','TX'),('ore','OR WA ID'),('mid','IN OH IL MI WI MN IA MO ND SD NE KS CO WY MT'),('sou','LA AR OK MS AL GA SC TN KY FL NC VA WV')] if p['postal'] in codes.split()),'usa')
    else:
        candidates=families.get(a,[a] if a in old else base.keys())
        pt=largest(g).representative_point()
        key=min(candidates,key=lambda k:base[k].distance(pt))
    groups[key].append((name,g))
for k in old:
    if not groups[k]:
        pool=[(base[k].distance(g.representative_point()),s,i) for s,v in groups.items() if len(v)>1 for i,(_,g) in enumerate(v)]
        dist,s,i=min(pool)
        print('Reassign',k,s,groups[s][i][0],dist)
        groups[k].append(groups[s].pop(i))

def merge(rows,n):
    # Prefer shared borders and compact unions. Islands join the nearest district.
    if n==1: return [(None,union_all([g for _,g in rows]))]
    items={i:(g.area,name,g) for i,(name,g) in enumerate(rows)}
    while len(items)>n:
        i=min(items,key=lambda j:items[j][2].area)
        a,name,g=items.pop(i)
        def cost(j):
            h=items[j][2]
            d=g.distance(h)
            return (d, -g.intersection(h).length/math.sqrt(h.area) if not d else 0)
        j=min(items,key=cost)
        b,other,h=items[j]
        items[j]=(max(a,b),name if a>b else other,g.union(h))
    return [(name,g) for _,name,g in items.values()]

cities=[]
for rec in records('populated_places_simple'):
    r=rec.record
    cities.append((r.pop_max or 0,r.name,Point(r.longitude,r.latitude)))
tree=STRtree([p for _,_,p in cities])
states=[]; geoms=[]; buildings=[]
def split(total,weights):
    raw=[total*w/sum(weights) for w in weights]
    counts=[int(x) for x in raw]
    for i in sorted(range(len(raw)),key=lambda i:counts[i]-raw[i])[:total-sum(counts)]: counts[i]+=1
    return counts
starts=read('data/earth/startBuildings.json')['rows']
targets=dict(usa=50,mid=50,sou=50,ore=50,cal=50,can=13,rus=32,sib=25,chn=28,ind=28,bra=22,aus=10,occ=12,fra=13,gbr=14,sco=5,jpn=15,esp=14,idn=18,mex=18)
capitals=dict(usa=(-77.03,38.9),gbr=(-.12,51.5),fra=(2.35,48.85),rus=(30.3,59.94),chn=(116.4,39.9),ind=(88.36,22.57),deu=(13.4,52.52),jpn=(139.7,35.7),bra=(-43.2,-22.91),mex=(-99.13,19.43),can=(-71.2,46.81))
def quota(k):
    s=old[k]
    return min(len(groups[k]),targets.get(k,max(1,min(18,round((s['pop']/960)**.72+(base[k].area/48)**.76)))))

for k,s in old.items():
    if k=='usa':
        dc=next(g for n,g in groups[k] if n=='District of Columbia')
        groups[k]=[(n,g.union(dc) if n=='Maryland' else g) for n,g in groups[k] if n!='District of Columbia']
    regions=merge(groups[k],quota(k))
    center=Point(capitals.get(k,(s['x'],-s['y'])))
    regions.sort(key=lambda pair:pair[1].distance(center))
    weights=[max(.002,g.area*math.cos(math.radians(g.centroid.y)))**.56 for _,g in regions]
    pops=split(round(s['pop']*1000),weights)
    slots={key:split(total,weights) for key,total in s['slots'].items()}
    for i,(name,g) in enumerate(regions):
        parts=sorted(polygons(g),key=lambda p:-p.area)
        rings=[[[round(x,4),round(-y,4)] for x,y in r.coords] for part in parts for r in (part.exterior,*part.interiors)]
        pts=sorted([cities[j] for j in tree.query(g,predicate='contains')],key=lambda c:-c[0])
        pt=pts[0][2] if pts else parts[0].representative_point()
        if k in capitals and not i and g.contains(center):
            pt=center
        if name=='Maryland': name='Maryland and the District'
        town=pts[0][1] if pts else None
        if k in capitals and not i:
            town=dict(usa='Washington',gbr='London',fra='Paris',rus='St Petersburg',chn='Beijing',ind='Calcutta',deu='Berlin',jpn='Edo',bra='Rio de Janeiro',mex='Mexico City',can='Quebec')[k]
        capital=s['capital'] and i==0
        states.append(dict(s,id=k if not i else f'{k}_{i}',parent=k,num=len(states),name=name or s['name'],capital=capital,
            kind='capital' if capital else 'rural',pop=pops[i]/1000,hhCash=pops[i]*.0015,x=pt.x,y=-pt.y,
            town=town,poly=rings[0],rings=rings,slots={key:v[i] for key,v in slots.items()},
            deposits=s['deposits'] if not i else []))
        geoms.append(g)
print('Merged',flush=True)

legs=[]
graph=STRtree(geoms)
for i,g in enumerate(geoms):
    a=states[i]
    shared=0
    neighbours=[]
    for j in sorted(graph.query(g,predicate='intersects')):
        if j==i: continue
        border=g.intersection(geoms[j]).length
        shared+=border
        if border: neighbours.append(geoms[j])
        if j<i or border<.001: continue
        b=states[j]
        rough=max([a,b],key=lambda x:x['roadFactor'])
        length=math.hypot(a['x']-b['x'],a['y']-b['y'])
        legs.append({'id':a['id']+'-'+b['id'],'from':a['id'],'to':b['id'],'pass':False,'railLevels':0,
                     'length':max(.5,round(length/4,2)),**{f:rough[f] for f in ('terrain','railFactor','roadFactor')}})
    coastal=g.length-shared>.015
    if coastal:
        shore=g.boundary
        for other in neighbours: shore=shore.difference(other)
        if not shore.is_empty:
            p=nearest_points(shore,Point(a['x'],-a['y']))[0]
            a['dock']=[round(p.x,5),round(-p.y,5)]
    a.update(coast='long' if coastal else None,harbour=int(coastal),seaZone=f"ocean{int((a['x']+180)//60)}" if coastal else None)

for n in countries:
    rows=[s for s in states if s['nation']==n['id']]
    n['stateCount']=len(rows)
    shores=[s for s in rows if s['harbour']]
    for s in rows: s['slots']['fish']=0
    fish=sum(s['slots']['fish'] for s in old.values() if s['nation']==n['id'])
    if fish and not shores: print('no coastline',n['id'])
    for b in starts:
        k=b['state']
        if old[k]['nation']!=n['id']: continue
        here=[s for s in rows if s['parent']==k]
        t=b['type']
        if t in ('port','fishery'):
            here=[s for s in here if s['harbour']] or shores
        if t in ('ironmine','coalmine','government_offices','construction'): here=here[:1]
        if not here: raise ValueError(b)
        for s,v in zip(here,split(b['levels'],[s['pop'] for s in here])):
            if not v: continue
            if t=='fishery':
                s['slots']['fish']+=v
                fish-=v
            bid=s['id']+':'+t
            prev=next((o for o in buildings if o['id']==bid),None)
            if prev:
                v+=prev['levels']
                buildings.remove(prev)
            buildings.append(dict(b,id=bid,state=s['id'],levels=v,foundingLevels=v,cash=v*40))
    if fish:
        for s,v in zip(shores,split(fish,[s['pop'] for s in shores])): s['slots']['fish']+=v

tables=dict(states=states,nations=countries,legs=legs,startBuildings=buildings)
for k,rows in tables.items():
    save(k,dict(table=k,rows=rows,schemaVersion=1))
save('manifest',dict(schemaVersion=1,generatedBy='tools/earth-atlas.py',name='Real Earth · 1836',tables=list(tables)))
runpy.run_path('tools/custom-map.py')['registry_maps']()
print({k:len(v) for k,v in tables.items()})
water=[]
for theme in ('rivers_lake_centerlines','lakes'):
    for rec in records(theme):
        if theme=='lakes' and (rec.record.year or 0)>1836: continue
        for part in get_parts(shape(rec.shape.__geo_interface__).simplify(.012)):
            if part.geom_type not in ('LineString','Polygon'): continue
            lake=part.geom_type=='Polygon'
            pts=[[round(x,4),round(-y,4)] for x,y in (part.exterior if lake else part).coords]
            water.append([int(lake),rec.record.scalerank,pts])
save('water',water)
# Terrarium metres to square-root encoded height. Reproject to geographic coordinates.
z=np.empty((4096,4096),dtype=np.float32)
for i in range(16):
    for j in range(16):
        im=np.asarray(Image.open(src/f'{i}-{j}.png'),dtype=np.float32)
        z[j*256:(j+1)*256,i*256:(i+1)*256]=im[:,:,0]*256+im[:,:,1]-32768
lat=np.radians(np.linspace(85,-85,1934))
idx=((1-np.arcsinh(np.tan(lat))/math.pi)*2048).astype(int)
Image.fromarray(np.minimum(255,np.sqrt(z[idx].clip(0))*2.8).astype('uint8')).save(dest/'relief.png')

# Pigment wash and physical relief. Tileable detail is added by the camera.
from scipy.ndimage import gaussian_filter
elev=z[idx].clip(0)
dy,dx=np.gradient(gaussian_filter(elev,.65))
shade=np.clip((dy+dx)/590,-.46,.4)
rng=np.random.default_rng(1836)
y,x=np.ogrid[85:-85:1934j,-180:180:4096j]
def cloud(size):
    return np.asarray(Image.fromarray(rng.standard_normal((size,2*size)).astype('f')).resize((4096,1934),Image.Resampling.BICUBIC))
grain=cloud(86)*.045+cloud(270)*.035+cloud(920)*.035+cloud(1934)*.028
dry=((x>-18)&(x<58)&(y>13)&(y<34) | (x>55)&(x<112)&(y>35)&(y<49) | (x>115)&(x<145)&(y<-18)&(y>-32) | (x>-118)&(x<-103)&(y>24)&(y<41) | (x>12)&(x<25)&(y<-18)&(y>-31))
def mix(a,b,f):
    return a+(np.asarray(b)-a)*np.clip(f,0,1)[:,:,None]
rgb=mix(np.array([58,99,66]),[135,147,89],.6+grain*3-.44*np.cos(y*.15))
rgb=mix(rgb,[211,172,116],gaussian_filter(dry.astype('f'),20)+grain)
rgb=mix(rgb,[135,122,103],(elev-900)/2000+grain)
rgb=mix(rgb,[238,242,231],(elev+np.abs(y)**2*.77-3850)/900+grain)
for name,img in [('land',rgb*(1+shade+grain)[:,:,None]),('wash',np.repeat(((.91+shade*.49+grain*.55)*255)[:,:,None],3,axis=2))]:
    Image.fromarray(img.clip(0,255).astype('uint8')).save(dest/(name+'.webp'),quality=85)
