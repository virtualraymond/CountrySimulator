# Private freight checks

[Subsequent native simulation results and final Unity-only scope](Native.md)

## Earlier offline batch

Implementation revision 4242d578f5b14e2076e1052a7d6e2f9d8713969e on stable 4b8b7053. No integration, game launch, coupled run, Earth replay or performance measurement. [Build records](builds.json) cover 19 successful Release builds using SDK 10.0.405. CS0649 includes the retired shipment writer. [Coverage](coverage.txt) failed on three private JavaScript modules missing from the shared map and two unrelated map files. The guarded implementation does not edit the shared map. The construction display has no player or visual verification.

## Reproduce offline

Extract [the synthetic lab](market-lab.zip) to an empty folder. Run the following from Unity/NativeFreightChecks with Python 3.13, SciPy and Node 24. The output directory must be new. The runner works on a copy. The archived 29 files were checked byte for byte after extraction. Only the 15 CSVs produced by the planned scripts are regression evidence. The later CPU/GPU matrix experiments are excluded.

    python offline.py path/to/extracted-lab path/to/new-output

[Control manifest](../Control/manifest.json) pins the original private HEAD, excluded commits and master. Reconstruct the source comparison from that HEAD by applying [the tracked changes](../Control/private.patch) at repository root and restoring [the new source](../Control/FreightRepricing.cs.input) and [Unity metadata](../Control/FreightRepricing.cs.meta.input) without their .input suffix in game/Unity/Assets/Simulation/Freight. The coupled fixture is deterministic and has no external save or random seed. Never compare its 12 cases directly with the lab's 24. The optional --series ordinary.csv paired.csv validates existing native histories only. It rejects missing weeks, duplicate observations and missing instrument fields.

## Results and exclusions

[Per-case records](acceptance.json) contain the scenario keys, measured values and disposition. [Reference comparisons](reference.txt) reverse each of the three variants. [Independent checks](verify.txt) cover 400 HiGHS optima, 120 overlapping networks and the 48/50 block cycle from two-unit increments around 49. [Fractional cases](cases.txt) cover the 159.182691 threshold, 155 funded units and 20 transported.

- All 24 shocks recovered against remaining stocks. Sixteen missed the original price band because restored production covers consumption without replenishing lost stock.
- [Network results](networks.txt) give 4/12 one-step, 9/12 projection and 12/12 two-observation passes. Widening only the protected quote search fixes four one-step failures. The other four remain unresolved individually. The three projection failures disappear with two observations protecting cuts. These are test-only variants.
- [Network stress](stress-net.txt) matched 110 expected outcomes, including 15 barriers. The five heavy-mine runs switch routes and alternate farm stocks, so farm asks oscillate outside the narrow destination gate. Selected tails cover only 27 observations.
- [Seed 290405](stress-routes.txt) produced 197 unaffordable first units, 359 physical limits and 26 unaffordable supporting rates. Of 618 remaining, 433 passed strict flow. A further 164 replenished destination stocks above 49 and 21 missed use. Thirteen still missed use at week 2080 because the seller retained stock below the release threshold. Run 1058 held 5636.23 versus 7137.38 needed at a maximum affordable ask of 10.39073.
- [Temporary strict planning](probe.txt) resolved the 1137 low-hold rounding cycle and reduced missed use in six capacity cases. The seller rule and rounding experiment remain isolated.

## Native acceptance still open

No behavioral claims follow from compilation. The exact 32.5659 stall inputs are unavailable. The route trace records planned charges and aggregate service settlement. Individual carrier cash, FX reconciliation, prepaid historical acquisition costs when absent from old saves, next-week deferred trade tracking, full investment histories and native versus reference parity remain unproven. Unknown inventory basis is marked -1. The cost counters do not establish runtime growth or performance gains. Native validation, worker and pooling comparisons, save/reload, investment scenarios, UI checks, Earth and profiling require separate clearance. Keep the change private.

