"""Build the editable scenario from Natural Earth and OWID. See maps/earth.md."""
import csv
import json
import sys
from shapely.geometry import shape, box, mapping, Polygon

from pathlib import Path

src = Path(sys.argv[1])
features = json.loads((src/'world.json').read_text(encoding='utf8'))['features']
pop = {code:int(p) for _,code,y,p in csv.reader((src/'pop.csv').open(encoding='utf8')) if y=='1836'}
# Regions missing from the country series. Split shared estimates before allocating territories.
pop.update(IRL=8000000, GRL=8000, FLK=150, PRI=350000, SAH=30000, NCL=45000,
           PSX=200000, CYN=35000, SOL=180000, KOS=300000, SDS=1000000)
for a,b in [('GBR','IRL'),('SDN','SDS'),('SOM','SOL'),('CYP','CYN')]:
    pop[a] -= pop[b]
regions = {}
for f in features:
    p = f['properties']
    k = p['ADM0_A3']
    if k in ('ATA','ATF'): continue
    regions[k] = [p['ADMIN'],pop[k],shape(f['geometry']).buffer(0)]

# Masks approximate historical frontiers. Fractions refer to residents, not area.
def split(key, new, name, fraction, mask):
    _, count, geom = regions[key]
    part = geom.intersection(mask)
    assert part.area and geom.area > part.area and new not in regions
    n = round(count*fraction)
    regions[new] = [name,n,part]
    regions[key][1:] = [count-n,geom.difference(mask)]

split('USA','ALA','Alaska',.003,box(-180,51,-129,75))
split('USA','HAW','Hawaii',.007,box(-165,15,-150,25))
split('USA','CAL','Alta California',.012,Polygon([(-130,42),(-111,42),(-109,37),(-103,37),(-106,25),(-130,25)]))
split('USA','TEX','Texas',.003,Polygon([(-106,25),(-103,36.5),(-100,36.5),(-100,34),(-94,33.5),(-93.6,25)]))
split('USA','ORE','Oregon Country',.006,box(-130,42,-112,50))
split('USA','SOU','American South',.36,box(-110,20,-70,37))
split('USA','MID','Midwest',.21,box(-112,37,-82,50))
split('RUS','SIB','Siberia',.09,box(60,35,180,80))
split('CHN','XIN','Xinjiang and Tibet',.015,box(65,22,98,55))
split('CHN','MAN','Manchuria',.04,box(119,40,140,55))
split('CHN','CANX','Southern China',.38,box(98,15,125,30))
split('IND','HYD','Hyderabad',.065,box(75,16,81,20))
split('IND','MYSO','Mysore',.025,box(75,11.5,78,15))
split('IND','AWD','Awadh',.045,box(79,25,83,28.5))
split('IND','RAJ','Rajputana',.05,box(69,23,76,29))
split('IND','PUN','Punjab',.025,box(73,29,77,37))
split('PAK','SND','Sindh',.22,box(64,22,72,28))
split('DEU','BAV','Bavaria',.15,box(10,46,14,50.3))
split('DEU','SAX','Saxony',.06,box(12,50,16,51.5))
split('DEU','HAN','Hanover',.06,box(7,51.8,11,54))
split('DEU','BAD','Baden',.04,box(7,47,8.8,49.6))
split('DEU','WUR','Württemberg',.055,box(8.8,47,10,49.6))
split('DEU','HES','Hesse',.04,box(8,49.6,10,51.8))
split('DEU','HOL','Schleswig-Holstein',.03,box(8,53.6,11,56))
split('POL','POS','Posen and Silesia',.41,Polygon([(13,49),(19,49),(19,53),(24,53.5),(24,56),(13,56)]))
split('POL','GAL','Galicia',.2,box(18,48,25,50.6))
split('UKR','LVV','Eastern Galicia',.14,box(21,46,26,51))
split('ROU','TRA','Transylvania',.4,box(19,45.5,26,49))
split('ROU','MOL','Moldavia',.35,box(26,45.5,29,49))
split('ITA','SIC','Two Sicilies',.33,Polygon([(13.5,42.8),(12.9,41.3),(11,40),(11,35),(20,35),(20,43)]))
split('ITA','SAR','Sardinia-Piedmont',.22,box(6,38,9.4,47))
split('ITA','VENX','Lombardy-Venetia',.28,box(9.4,44.7,15,48))
split('ITA','TUS','Tuscany',.4,box(9.4,42.4,11.9,44.7))
split('ZAF','ZUL','Zulu Kingdom',.2,box(29,-30,33,-26))
split('NGA','OYO','Oyo',.22,box(2,5,6,9))
split('DZA','ALG','French Algeria',.18,box(-2,35,8,38))
split('FRA','GUF','French Guiana',.001,box(-60,0,-45,9))
split('BRA','AMZ','Amazonia',.09,box(-75,-11,-47,6))
split('GBR','SCO','Scotland',.135,box(-10,55,0,61))
split('FRA','OCC','Southern France',.35,box(-6,41,11,46))
split('JPN','KYU','Southern Japan',.24,box(125,25,134,35))
regions['HAW'][1] = 108000

