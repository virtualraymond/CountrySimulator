---
name: ledger-test
description: Select and run relevant Ledger tests, summarize failures and compare recorded results by test name and failure evidence.
---

Prioritize fast iteration with small reversible commits. During implementation only compile. At the end the lead reuses valid evidence and runs targeted automated correctness checks once for the changed behavior. After fixes rerun only failed checks. Never launch a full suite manually.

Raymond owns playtesting. Only Raymond initiates and batches performance tests, profiling, traces and runtime comparisons. Never launch them automatically, even for debugging, review or close-out. Default to static analysis and saved evidence. Label unmeasured effects as estimates.

Check [coordination](../ledger-coordination/SKILL.md) before launches. For UI scope and signoff follow [UI checks](../ledger-ui-check/SKILL.md).

Prefer [Real Earth](../../../docs/ledger/SETUP.md#test-map-selection) for representative tests where supported. Preserve explicit choices, required fixtures and matched conditions for requested benchmarks. Existing permissions still apply.

Follow the [native checks and failure comparison procedure](../../../docs/ledger/workflows/ledger-test.md).

Use the [legacy disease save check](../../../docs/ledger/runs/Disease-removal/README.md#reuse) for retired quarantine orders, migration totals and midweek reloads.

For staple shortages, political participation and legacy saves, use [the paired food balance and migration checks](../../../docs/ledger/runs/Famine-removal/README.md#reuse). Compare every requested week and reject partial runs. Keep actual staple purchases separate from historical emergency flags.
