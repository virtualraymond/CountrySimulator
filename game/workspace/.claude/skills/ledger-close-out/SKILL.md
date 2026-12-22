---
name: ledger-close-out
description: "Finish a Ledger of Nations task: own lines committed, code map and standing docs updated, STATUS lines removed, temporary files deleted, and whether the session can be archived. Use when wrapping up, for \"close out\", \"wrap up\", \"finish\", before saying a task is done, or when the completion gate blocks a stop."
---

Prioritize fast iteration with small reversible commits. During implementation only compile. At the end the lead reuses valid evidence and runs targeted automated correctness checks once for the changed behavior. After fixes rerun only failed checks. Never launch a full suite manually.

Raymond owns playtesting. Only Raymond initiates and batches performance tests, profiling, traces and runtime comparisons. Never launch them automatically, even for debugging, review or close-out. Default to static analysis and saved evidence. Label unmeasured effects as estimates.

At every close-out, check `INDEX.md` and the code maps against the final task diff. Update affected entries before committing, including additions, moves, deletions and changes in responsibility.

Run `node tools/coverage.mjs --changed` before committing. Check [documentation scope](../../../docs/ledger/SETUP.md#documentation-and-skills) and [evidence handoff](../../../docs/ledger/map/REFERENCES.md#evidence-handoff) before cleanup.

Repeat [maintenance checks](../../../docs/ledger/workflows/ledger-context.md#maintenance) before closing. Verify affected readers and saved evidence. Handle [one-time Stop questions](../../../docs/ledger/SETUP.md#stop-hooks) internally, fix gaps, verify and retry.

Keep the chat open whenever a next step, suggestion, offer, check or decision remains, even an optional one after a recommendation. Never declare completion or suggest archiving while anything remains open.

Follow the [delivery, evidence and cleanup checklist](../../../docs/ledger/workflows/ledger-close-out.md).

<!-- gate --> **Completion gate** — Claude also checks tracked work, the map, STATUS lines and linked session owners. Use ⏳ WAITING ON SESSION only after sending a message that will resume this session.

Check what is still open: `python .claude/hooks/ledger_done_gate.py check <transcript.jsonl> <sid>` (from the Kingdom Simulator folder). It prints what the gate would block on.
