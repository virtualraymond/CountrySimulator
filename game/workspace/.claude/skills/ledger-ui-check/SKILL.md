---
name: ledger-ui-check
description: Inventory reference layers, register UI assignments, coordinate authorized checks and verify parity.
---

Raymond authorizes autonomous UI implementation and validation throughout the current Victoria 3 parity effort. The coordinator decides and coordinates in-game UI checks. Gameplay and simulation permissions remain unchanged. Outside this effort Raymond handles UI testing unless he explicitly delegates specific checks.

Start with [UI progress and remaining items](../../../docs/ledger/reference/ui/verification.md). Follow the [full checklist, commands and evidence examples](../../../docs/ledger/workflows/ledger-ui-check.md) throughout. Outside this effort present matched captures and proposed assets and obtain approval before implementation.

1. Before implementation inventory every reference layer and state. In the desktop workspace each implementer runs `python -B .codex/archive_check.py ui-start SESSION_ID "scope"` with the full ID. Before division or implementation the coordinator registers every assigned screen and state per session with `ui-assign SESSION_ID PATH.json`. Confirm the full inventory with `ui-status SESSION_ID`.
2. Coordinate authorized checks. Apply the [evidence categories](../../../docs/ledger/workflows/ledger-ui-check.md#evidence-categories) to each registered state. Require exact parity wherever a counterpart exists or remains unobserved. Only a documented absence of a counterpart permits **Ledger-specific** review with the closest Victoria 3 screen, actual style images, original artwork and independent functional proof. Never claim exact parity for that category. Ignore mod-specific elements. Compare every layer at 3840 x 2160 against the matching reference and verify each real player path, result and return. Record missing mechanics separately. Fix discrepancies and recheck. Update the guarded tracker after each check, submit and sync.
3. Run `python -B .codex/archive_check.py ui-verify SESSION_ID PATH.json` with Pillow for the full assignment. Withhold signoff for missing evidence, untested paths, failed checks or open UI issues. New UI edits require fresh evidence. Preserve obligations across handoffs and follow the [completion rules](../../../docs/ledger/workflows/ledger-ui-check.md#ui-completion).
