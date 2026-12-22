# Real Earth 1836 local preview

Run from the private game directory on Windows with Node 24, .NET 8 and a local Victoria 3 installation. Only the standalone generator reads installed history. Never commit its raw inputs, local output or generated player. Keep the installed game, ordinary campaigns and checked-in Earth data intact. Use fresh output directories. Follow STATUS for packaging, builds and game time.

## Generate and compare

~~~powershell
$tool = 'tools/earth-opening'
$root = Join-Path $env:TEMP ('Earth-' + [guid]::NewGuid())
New-Item -ItemType Directory $root
node "$tool/test.mjs"
node "$tool/generate.mjs" "$tool/mapping.csv" "$root/base"
node "$tool/generate.mjs" "$tool/mapping.csv" "$root/tuned" "$tool/example.json"
~~~

The default reader uses V3_DIR from tools/v3-pms.mjs. For another installation pass an override file containing {} and the absolute game/common directory as the fourth argument. Version comes from launcher/launcher-settings.json relative to the install. The parser covers vanilla 1.15.3 history. It records scripted exceptions and conditional DLC content separately. It does not interpret mods, DLC entitlements or scripted effects.

The editable CSV has one row per source and destination pair. Use STATE_REGION/OWNER, Earth state id, a positive integer weight and a reason. Avoid quoted CSV fields. Initial estimates use installed province pixel centroids projected to Earth polygons and nearest land, filtering minor overlaps. Targeted splits use existing relative local population. Borders, islands and colonial groupings are approximate. Weights only divide one source record among its destinations. Largest remainders, then destination id, resolve integer ties separately for every population and building record. Zero allocations remain visible. Duplicate pairs and invalid destinations fail. Missing sources and empty states block packaging. Check unused entries in summary.json.

The example adds a single level to the Maryland and the District fishery. Other overrides use existing site ids and integer deltas. A resulting zero removes the site. Removing the override restores the baseline from unchanged inputs. The test checks all seven output files byte for byte. The example demonstrates tuning only.

## Inspect provenance

Read summary.json for totals and trace.json for raw groups, applied shares, level splits, source and target methods, unsupported records, conflicts, job estimates and state and nation rollups. Keep trace.json local. The generator does not rescale population or automatically balance the economy.

* Imported values include create_pop size, culture, explicit profession where available, religion, nested ownership levels, scalar monument levels and explicit method selections. Culture and religion remain diagnostic only. The current Earth borders, terrain, governments, technology, treasury, resources and ownership rules remain unchanged.
* Derived values include thousands of people, national sums, household cash at the existing per-person ratio and founding cash at 40 per level. Supported explicit profession counts are assigned directly. Remaining people use existing Earth profession shares. Unsupported soldiers and slaves remain visible in the source breakdown. The source gives no explicit dependent counts or staffed-worker totals. The player derives adults, dependents and employment.
* Building and profession correspondence comes from tools/methods-spec.js. Wheat, rice, millet and maize farms use the common grain farm as an estimate. No substitute is created for unsupported industries. Explicit building methods take precedence over country defaults in the same source group. Matching uses v3pm on Ledger techniques and steps. Unmatched methods fall back to the target default for that group. A merged site takes the method with most allocated levels, then the first method id. Review conflicts, unmapped methods, skipped choices and applied parts in trace.json.
* Source job estimates sum employment modifiers from explicit active methods on supported buildings, in people. Missing method groups and unsupported buildings prevent a full source employment census. Ledger job estimates use composed method staff times levels in thousands. Generated jobs may change during the hidden week. Reports exclude automatically created plots and trade centres from industrial capacity.

## Package isolated candidates

~~~powershell
node Unity/Tools/content.mjs "$root/current" --campaign-preview --simulation-only
node Unity/Tools/content.mjs "$root/imported" --campaign-preview --simulation-only "--earth-input=$root/base"
node Unity/Tools/content.mjs "$root/changed" --campaign-preview --simulation-only "--earth-input=$root/tuned"
dotnet build "$tool/check/Opening.csproj" -c Release
$dll = "$tool/check/bin/Release/net8.0/Opening.dll"
foreach ($name in 'current','imported','changed') {
    dotnet $dll "$root/$name" "$root/$name-run"
    node "$tool/report.mjs" "$root/$name" "$root/$name-run"
}
dotnet $dll "$root/imported" "$root/existing" "$root/current-run/day0.json"
~~~

Use the desktop schedule before every run. The test project compiles a private session copy with a read-only callback before the weekly household buffer is released. It counts published household weeks, records desired quantities and purchases, serializes day zero, then reloads with fresh=false. The report checks serialized building values, household populations and RNG. The optional third argument loads an existing disposable day-zero save directly and requires zero new settlements.

The reports give employment, vacancies, job capacity and population in thousands. Household planned quantities precede budget limits. Offered supply is the effective order book at clearing. Held goods use the stock quantity column. Price is the closing local quote. Zero production and absent positive-output methods are reported separately. These measures can differ because of market timing, storage and constraints.

For a playable build use the same isolated campaign preview procedure in Unity/Handoff/VERIFY.md with the stage command below. Run each build in its own stage. The resulting CampaignPreview storage is shared by preview builds and separate from Campaigns. Do not use personal saves.

~~~powershell
$stage = node Unity/Tools/campaign-preview.mjs "--earth-input=$root/base"
$project = $stage[-1]
~~~

Omit the option for ordinary content. The packager accepts the extra Earth input only with --campaign-preview and an empty output folder. The input is read at packaging time. Aurelith and normal startup and save loading run through the original code.
