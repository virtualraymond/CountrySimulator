---
name: ledger-coordination
description: Check the active Ledger checkout, session claims and likely overlap before work. Use shared STATUS alone to schedule builds, packaging, guards, simulations and profiling.
---

Only when the exact Unity production commits are ready to merge to master, Codex invokes `unity_integrator` once for final read-only review. Never use it for testing, builds, candidate review or diagnostics. The owner independently completes those checks, resolves failures and supplies evidence before requesting review, then submits through the guard and verifies delivery. See the [integration role and checklist](../../../docs/ledger/runs/Unity-integrator/README.md).

Read [STATUS](../../../STATUS.md) first. Claim before edits. Check [Unity integration](../../../docs/ledger/SETUP.md#unity-integration) and post your phase and recheck shared STATUS immediately before every launch. Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats.

Follow the [checkout, simulation notices and claims procedure](GUIDE.md).
