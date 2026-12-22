---
name: ledger-scenario
description: "Set up and run a precise 1-year Ledger of Nations v2 scenario (map, exact starting values, events at a given week, printed rows, pass/fail expectations) to check a rule or formula. Use only for simulation batches Raymond directly requests, including for balancing."
---

Prioritize fast iteration with small reversible commits. During implementation only compile. At the end the lead reuses valid evidence and runs targeted automated correctness checks once for the changed behavior. After fixes rerun only failed checks. Never launch a full suite manually.

Raymond owns playtesting. Only Raymond initiates and batches performance tests, profiling, traces and runtime comparisons. Never launch them automatically, even for debugging, review or close-out. Default to static analysis and saved evidence. Label unmeasured effects as estimates.

Simulate only within the batch Raymond directly requests, including for balancing. Follow [simulation notices](../ledger-coordination/SKILL.md) first. Standard scenarios use one year and one seed.

Prefer [Real Earth](../../../docs/ledger/SETUP.md#test-map-selection) for permitted scenarios with a free map choice where supported. Preserve explicit choices, required fixtures and matched conditions for requested benchmarks. Existing permissions still apply.

Follow the [scenario rules, format and worked examples](../../../docs/ledger/workflows/ledger-scenario.md).
