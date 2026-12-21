# Game directory map

After startup open the matching [workspace code page](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/docs/ledger/map/CODE.md). Update this map when top-level folders change.

- [Unity](Unity/) owns gameplay, feature checks, parity fixtures and build tools. Under Assets open [Simulation](Unity/Assets/Simulation/) for rules and orders, [Player](Unity/Assets/Player/) for playback, [Interface](Unity/Assets/Interface/) for controls or [RealEarth](Unity/Assets/RealEarth/) for Earth content.
- [Tools](tools/), [tests](tests/), [scenarios](scenarios/) and [tutorial](tutorial/) cover generators, verification and guided scenarios.
- [Data](data/), [tables](tables/), [maps](maps/) and [art](art/) hold inputs, validation, [Earth generation notes](maps/earth.md) and assets.
- [Reference architecture](ARCHITECTURE.md) covers JavaScript [rules](core/), [worker](worker/), [saves](saves/), [replay](harness/) and [browser UI](ui/). See [sample provenance](tools/music/README.md).
- [Historical specs and reviews](specs/ARCHIVE.md) record earlier builds.
- [Workspace](workspace/) contains guarded mirrors for edits only. Follow the desktop instructions linked from [AGENTS](AGENTS.md) or [CLAUDE](CLAUDE.md).

## Unity documents

- [Method profiler](Unity/MethodProfiler/README.md), [Earth comparisons](Unity/Parity/EarthPerformance.md) and [UI reference](Unity/VICTORIA-3-UI.md). Check current permissions before running anything.
- [Pair findings](Unity/Parity/pair-findings/) contains 286 historical Markdown snapshots.
- Historical private port [handoff](Unity/Handoff/START-HERE.md), [assignments](Unity/Handoff/AGENT-ASSIGNMENTS.md) and [checks](Unity/Handoff/VERIFY.md). Use current desktop integration rules.
- Historical freight [same-week trace](Unity/NativeChecks/FreightAudit.md), [private checks](Unity/NativeFreightChecks/Evidence/README.md) and [native results](Unity/NativeFreightChecks/Evidence/Native.md). See the [freight index](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/Freight%20evidence/README.md) for approved delayed delivery. Verify master separately.
