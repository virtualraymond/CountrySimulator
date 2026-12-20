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

## Real Earth · 1836

New games use the expanded Earth choice. The legacy Earth choice still reads its original tables. The two sets of state IDs and hashes are separate. Both use the Earth camera. Scroll or pinch to zoom, drag the land or sea to pan, and click to inspect a state. Town frames the selected settlement or the player capital. The 3D button toggles terrain rendering. In expanded Earth, select Indiana and use Town to see the Indianapolis prototype or Street to inspect three houses southwest of the square. These views illustrate the same state. The individual addresses, shopfronts, landscaped square and chapel are decorative. The local indy-block.png material sheet contains generated brick, slate, clapboard and paving textures for the block and nearby houses. The local indy-surfaces.png sheet adds grass, dirt, stone and wood. The camera and lighting operate on geometry. The detailed block loads on approach. A smaller instanced version covers distant views and failed model loads.

To regenerate the street in the game folder, run Blender 5.3 with `--background --factory-startup --python-exit-code 1 --python tools/earth-street.py`. Append `-- PATH_TO_BLEND` for an editable scene. The script writes `data/earth1836/indy.glb` in metres, with vertex colors and baked contact shading. The renderer applies the two material sheets to Masonry and Surfaces and draws alpha-tested leaves on Foliage. The editable Blender file contains the geometry and baked vertex colors. The game does not require Blender.

This scenario uses contemporary geographic boundaries as building blocks for approximate 1836 regions. It inherits the legacy country groupings. Names and settlement locations can reflect later geography. Population weights use the area of each district adjusted for latitude. Buildings use integer allocations, ports require coasts, mines stay with their deposits, and the national endowments come from legacy Earth. Roads illustrate connections between centres. Building clusters represent state totals. The industry and terrain art carries no independent simulation effects.

### Regeneration

Use a separate source directory. Install Shapely 2.2, pyshp 3.2, NumPy, SciPy and Pillow. Start with the existing generated legacy map. The expanded generator reads its opening tables and the legacy input GeoJSON.

