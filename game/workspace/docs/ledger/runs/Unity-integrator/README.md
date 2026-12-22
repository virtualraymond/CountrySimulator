# Final Unity merge review

Only when the exact Unity production commits are ready to merge to master, Codex invokes unity_integrator once for final read-only review. Never use it for testing, builds, candidate review or diagnostics. The owner independently completes required builds and targeted automated correctness checks, resolves failures and supplies evidence before requesting review, then integrates on master and verifies delivery.

Follow [Unity integration](../../SETUP.md#unity-integration) and the paired [Codex](../../../../.agents/skills/ledger-coordination/SKILL.md) and [Claude](../../../../.claude/skills/ledger-coordination/SKILL.md) procedures. Include the full base and ordered production SHAs, net paths, private exclusions, build and test evidence, and proof for any unchanged baseline failures. The owner addresses findings and reruns only failed checks locally. Documentation-only changes skip this role.

## Installation and verification

Preserve unrelated instructions when installing the [routing excerpt](routing.md) in the personal Codex AGENTS.md and the [agent](unity_integrator.toml) under ~/.codex/agents. Kingdom Simulator and Perf share the [startup reminder](session_start.py). Compare installed files with these copies, parse the TOML and check the reminder JSON in isolation. These checks establish configuration only. They cannot establish runtime hook activation or successful delivery. The earlier Codex CLI 0.179.0 discovery check predates this narrower trigger.
