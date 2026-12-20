# Custom maps and Real Earth

Run from the game folder with Python 3 and Shapely 2.2. Real Earth also uses Node.js for the investment pool. The game itself only reads the generated files.

```powershell
python tools/custom-map.py maps/earth.geojson earth
node --test tests/earth.test.js
```

For another map copy the GeoJSON file, change its name and geography, and pass a new lowercase ID as the second argument. The compiler writes data under that ID and refreshes the New Game list in data/custom-maps.js. Existing saves depend on the table hash, so give incompatible revisions new IDs.

## Input

Use a GeoJSON FeatureCollection with a display name and a countries object keyed by nation ID. Give every state a Polygon or MultiPolygon in longitude and latitude, a unique id, a name, a nation ID and a population in people. Coordinates run east and north. Split polygons crossing the date line at 180 degrees. Adjacent states must share edges. Optional state properties include terrain (Plains, Forest, Steppe or Highlands), coast, minerals and buildings (building ID to opening level count, zero to omit).

Each country needs a name, literacy fraction, industry multiplier above zero and up to ten, and a profile index into the nine playable Ledger nation templates for starting laws, technologies and archetype. Its capital defaults to the state with the same ID. Override capital, governance, currency, republic, minerals, techs or laws as needed. Each entry in laws replaces the law in its group. The generator reads existing content and never regenerates Aurelith.

## 1836 estimates

The checked-in geography uses [Natural Earth 1:110m borders](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_admin_0_countries.geojson) and [Our World in Data population estimates](https://ourworldindata.org/grapher/population) for 1836. Country series use later boundaries. Regional splits, missing populations, colonial groupings and frontiers are scenario estimates. Many small polities and islands are grouped or absent at this scale. Subjects play independently. State labels sometimes describe present-day regions.

To rebuild that input, put the Natural Earth GeoJSON in world.json and the OWID chart CSV in pop.csv in a separate source directory. Run `python tools/earth1836.py SOURCE_DIRECTORY` before compiling. This replaces maps/earth.geojson. Upstream revisions can change estimates.

This is a cold start. Real Earth gives owners six months of the estimated national wage bill at creation. The estimate counts half the population as workers, values peasants at the laborer wage and excludes proprietors and aristocrats. Small economies may still need to accumulate funds before financing a whole level. Population is converted to thousands, then allocated to professions. Industry and population set building levels. Resource deposits, latitude-based crops, terrain, starting cash, literacy and legal profiles are gameplay estimates. Maritime connections use Ledger's default zone travel. No economic settlement or long-run balance is implied.