- Download the Natural Earth 1:10m [administrative divisions](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-1-states-provinces/), populated places simple, rivers and lake centerlines, and lakes. Keep the last three in their original ZIPs. Unpack the administrative shapefile into adm.
- Run the following command from the source directory using Mapshaper 0.8.24. Simplification operates on shared boundaries.
- Save all 256 zoom 4 [Terrarium terrain tiles](https://registry.opendata.aws/terrain-tiles/) as X-Y.png, with X and Y each from 0 through 15. The source URL pattern is `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/4/X/Y.png`.
- For the streamed 16,384 × 7,736 relief layer, also cache zoom 6 tiles under SOURCE_DIRECTORY/z6 with X and Y from 0 through 63. Run `python tools/earth-atlas.py SOURCE_DIRECTORY --detail` to rebuild just the 128 local elevation sheets.
- From game run `python tools/earth-atlas.py SOURCE_DIRECTORY` then `node --test tests/earth.test.js tests/earth-atlas.test.js`. Check the generated totals before shipping.

```powershell
mapshaper adm/ne_10m_admin_1_states_provinces.shp -filter "adm0_a3!='ATA'" -filter-fields adm0_a3,name,name_en,postal -clean -simplify 12% keep-shapes -o format=geojson precision=0.0001 admin.json
```

Terrain imagery is shaded from reprojected elevations. Credit Mapzen terrain tiles and their [source providers and notices](https://github.com/tilezen/joerd/blob/master/docs/attribution.md), including USGS GMTED2010, SRTM and 3DEP, and NOAA NCEI. Natural Earth supplies the public domain vectors. No live map service is required.

## Camera verification

### Unity standalone replay

In PowerShell from game, run `Unity/EarthChecks/Replay/build.ps1 -Output NEW_SCRATCH_DIRECTORY` with Unity 6000.7.1f1. This builds a separate map-only Windows player. The builder writes a scene only in the new scratch project. The campaign needs no replay components. Indianapolis geometry and materials are prepared during Real Earth initialization to keep the first approach free of synchronous model construction.

Set LEDGER_MAP to the absolute data/earth1836 directory, LEDGER_TRACE to the frames.json from the browser trace below, and LEDGER_TIMINGS to a fresh output CSV. Start Replay/Replay.exe from the scratch directory with `-force-d3d11 -screen-fullscreen 0 -screen-width 3840 -screen-height 2160 -logFile LOG_PATH`. Verify the actual output dimensions in the log. Run `python Unity/EarthChecks/Replay/report.py CSV_PATH` after exit. The driver dispatches recorded pointer and wheel events to EarthInput through UI Toolkit. It projects the Indiana anchor for the player viewport at the first inward Indiana wheel event and increases regional inward travel by nine percent to cross the fine zoom band. Set LEDGER_RAW=1 to keep the original normalized coordinates and wheel travel instead. Neither mode sets camera poses.

For a separate recording set LEDGER_RECORD to a new directory. The standalone player explicitly renders the camera to a screen-sized texture even when Windows hides the window. Camera readback writes numbered JPEGs by elapsed time at up to 30 Hz. A gap means the update missed that time slot. Encode the 17-second capture with `python Unity/EarthChecks/Replay/movie.py FRAME_DIRECTORY OUTPUT.mp4 FFMPEG_EXE`. Missing slots hold the prior frame. Never mix recording runs with timing samples. The CSV measures updates, dispatch, camera advancement and draw preparation. Unity timing samples can be delayed or repeated. Zero GPU samples mean unavailable. These counters cannot establish presentation rate, GPU throughput or desktop input latency.

For the separate synthetic stress check generate a new input file with `python Unity/EarthChecks/Replay/stress.py NEW_TRACE.json`. Use that file as LEDGER_TRACE, set LEDGER_RAW=1 and unset LEDGER_RECORD. At 3840 × 2160, `python Unity/EarthChecks/Replay/stress.py RESULTS.csv` checks the 30-second reversal and 60-second eastward drag phases separately, including travel through longitude wrap and cache occupancy. Use fresh output names for repeat runs.

### Browser trace source

Run the local server on port 8790. With Playwright available to Node, run `node tools/earth-benchmark.mjs OUTPUT_DIR 3840 trace` from the game folder. Set EARTH_BROWSER for a particular Chromium executable or EARTH_PORT to change ports. A separate run with `video` instead of `trace` records a WebM including startup. Video capture can change timing. Use a new output directory for each run. Frame traces include idle periods and UI updates. Chromium display events measure compositor output, not unique terrain frames. A missing measurement is null.

Run `dotnet run --project Unity/EarthChecks -- OUTPUT_DIR/frames.json` to replay the same events on the C# camera. Omit the argument to run only coordinate tests. In the Unity project run the editor batch method `Ledger.RealEarth.Editor.ProjectionCheck.Run` to compare Unity viewport coordinates with the same perspective model. The standalone projection test does not exercise the campaign UI.

Unity 6000.7 on Windows uses the built-in render pipeline, Windows Imaging Component with WebP support, Image Conversion, UI Toolkit and the port’s Newtonsoft.Json package. Pass the existing expanded Earth data folder to EarthTerrain. Keep land.webp, wash.webp, relief.png, water.json and heights/*.png unchanged. EarthGeography consumes states in the simulation's row order. The state palette also takes the nation IDs in table order. Call Select with a row index or -1. SetOverlay takes one color per state or null to restore political mode.

For the editor screenshot check set LEDGER_MAP to the absolute data/earth1836 folder and LEDGER_OUTPUT to a writable scratch folder. Run the Unity editor in batch mode with D3D11 and `-executeMethod Ledger.RealEarth.Editor.MapCheck.Run -quit`. Use an isolated empty scene. The check verifies every state center, longitude wrapping and viewport coverage in the world, North America, Great Lakes, Indiana, Alps, Pacific and reset views. Startup and World align the projected northern and southern limits around the viewport centre. The atlas expands north-south spacing by latitude, blending back to the settlement grid between 8× and 64× zoom. The inverse transform drives clicks, zoom anchors and touch drags. An approved full height set needs a 16384-pixel texture limit. The smaller relief image covers hardware with a lower limit.

Near Indianapolis the renderer reads the approved indy.glb and the two original PNG sheets using the EarthBlock shader. The packed mesh reader checks the approved file digest before decoding. Review any replacement geometry and its export layout before updating that digest. EarthTerrain.Street is the block’s centre in geographic coordinates. Focus slightly north of the street to frame the rooftops. The surrounding procedural Indianapolis square, chapel, houses and woodland share the same street transform. IndianapolisTown batches the layout in three meshes and uses the opening population to choose the number of lots. The preview does not respond to later migration. The editor check also renders the town, square and street and runs the projection test. Set LEDGER_4K to 1 for 3840 by 2160 output. Setting LEDGER_CAPTURE to 1 writes a twelve-second sequence to the capture subfolder at 60 simulation steps per second. This is a fixed-step camera flight without campaign UI. Use live presentation measurements for frame rates.

### Optional elevation package

Use Python 3.11+ with NumPy and Pillow. From game, run the following commands with a source cache and a separate empty output directory under thread scratch. For a smaller test add --indiana to fetch and build. Only the world package can be installed.

```powershell
python Unity/EarthChecks/elevation.py fetch SOURCE
python Unity/EarthChecks/elevation.py build SOURCE --output PACKAGE
python Unity/EarthChecks/elevation.py verify PACKAGE
python Unity/EarthChecks/elevation.py install PACKAGE
```

The downloader reuses validated GeoTIFFs from [NOAA ETOPO 2022](https://doi.org/10.25921/fd45-gt74), 15 arc-second ice surface, CC0-1.0. The compiler needs about 15 GB of additional temporary working space for global.f32. Keep it out of the installation. Each compressed row contains a little-endian uint32 offset directory followed by individual raw DEFLATE streams. Each tile stores 257 by 257 signed 16-bit metre elevations plus a four-sample gutter on all sides. Tile rows increase southward from 85 degrees north. Two root tiles span the world. All levels use the same absolute sample locations on shared edges. Verification checks every tile, gutter, horizontal wrap and file hash before installation under %LOCALAPPDATA%/Ledger of Nations/Graphics/Earth/etopo2022-v1. The package is separate from game tables. On the physical map the shader uses negative depths for sea tint and masks river ribbons where they enter open water.

Unity opens the installed manifest without scanning all terrain at startup. Missing or incompatible packages keep the compact terrain. Two workers each request up to four tiles at a time and check each row hash on first use. A shared 384-slot cache holds regional level 6 and fine level 7. Each slot uses 265 × 265 signed metre samples on the CPU and a matching unsigned R16 layer on supported GPUs, about 51.4 MiB per copy at capacity. The surface fades from bundled relief through the regional parent to the fine grid. Missing neighbours and unavailable children blend into their parent along shared edges. The shader samples the same elevation gutter to light slopes. Unsupported texture arrays retain the CPU relief and bundled shading. It keeps ocean depths in the package but clamps the visible water surface to sea level.

For the worldwide private package, use NumPy 2 and Shapely 2 with `python Unity/EarthChecks/coast.py ARCHIVE SCRATCH_DIR` from game. The source is the [GSHHG 2.3.7 shapefile archive](https://www.soest.hawaii.edu/pwessel/gshhg/) by Wessel and Smith. Keep the archive notices beside the output. Set LEDGER_COAST to the output directory only in the test process and LEDGER_REQUIRE_COAST=1 to require the package in MapCheck or EarthReplay. Without LEDGER_COAST the renderer uses the original scenario shapes. The package is separate from the game and its campaign assets.

The offline compiler checks the archive digest, matches scenario lakes individually or by combined overlap, restores lake islands, simplifies to 0.00035 degrees and splits the vector lines at eighth-degree cells. It checks shared crossings before writing the grid. The shader reads each cell's corner parity, then follows a two-segment path to the sampled point. This is a physical-view mask only. Campaign ownership, outlines in political mode, selection polygons and economic tables remain unchanged. Detail near a corrected shore can differ from the clickable state. A package with the wrong length, digest or water source falls back to scenario water. Modern outlines do not reconstruct 1836 coastlines.

For the earlier two-region private shoreline study only, run `python Unity/EarthChecks/shore_preview.py ARCHIVE SCRATCH_DIR` with PyShp 3 and Shapely 2 and the [GSHHG 2.3.7 shapefile archive](https://www.soest.hawaii.edu/pwessel/gshhg/) from Wessel and Smith. Keep the original notices with the separate output. Set LEDGER_SHORE_PREVIEW to the resulting absolute preview.json path when running the regional editor check. It replaces the western Norway coastline inside the test area and matches existing Alpine lakes by overlap. Modern geometry is illustrative. The preview does not write state or water tables, and the campaign does not load the overlay.

For Unity editor checks, LEDGER_DETAIL overrides the package directory. LEDGER_REQUIRE_DETAIL=1 requires a successful Indianapolis detail read. To test corruption, use a disposable copy with terrain/7-34.bin damaged and LEDGER_BAD_ROW=1 instead. The test expects one failed row. Use a nonexistent LEDGER_DETAIL directory for the missing package test. With the worldwide package, set LEDGER_REGIONS=1 and LEDGER_4K=1 to exercise both grid levels across eight regions including the antimeridian. The check revisits the Alps after cache eviction and compares the rendered pixels. None of these flags is needed by the player.

For close views RegionMap clips state and lake rings to quarter-degree cells. The terrain shader evaluates polygon coverage and samples across shore pixels. The compact atlas retains a raster index. Pointer hover uses the same camera projection as selection, with separate colors for hover and selection. Camera pitch uses continuous slopes between zoom levels. The Indiana fields, groves and paths are illustrative and use the existing material sheets. They do not encode surveyed farm or road locations. The editor check includes the southern Lake Michigan shore and highlights Indiana during the flight. Incomplete height sheets fall back to relief.png.

Pass the active nation rows as the second argument to EarthGeography to enable national names. With only state rows it still labels states, towns and water. Country captions use [Playfair Display Regular 1.200](https://raw.githubusercontent.com/google/fonts/c778ad7561ec09bb553e6a6569d893b1cb52372f/ofl/playfairdisplay/PlayfairDisplay-Regular.ttf) from Google Fonts under the SIL Open Font License in Unity/Assets/RealEarth/PlayfairDisplay-OFL.txt. The country glyphs rotate along the local tangent of the fitted curve and open their spacing as the available span grows. State, town and water names use installed Georgia or the Unity runtime face. Both typefaces share the same collision checks. The country path solver works on the connected land in the water-cut political index, weighting area by proximity to the national seat. The labels follow the active scenario names, with a small set of display captions for the 1836 opening. New Guinea, Southwest Africa and East Africa are regional descriptions where the simulation groups multiple communities. The captions do not change state membership or imply precise period boundaries. They are not a timeline of later name changes.

Historical references for the opening captions include the [Austrian Empire](https://www.habsburger.net/en/events/foundation-empire-austria-1804), [Empire of Brazil](https://mapa.an.gov.br/index.php/assuntos/79-producao/80-cronologia/509-periodo-imperial-1822-a-1889), [Serbia](https://msp.gov.rs/en/ministry/history), [New Hebrides](https://www.loc.gov/item/2018693829/) and [Viet Nam](https://baotanglichsu.vn/VI/Articles/3096/14839/vua-minh-mang-va-viec-djat-quoc-hieu-djai-nam.html).

The atlas and physical surface crossfade independently of zoom. A wheel notch at 32× moves to 34.9× and back. The transition lasts about 133 ms into terrain or 67 ms into the atlas and can reverse before completion. EarthCamera.Advance updates the material even when the camera has finished moving. Set LEDGER_CAPTURE and LEDGER_WHEEL to 1 for a five-second replay of single wheel steps.

Use EarthCamera only on the Real Earth map. Bind EarthInput to the unobstructed map hit area and dispose it on exit. Call Advance with unscaled seconds, then EarthView.Apply and position geometry via EarthView.Local. Geography stores east and negative latitude. The adapter maps north to Unity's positive Z and uses the camera as local origin. The camera accepts a height sampler in degrees. The browser still uses orthographic projection, so the replay tests navigation invariants across engines.

The local WebGL module is a minified ESM bundle of Three.js 0.187.0 under the accompanying MIT license. To rebuild, export the identifiers used by earth-scene.js from three, re-export GLTFLoader from three/addons/loaders/GLTFLoader.js, and bundle that entry with esbuild 0.28.2 using `--bundle --format=esm --minify --outfile=ui/map/earth-engine.js`.