groups = {
'United Kingdom':'GBR SCO IRL', 'British North America':'CAN', 'British West Indies':'JAM BHS TTO BLZ',
'Russian Empire':'RUS SIB ALA FIN EST LVA LTU BLR UKR MDA ARM GEO AZE KAZ POL',
'United States':'USA MID SOU ORE', 'Mexico':'MEX CAL TEX', 'Haiti':'HTI DOM',
'New Granada':'COL PAN', 'Federal Republic of Central America':'GTM HND NIC CRI SLV',
'Brazil':'BRA AMZ', 'Argentina':'ARG', 'Falkland Islands':'FLK',
'France':'FRA OCC GUF ALG', 'Prussia':'DEU POS', 'Austria':'AUT HUN HRV SVN CZE SVK TRA GAL LVV VENX',
'Denmark':'DNK HOL ISL GRL', 'Sweden–Norway':'SWE NOR', 'Wallachia':'ROU',
'Ottoman Empire':'TUR IRQ ALB BGR BIH MKD KOS LBY CYP CYN KWT', 'Egypt':'EGY SDN SYR LBN PSX ISR JOR',
'Papal States':'ITA', 'Spain':'ESP CUB PRI PHL', 'Portugal':'PRT AGO MOZ GNB TLS',
'Netherlands':'NLD SUR', 'Dutch East Indies':'IDN', 'Qing Empire':'CHN XIN MAN CANX MNG TWN',
'Joseon':'KOR PRK', 'Japan':'JPN KYU', 'British East India Company':'IND BGD',
'Sikh Empire':'PAK PUN', 'Persia':'IRN', 'Siam':'THA LAO', 'Dai Nam':'VNM',
'Burma':'MMR', 'Nejd':'SAU', 'Oman':'OMN TZA', 'Emirate of Bukhara':'UZB TJK',
'Kokand':'KGZ', 'Khiva':'TKM', 'Ceylon':'LKA', 'Malay Sultanates':'MYS',
'Cape Colony':'ZAF', 'Sokoto Caliphate':'NGA NER', 'Bornu':'TCD', 'Ashanti':'GHA',
'Buganda':'UGA', 'Merina Kingdom':'MDG', 'Ethiopia':'ETH ERI', 'Darfur and Upper Nile':'SDS',
'Trucial Sheikhdoms':'ARE','British Guiana':'GUY','Basutoland':'LSO','Tswana States':'BWA','Swazi Kingdom':'SWZ','Maravi':'MWI','Emirate of Abdelkader':'DZA','Wadai':'CAF', 'Lunda':'COD', 'Kongo':'COG', 'Lozi':'ZMB', 'Ndebele':'ZWE',
'Massina':'MLI', 'Mossi Kingdoms':'BFA', 'Dahomey':'BEN',
'Australian Colonies':'AUS', 'Māori Tribes':'NZL', 'Hawaiian Kingdom':'HAW'}
owner = {k:ids.split()[0] for ids in groups.values() for k in ids.split()}
names = {ids.split()[0]:n for n,ids in groups.items()}
assert not owner.keys()-regions.keys(), owner.keys()-regions.keys()
profiles = ['GBR BEL','FRA DEU AUT BAV SAX WUR CHE SWE BAD HAN HES','NLD DNK PRT ESP SAR',
            'USA','BRA ARG CHL COL MEX GTM URY PRY VEN PER BOL ECU HTI','RUS TUR JPN ITA SIC TUS GRC ROU MOL SRB',
            'CHN IND PAK IRN KOR EGY IDN VNM THA MMR','CAN AUS ZAF']
