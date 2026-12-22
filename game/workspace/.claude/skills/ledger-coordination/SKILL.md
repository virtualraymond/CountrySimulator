---
name: ledger-coordination
description: Check the active Ledger checkout, session claims and likely overlap before work. Use shared STATUS alone to schedule builds, packaging, integration, simulations and profiling.
---

Prioritize fast iteration with small reversible commits. During implementation only compile. At the end the lead reuses valid evidence and runs targeted automated correctness checks once for the changed behavior. After fixes rerun only failed checks. Never launch a full suite manually.

Raymond owns playtesting. Only Raymond initiates and batches performance tests, profiling, traces and runtime comparisons. Never launch them automatically, even for debugging, review or close-out. Default to static analysis and saved evidence. Label unmeasured effects as estimates.

Only when the exact Unity production commits are ready to merge to master, Codex invokes `unity_integrator` once for final read-only review. Never use it for testing, builds, candidate review or diagnostics. The owner independently completes those checks, resolves failures and supplies evidence before requesting review, then submits to master and verifies delivery. See the [integration role and checklist](../../../docs/ledger/runs/Unity-integrator/README.md).

Read [STATUS](../../../STATUS.md) first. Claim before edits. Check [Unity integration](../../../docs/ledger/SETUP.md#unity-integration) and post your phase and recheck shared STATUS immediately before every launch. Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats.

Follow the [checkout, simulation notices and claims procedure](GUIDE.md).

See [Git delivery](../../../docs/ledger/runs/Git-delivery/README.md) for isolated commits and reversible merges.
