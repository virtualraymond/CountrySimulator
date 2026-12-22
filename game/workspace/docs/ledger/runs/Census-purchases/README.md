# Census goods purchases at week 13

Each full Population query allocated **165,824 additional bytes** with state and profession purchases enabled. The median paired time difference was **+376.88 µs**. The geometric mean time ratio indicated **+2.90%** with a 95% interval from **−8.09% to +15.20%**. This exploratory .NET comparison ran without exclusive machine access. The interval supports no firm speed conclusion.

## Scope and provenance

A was the simulation tree at `22caa6c4`. B was a private source snapshot matching `a05c9f45`. All 452 C# source hashes in each staging manifest matched their respective Git blobs. Only `Unity/Assets/Simulation/Native/PopulationViewsPanels.cs` differed between simulation trees. Its SHA-256 was `d1c0095421832f6fb936af983bf0e671ee02fe9a30ac179f39a02a250aa64f16` for A and `e6847a6c9900ac7fb9c43b15c961f0d08f79ffb3e4c6efcb3cfe8fd990def810` for B. No player source entered the measured assemblies.

The report reads existing household `buyG` expenditure on demand. It excludes service slots and keeps the amount paid for goods distinct from unmet demand. It changes no weekly accounting or saved buffers. Existing weekly timing tools cannot isolate this on-demand query. The native checks passed on Aurelith and Earth, and Roslyn compilation passed. Those checks do not measure Unity rendering, input latency or player performance.

The read-only Earth 1836 USA week 13 fixture used tables hash `05fb044297f1738b`. SHA-256 of compressed `auto-1.lonsave` was `CAC39AC305760F5ACA7259A312F2DE96BBEC08B1B32DFEBDBA6CC061545A7008`. Its inflated JSON hash was `2321d1c37abd887d724b0bdc8fb369b76d0bc03375eaeddde8dc8976a4bc9ce8`. Recorded goods spending in campaign currency was 1694.480070445352 nationwide, 174.80880752274152 in Pennsylvania and 55.326609950527875 for Pennsylvania Laborers (`usa_1`, `hands`). These nested amounts must not be added together.

## Probe

Use the .NET 8 Release configuration of `Unity/PopulationViewChecks/Check.csproj` with Newtonsoft.Json 13.0.3. Each batch used a fresh process on .NET 8.0.34 with `DOTNET_TieredCompilation=0` and `DOTNET_ReadyToRun=0`. The historical probe SHA-256 was `b489cd5516eb06833e949d25630bf4cba6b1dfee7ac5df9a1e62b1f8a1e06968`.

1. Load the inflated envelope via `new NativeWorld(new SaveEnvelope(json), NativeData.Load(directory,"earth1836"))`, enable account rows and resolve the USA index from the runtime nation table. Keep the same world and PopulationViews reader for that process. Never advance time.
2. Each query creates a fresh JObject and calls `reader.Read(w,n,"population",view,false)`. This includes ReadCore, CensusCells and food report preparation. The measurement covers the whole query including output creation. ReadCore alone omits the Census annotations.
3. Keep the first report for validation. Warm with 12 further queries, collect garbage, wait for finalizers and collect again. Read `GC.GetAllocatedBytesForCurrentThread()`, start a Stopwatch, perform 64 queries retaining the last result, stop the watch and read the counter again. Divide elapsed microseconds and the allocation delta by 64. These are allocated bytes on the calling thread, not retained memory.
4. Check unchanged ownership, report row count and first versus last JSON equality outside the timer. JSON equality does not inspect annotations. All batches had 53 owned and reported states (indices 19–40 and 613–643), 742 profession rows in 742 slots, 64 goods and 3,736 positive USA expenditure cells. No batches were excluded.

## Recorded batches

Each line is one process mean. The 16 batches contain 1,024 measured queries. Use the eight adjacent pairs as observations.

| Order | Version | µs/query | Bytes/query |
|---:|:---:|---:|---:|
| 1 | A | 15241.5140625 | 12062704 |
| 2 | B | 16394.1078125 | 12228528 |
| 3 | B | 15771.146874999999 | 12228528 |
| 4 | A | 17632.1296875 | 12062704 |
| 5 | B | 16181.182812500001 | 12228528 |
| 6 | A | 18662.296875 | 12062704 |
| 7 | A | 16614.917187500003 | 12062704 |
| 8 | B | 17720.409375 | 12228528 |
| 9 | A | 17916.8171875 | 12062704 |
| 10 | B | 23555.232812500002 | 12228528 |
| 11 | B | 20240.728125 | 12228528 |
| 12 | A | 17858.853124999998 | 12062704 |
| 13 | B | 17481.4453125 | 12228528 |
| 14 | A | 17833.168749999997 | 12062704 |
| 15 | A | 18242.392187499998 | 12062704 |
| 16 | B | 17644.490625 | 12228528 |

## Offline verification

Use the table alone in a spreadsheet or calculator. Reject missing or duplicate orders, a sequence other than `ABBABAABABBABAAB`, nonpositive times or negative allocation counts. No save, game launch, build or session files are needed for this check.

1. Within each adjacent pair subtract A from B regardless of order. The middle two sorted time differences are −351.7234375 and +1105.4921875 µs. Their mean is +376.884375 µs. Each allocation difference is 12,228,528 − 12,062,704 = 165,824 bytes. The separate A and B time medians are 17,846.01 and 17,562.97 µs. Subtracting these loses the pairing.
2. For each pair take the natural log of B time divided by A time. Compute the sample mean and sample standard deviation of the eight logs. Add and subtract 2.36462425 times that deviation divided by √8 from the mean. Exponentiate the mean and both endpoints, subtract one and multiply by 100. This gives +2.90% and the interval above under a paired Student t approximation with seven degrees of freedom. Shared machine load may correlate successive batches.

## Reuse

Use the [Codex runtime benchmark skill](../../../../.agents/skills/runtime-benchmark/SKILL.md) or the [Claude runtime benchmark skill](../../../../.claude/skills/runtime-benchmark/SKILL.md).

- Change — Use this matched full-query example to estimate the cost of Census report fields that are computed only when requested.
- Verification — The inline extract preserves all 16 process observations. Independent recomputation from adjacent pairs gives +376.88 µs and +165,824 bytes per query. The source comparison covered both sets of 452 files.
- Limits — The original private save and probe are identified by hash and are excluded from this arithmetic extract. Exact remeasurement needs those inputs or a matching probe and staged Earth content. This single campaign cannot establish a general speed effect or predict Unity performance.
- Maintenance — Added this study to the [performance reference](../../reference/performance.md#ui-responsiveness). Both desktop instruction files and both runtime-benchmark skills already route there. Reviewed the paired analysis instructions and weekly timing tools. Their existing scope remains accurate because this example measures a separate report call without changing any script or weekly sample schema.