countries = {}
out = []
state_names = dict(GBR='England and Wales',USA='Northeastern United States',IND='Company India',
        TZA='Zanzibar Coast',CHN='North China',RUS='European Russia',FRA='Northern France',
        DEU='Brandenburg and Rhineland',ITA='Papal States',KOR='Southern Joseon',PRK='Northern Joseon',
        ISR='Coastal Palestine',PSX='Judean Hills',JOR='Transjordan',PAK='Indus Valley',BGD='Bengal',
        DOM='Eastern Hispaniola',CYN='Northern Cyprus',BLZ='British Honduras',TUR='Anatolia',
        UKR='Ukraine',MDA='Bessarabia',SVK='Upper Hungary',CZE='Bohemia and Moravia',MKD='Macedonia',
        POL='Congress Poland',GNB='Portuguese Guinea',TLS='Portuguese Timor',
        SUR='Dutch Guiana',JPN='Honshu and Hokkaido',KAZ='Kazakh Steppe',TJK='Pamir',TWN='Formosa')
for k,(name,count,g) in regions.items():
    n = owner.get(k,k)
    if n == k:
        tier = next((i for i,ids in enumerate(profiles) if k in ids.split()),8)
        countries[k.lower()] = dict(name=names.get(n,name),profile=[8,3,1,5,6,2,4,5,2][tier],
            literacy=[.53,.41,.35,.55,.13,.16,.1,.24,.06][tier], industry=[5,3,3,4,1,2,1,2,.5][tier],
            republic=k in 'USA ARG CHL COL MEX GTM URY PRY VEN PER BOL ECU HTI CHE LBR'.split(),
            minerals=k in 'GBR FRA DEU AUT BEL RUS CHN IND JPN USA SWE ESP CAN MEX BRA AUS ZAF'.split())
    terrain = ('Highlands' if k in 'NPL BTN TJK CHE AUT BOL PER ETH AFG KGZ XIN ARM GEO CHL TRA'.split()
               else 'Forest' if k in 'CAN SIB FIN SWE AMZ COD GAB PNG GUY SUR GUF IDN'.split()
               else 'Steppe' if k in 'KAZ MNG UZB TKM SAU SAH DZA LBY'.split() else 'Plains')
    props = dict(id=k.lower(),name=state_names.get(k,names.get(n,name) if k==n else name),
                 nation=n.lower(),population=count,terrain=terrain)
    if k in 'KAZ TKM AZE CHE AUT SVK MNG SRB LSO SWZ NPL BOL HYD MYSO AWD RAJ PUN BAV BAD WUR GAL TRA'.split():
        props['coast'] = False
    out.append(dict(type='Feature',properties=props,geometry=mapping(g.buffer(0))))
Path('maps/earth.geojson').write_text(json.dumps(dict(type='FeatureCollection',name='Real Earth',countries=countries,
    features=out),separators=(',',':'),ensure_ascii=False),encoding='utf8')
