"""Compile a GeoJSON scenario to a standalone Ledger map. See maps/earth.md."""
import json
import math
import re
import sys
import subprocess
from itertools import combinations
from pathlib import Path
from shapely import get_parts, union_all
from shapely.geometry import shape

def read(path):
    return json.loads(Path(path).read_text(encoding='utf8'))

def compile_map(source, key):
    if not re.fullmatch('[a-z][a-z0-9_-]*',key) or key in ('aurelith','tutorial','tables'):
        raise ValueError('Choose a new lowercase map id')
    dest = Path('data')/key
    if dest.exists() and (dest.is_symlink() or read(dest/'manifest.json').get('generatedBy') != 'tools/custom-map.py'):
        raise ValueError('Destination belongs to another generator')
    spec = read(source)
    countries = spec['countries']
    profiles = read('data/aurelith/nations.json')['rows']
    law_groups = {r['id']:r['group'] for r in read('data/tables/laws.json')['rows']}
    types = {r['id'] for r in read('data/tables/buildings.json')['rows']}
    states, nations, legs, buildings = [], [], [], []
    geoms = {}
    for f in spec['features']:
        p = f['properties']
        sid = p['id']
        g = shape(f['geometry'])
        if sid in geoms or not g.is_valid or g.area <= 0 or p['population'] <= 0:
            raise ValueError(sid)
        geoms[sid] = g
    land = union_all(list(geoms.values()))
    if sum(g.area for g in geoms.values())-land.area > .001:
        raise ValueError('Overlapping states')
    factors = {'Highlands':(2.5,3),'Forest':(1.3,1.3),'Steppe':(1.2,1.2),'Plains':(1,1)}
    terrain = {f['properties']['id']:f['properties'].get('terrain','Plains') for f in spec['features']}
    for f in spec['features']:
        p = f['properties']
        sid, n, pop = p['id'],p['nation'],p['population']/1000
        c = countries[n]
        parts = sorted((g for g in get_parts(geoms[sid]) if g.area),key=lambda g:-g.area)
        pt = parts[0].representative_point()
        rings = [[[round(x,4),round(-y,4)] for x,y in r.coords]
                 for g in parts for r in [g.exterior,*g.interiors]]
        coast = p.get('coast',geoms[sid].boundary.intersection(land.boundary).length > .01)
        capital = sid == c.get('capital',n)
        tropical = abs(pt.y) < 29
        warm = abs(pt.y) < 40
        mineral = p.get('minerals',c.get('minerals',False) and capital)
        level = pop/1000
        industry = c['industry']
        shares = {'hands':.016,'farmers':.006,'servants':.003,'gentry':.005,'proprietors':.002,
                  'operatives':.005*industry,'mechanics':.002*industry,'bookkeepers':.002*industry,
                  'professionals':.001*industry,'merchants':.004,'bureaucrats':.002,'clergymen':.002,'officers':.001}
        shares['cottagers'] = 1-sum(shares.values())
        if not 0 < industry <= 10 or not 0 <= c['literacy'] <= 1: raise ValueError(n)
        states.append(dict(id=sid,num=len(states),name=p['name'],nation=n,capital=capital,
            kind='capital' if capital else 'rural',pop=pop,hhCash=pop*1.5,profShares=shares,
            x=pt.x,y=-pt.y,poly=rings[0],rings=rings,terrain=p.get('terrain','Plains'),
            roadFactor=factors[terrain[sid]][0],railFactor=factors[terrain[sid]][1],fertility=1,
            climate='Subtropical humid' if tropical else 'Warm dry' if warm else 'Cold north' if abs(pt.y)>56 else 'Temperate',
            risks=dict(flood=1,drought=int(warm),frost=int(not warm)),
            harbour=int(coast),coast='long' if coast else None,seaZone=f'ocean{int((pt.x+180)//60)}' if coast else None,
            slots=dict(arable=math.ceil(6870*level),forest=1000,fish=math.ceil(6+2*level) if coast else 0),
            crops=['pasture']+(['cotton','sugar','tea','coffee','silk','tobacco'] if tropical else ['cotton','vine','tobacco'] if warm else []),
            deposits=[dict(good=k,known=1000,total=1000,kind='seam',reserve=30000000) for k in ('coal','iron')] if mineral else []))
        rates = dict(farm=2,stock=.8,timbercamp=.5,government_offices=.3,construction=.15,
                     furniture=.12,garment=.23,brewery=.15,pottery=.15)
        if coast: rates.update(port=.22,fishery=.4)
        if mineral: rates.update(ironmine=.16,coalmine=.22)
        if industry >= 2: rates.update(toolworks=.16,papermill=.12,glasshouse=.07)
        if industry >= 3: rates.update(steelworks=.08,machineworks=.04)
        if warm: rates.update(cottonp=.2)
        if tropical: rates.update(sugarp=.15)
        amounts = {k:min(950,round(rate*level*industry)) for k,rate in rates.items()}
        for k in ['farm']+(['port'] if coast else [])+(['government_offices','construction'] if capital else []):
            amounts[k] = max(1,amounts[k])
        if coast: amounts['fishery'] = min(amounts['fishery'],states[-1]['slots']['fish'])
        amounts.update(p.get('buildings',{}))
        for k,v in amounts.items():
            if k not in types or not isinstance(v,int) or v<0: raise ValueError((sid,k,v))
            if v: buildings.append(dict(id=f'{sid}:{k}',state=sid,type=k,levels=v,foundingLevels=v,cash=v*40))
    for n,c in sorted(countries.items(),key=lambda item:item[1]['name']):
        rows = [s for s in states if s['nation']==n]
        cap, = [s for s in rows if s['capital']]
        base = profiles[c['profile']]
        laws = base['laws'].copy()
        republic = c.get('republic',False)
        if republic or c['industry']>=3: laws['franchise']='franchise.property_franchise'
        if c['industry']>=3:
            laws.update(land_reform='land_reform.tenant_farmers',economic_system='economic_system.mixed_economy')
        for law in c.get('laws',[]): laws[law_groups[law]]=law
        pop = sum(s['pop'] for s in rows)
        nations.append(dict(id=n,num=len(nations),name=c['name'],pop=pop,capital=cap['id'],stateCount=len(rows),
            governance=c.get('governance','presidential_republic' if republic else 'monarchy'),
            literacy=c['literacy'],archetype=base['archetype'],techs=c.get('techs',base['techs']),
            colour=f'hsl({(len(nations)*137.508)%360:.1f},42%,58%)',currency=c.get('currency',n),rate=1,par0=1,goldPar=1,treasury=pop*.6,treasuryGbp=pop*.6,
            ownersCash=pop*.4,playable=True,laws=laws,monetaryStandard=laws['monetary_standard'],
            economicSystem=laws['economic_system'],tariff=laws['tariff'],banking=laws['banking']))
    if key == 'earth':
        # Use the same wage bill as the map converter, without changing household or treasury balances.
        people = [dict(nation=s['nation'], people={p:s['pop']*f for p,f in s['profShares'].items()}) for s in states]
        script = '''
import { readFileSync } from 'node:fs';
import { convertSeedMoney } from './tools/map-convert.js';
const [states, nations] = JSON.parse(readFileSync(0, 'utf8'));
const { rows } = JSON.parse(readFileSync('data/tables/professions.json', 'utf8'));
const seeds = convertSeedMoney(states, nations, rows);
console.log(JSON.stringify(Object.fromEntries(seeds.filter(s => s.nation).map(s => [s.nation, s.ownersCash]))));
'''
        pools = json.loads(subprocess.check_output(['node','--input-type=module','-e',script],
            input=json.dumps([people,nations]).encode()))
        for n in nations:
            n['ownersCash'] = pools[n['id']]
    for (a,g),(b,h) in combinations(geoms.items(),2):
        if g.intersects(h) and g.intersection(h).length > .001:
            kind = max([terrain[a],terrain[b]],key=factors.get)
            legs.append({'id':a+'-'+b,'from':a,'to':b,'terrain':kind,'roadFactor':factors[kind][0],'railFactor':factors[kind][1],
                         'pass':False,'length':max(.5,round(g.centroid.distance(h.centroid)/4,2)),'railLevels':0})
    dest.mkdir(exist_ok=True)
    tables = dict(nations=nations,states=states,legs=legs,startBuildings=buildings)
    for table,rows in tables.items():
        data = dict(schemaVersion=1,table=table,rows=rows)
        (dest/(table+'.json')).write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    (dest/'manifest.json').write_text(json.dumps(dict(schemaVersion=1,generatedBy='tools/custom-map.py',name=spec['name'],tables=list(tables))))
    registry_maps()
    print({k:len(v) for k,v in tables.items()})

def registry_maps():
    registry = Path('data/custom-maps.js')
    maps = []
    for path in sorted(Path('data').glob('*/manifest.json')):
        if read(path).get('generatedBy') in ('tools/custom-map.py','tools/earth-atlas.py'):
            name = path.parent.name
            maps.append(dict(id=name,name=read(path).get('name',name),tables='data/tables/',map=f'data/{name}/'))
    registry.write_bytes(('// Generated by tools/custom-map.py\nexport const customMaps = '+json.dumps(maps,indent=2)+';\n').encode())

if __name__=='__main__':
    compile_map(*sys.argv[1:])
