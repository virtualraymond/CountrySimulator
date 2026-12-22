# UI checks and completion

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Autonomous UI implementation continues for Victoria 3 parity. The owner reviews captures and playtest evidence from Raymond. UI assignments do not authorize interactive runs.

Apply the following instructions only within the authorized scope. Start with [UI progress and remaining items](../reference/ui/verification.md). Reuse passing evidence only for unaffected behavior. Check uncovered actions and affected regressions first. After each check, update `workspace/docs/ledger/reference/ui/verification.md` in the private game folder, integrate on master and synchronize the desktop copy with the tested revision, scope, result and remaining items. Keep unresolved fixes, visual-only evidence and untested controls separate. Move only verified outcomes to the completed section.

Prefer [Real Earth](../SETUP.md#test-map-selection) for representative UI evidence when the map is optional. Preserve requested maps and the scenarios needed to reproduce each assigned state. This preference does not authorize extra gameplay.

**New screens and pictures.** Pictures listed in `game/art/manifest.json` are [packed and preloaded](../runs/Startup-loading/README.md#picture-pack) by every build with no further step. A new report screen opened through `ReadReport` waits for the simulation until its source is added to `CampaignDesk.StoredReports`. Add it when [mounting it reads nothing live](../reference/performance.md). Leave quotes and decisions out.

## Evidence categories

Keep every assigned pair, including all 128 original obligations, under its original name and scope. Record the category, rationale, tested revision, full paths to native captures and reference originals, layer observations, action evidence and open issues for each pair. Classify each state independently, even within one panel.

- **Exact counterpart** — Compare the same screen, selection and interaction state. Keep this requirement open when the counterpart is unobserved, uncertain, hard to reach, absent from the atlas or unavailable in the supplied saves. A missing implementation, a truncated label or a failed test cannot justify reclassification.
- **Ledger-specific** — Use only when inspection establishes that Victoria 3 has no direct equivalent. Explain which behavior is unique and where counterparts were checked. Name the closest Victoria 3 screen and link actual image examples for the relevant design choices. Describe how an original Ledger design follows its hierarchy, artwork, controls and every layer listed below, including underlying surfaces and transient feedback. Compare the native result and correct discrepancies. Report successful style and function checks explicitly as Ledger-specific, never as exact parity.

For example, for a Ledger-only investment return ranking, compare the [investment pool](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-investment-pool-history.jpg) and [contributor rows](file:///C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-reinvestment-contributors.jpg) for financial hierarchy and row treatment. Independently exercise ranking, filters, investor details and return against the actual data. These images alone cannot prove those actions.

Record functional observations independently of visual review for both categories. Keep unavailable actions, assisted checks and mechanics gaps explicit. Preserve all verification requirements below. If tooling cannot represent a category, retain the labeled evidence and leave verification open. Never submit a style example as a matching state.

## Before implementation

Outside this effort present each proposed UI change with existing matched screenshots labeled “Our game” and “Victoria 3” and the proposed assets. Request missing captures and approval before implementation. Label mockups clearly.

**UI standard.** Require full visual and functional parity with every assigned Victoria 3 screen and state using original artwork. Ignore mod-specific elements. Keep missing game mechanics in a separate dependency list. Never claim parity for unresolved or unproven behavior.

**Before implementation**, decompose the reference layer by layer. Inventory every visible element, however small, and the surfaces underneath. Account for omissions before proceeding. Never assume existing assets or default Unity controls are close enough. Include all of the following.

- Backgrounds, textures, gradients, lighting and materials.
- Frames, borders, sculpted gold trim, ornamental corners, dividers and shadows.
- Recessed button bases, bevels, inner rims, highlights and interaction states.
- Icons, their scale and centering, arrows, chevrons, search fields, scrollbars and selection indicators.
- Typography, decorative capitals, visual hierarchy, layout, alignment, dimensions, proportions, spacing and information density.
- Every control, player interaction, visible result and resulting game state.

**UI artwork.** Preserve approved original art. Use image generation as needed for original, reusable, production-quality assets. Keep backgrounds, button bases, decorations, icons and live text on independent layers. Save full-resolution originals, preserve transparency where appropriate and render sharply at native 3840 × 2160.

## Checks

For Unity trace the C# screen through its order handler and refreshed reader. For final automated correctness checks only, have the lead run the affected installed project with `node tools/verify.mjs --native PROJECT` after checking its inputs. Verify the action and result from Unity evidence and inspect the native capture per victoria-3-ui. Use --screen only for browser reference evidence.

For the browser reference run `node tools/verify.mjs --screen market` with the screen name. Inspect matched test paths with `--json`. Add a focused test when coverage is missing. Check the route from the displayed problem to the player action and a visible result, including empty or disabled states, labels, numerical breakdowns and explanations.

Leave all playtesting to Raymond. Use existing captures and report missing states. Inspect affected screens for overlap, truncation and inaccessible controls. The automated tests do not supply visual evidence. Use the project’s existing UI tests directly on branches without verify.mjs. Update tests, worker readers and relevant skills together when the screen contract changes.

## UI completion

**Owner review for Ledger-specific states.** Keep every assigned pair in scope. Omit `category` or use `"exact"` for a matching Victoria 3 state. For a verified absence, replace only the `reference` field in the screen entry below with the following fields. Keep the registered pair, current 4K capture, all six checks and real interactions with observed results. Set `function_verified` to true only after independently verifying the player path and game result. This illustrative fragment does not certify a screen.

```json
{
  "category": "ledger-specific",
  "rationale": "The ranking compares returns by investor, while Victoria 3 lists contributions.",
  "searched": "Inspected the investment pool history and reinvestment contributor list for a return ranking.",
  "closest_screen": "Investment pool contributors, for financial hierarchy and row treatment only.",
  "style_references": ["C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-investment-pool-history.jpg", "C:/Users/virtu.RAYMONDPC/.codex/visualizations/2026/12/20/01a2918a-6a92-7782-933a-ac81c5dca19e/Victoria-3/25-reinvestment-contributors.jpg"],
  "function_verified": true
}
```

Use concrete findings and at least one absolute path to an actual PNG or JPEG style example. Omit `reference` entirely for this category. After every comparable state passes, the assignment owner reviews the [counterpart evidence](../runs/UI-counterpart-review/README.md) and runs `python -B .codex/archive_check.py ui-approve SESSION_ID EVIDENCE.json` from the registered session. The command reads the local `CODEX_THREAD_ID` as a trust convention, not a security boundary. Never override it.

Approval validates the whole assignment and records a separate decision bound to the target session, inventory, tested revision, evidence and image hashes. It grants no signoff. The owner still runs `python -B .codex/archive_check.py ui-verify SESSION_ID EVIDENCE.json` with the same file. Stop rechecks the evidence and approval. Repeat approval and verification if the bound inputs change. Report successful Ledger-specific checks separately from exact parity.

Missing captures, temporary waits, untested actions and UI defects do not qualify. Continue independent work and resume dependent checks when available. Track missing gameplay mechanics separately in `mechanical_dependencies`.

Run these commands from the desktop workspace with the full session ID. Before UI implementation each implementing session runs `python -B .codex/archive_check.py ui-start SESSION_ID "scope"`. Use `python -B .codex/archive_check.py ui-status SESSION_ID` to check the exact registered scope, including automatic registration from the private task or unique STATUS claim. Repeating the same scope is safe. Verify it before starting another.

After `ui-start` and before dividing the work, the owner maps Raymond’s original request to the full inventory of assigned screens and states for each responsible UI session. Include tabs, detail views, filters, expanded and collapsed panels, populated and empty results, disabled and selected controls, hover, focus and return paths where applicable. A small art, search or layout task cannot replace this inventory. Register it with `python -B .codex/archive_check.py ui-assign SESSION_ID PATH.json`. For example, this file registers two Construction states.

```json
{
  "assignment_states": [
    {"screen": "Construction", "state": "National queue"},
    {"screen": "Construction", "state": "Project details"}
  ]
}
```

Check `assignment_states` in `ui-status` against the request. Registration is additive. Add missing and newly discovered states with the same command. Screen and state must match as a pair, ignoring only surrounding whitespace and case. Preserve the full assignment across handoffs.

The owner coordinates checks through STATUS.md. Compare every layer of each current 3840 × 2160 Unity capture for every assigned state against the reference required by its evidence category. Ignore mod-specific elements. Use original art for visual and functional parity. Inspect the surfaces beneath controls, material, texture, gradient, lighting, borders, trim, bevels, shadows, icons, arrows, typography, spacing, centering and density. Review evidence from Raymond for each actual player path from entry through the action, visible response, underlying game result and return. Verify disabled reasons, persistence and recovery where applicable. Fix every UI discrepancy and recheck failed comparisons with updated evidence after changes. Keep missing mechanics and their effects in `mechanical_dependencies`. Never simulate their presence, excuse a UI defect as a dependency or claim the missing behavior passed.

Follow simulation permissions and notices. Only active profiling opens a timing window. During that window only other profiling and compilation wait. All other work, including play and standalone linking, can continue. Split mixed commands by actual phase and defer only the affected phases.

Save evidence in a thread-specific temporary folder. Verify using Python with Pillow via `python -B .codex/archive_check.py ui-verify SESSION_ID PATH.json`. Include every registered pair in `assignment_states`. For submissions containing any Ledger-specific state, including mixed submissions, register every pair with `ui-assign` before approval, including any newly discovered states. Provide a matching `screens` entry with distinct observations and actual player results for each pair. This separate Buildings example shows one pair. Expand both lists for the full assignment.

```json
{
  "scope": "exact registered scope",
  "checkout": "absolute private game folder that produced the captures",
  "revision": "full 40-character tested commit SHA",
  "assignment_states": [{"screen": "Buildings", "state": "USA opening, expanded"}],
  "screens": [{
    "screen": "Buildings",
    "state": "USA opening, expanded",
    "capture": "absolute path to current 3840 × 2160 Unity PNG",
    "reference": "absolute path to distinct matching Victoria 3 PNG or JPEG",
    "checks": {
      "materials": "background, texture, gradient and lighting observations",
      "frames": "borders, gold trim, dividers and shadows",
      "controls": "button layers, fields, scrollbars and interaction states",
      "icons": "symbols, size, centering and selection marks",
      "typography": "capitals, text size, hierarchy and readability",
      "layout": "alignment, proportions, spacing and density"
    },
    "interactions": [{"action": "specific player action", "result": "observed response and resulting game state"}]
  }],
  "open_ui": [],
  "mechanical_dependencies": []
}
```

A clean owner checkout can cover team changes at the tested revision or a descendant without further UI edits. New UI edits require fresh evidence. A handoff, partial check, pending update, successful delivery to `master` or failed verification leaves the obligation active. Withhold signoff for any omitted state, missing required reference evidence, unproven comparison, untested player path or known UI discrepancy. Keep unresolved UI issues in `open_ui` until fixed and rechecked. Resolve failures and verify again. Avoid idle loops. Report the specific blocker and remaining work. A `Blocked` report keeps the session active. Continue independent work, monitor the dependency and resume as soon as it clears. Only a decision that requires Raymond or his explicit pause or cancellation may interrupt work. Use “Paused at Raymond’s request” or “Cancelled at Raymond’s request” as appropriate. Keep open status without archive signoff.
