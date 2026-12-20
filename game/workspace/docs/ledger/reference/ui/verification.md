# Unity UI progress and remaining items

Start with the remaining fixes, then choose an uncovered action. Move an item to verified only when the observed result supports it. Keep partial results and the untested part together. Reuse a pass when the action, its readers and the shared refresh path are unchanged. Retest affected actions after a change or a new failure report. A screenshot establishes layout only.

## Verified controls

20 Dec 2026 · Unity Windows IL2CPP · Earth 1836, USA · 3840 × 2160 · integrated at `b558b94b`, retested at `72fc6a8a`. The two revisions have identical Unity code.

| Screen and control | Verified behavior | Evidence |
|---|---|---|
| Construction · Cancel project | One click removed the active row without confirmation or report reload. Settlement accepted the cancellation and the selected site was gone. | Paused player and four-week campaign |
| Construction · Cancel order | Canceling the middle of three waiting orders and then the first left the correct three-level order after settlement. Neither click requested a report. | Four-week campaign |
| Construction · Reopen National Queue | Two consecutive removals from twelve waiting rows left ten on reopening. The estimate showed Pending settlement. | Paused player, synthetic report rows |
| Construction · Clear queue | One click submitted the ten remaining orders from last to first. The list and count went to zero. | Paused player, dispatch only |
| Construction · Page size | Only ten project rows mounted with one active and twelve waiting. Page navigation was not exercised. | Paused player |
| Saves · Save here and Replace save | A new slot appeared and replacement completed on one click. | Isolated slots |
| Saves · Load | One click read the save and returned its campaign and map to the load callback. Full campaign restoration was outside this check. | Isolated slots |
| Saves · Delete | One click removed the save. The isolated store was empty afterward. | Isolated slots |

The repeatable layout checks are `construction-cancel` and `saves-actions` in `Unity/Assets/Interface/Navigation.cs`. The four-week campaign used a temporary diagnostic build. The paused checks alone do not prove settlement.

## Remaining fixes and regression checks

20 Dec 2026 · `72fc6a8a` · same player settings, paused on day zero. All six actions replaced the open panel. Counts cover each action through the next idle screen, excluding initial navigation. These are work counts, not latency measurements.

| Action | Report reads | Outliner redraws | Regression to check |
|---|---:|---:|---|
| Construction planner · + | 3 | 3 | One build order read the forecast twice and the construction report once. |
| Construction · Auto-pause | 1 | 2 | The disabled control returned enabled with its old action before settlement. |
| Research · Auto research | 1 | 2 | The technology tree redrew twice. The new setting survived. |
| Buildings · Nationwide grain farm subsidy | 1 | 2 | The directory redrew twice. The subsidy toggle retained its new state. |
| Diplomacy · Improve relations with Mexico | 1 | 2 | The button re-enabled before settlement. Check pending command matching with a receipt ID. |
| Outliner · Pause government construction | 1 | 3 | The unrelated open Research panel reloaded. |

Auto research and the outliner used navigation submit. The other four used pointer clicks. The audit did not submit a second diplomacy order or measure the cause of any Windows hang.

After a fix, repeat the affected action while paused. Check for immediate feedback, preserved selection and scroll position, and only the report reads the action needs. Confirm that unrelated panels stay mounted. For pending actions, check that a second click cannot submit the same request unintentionally. Record the settlement result separately when verified.

## Layout reviewed, functional checks remaining

Government reform, Laws, Debt and credit, National paths, Verdict and Construction Returns were captured at `b558b94b`. Their individual actions still need functional evidence.

## Remaining coverage

- Construction queue movement, priority, page navigation, canceling all active levels, planner modifiers and nationwide orders.
- Building methods, ownership and downsizing. Research queue changes, licensing and automatic methods.
- Budget, taxation, borrowing, repayment, market orders, trade routes, tariffs and embargoes.
- Laws, coalition changes, institutions and remaining diplomacy actions.
- Population, workforce, states, alerts, events, journal and notifications.
- Map actions, Back navigation, filters, sorting, settings, autosave, restoration, import and export.

## Maintaining this file

Keep one entry per action and scenario. When a check fails, record the observed problem and the remaining acceptance check. When it passes, move the result to verified controls and remove the matching open item. Preserve unrelated entries from other sessions.

Other sessions may have additional evidence. Check existing tests before marking a gap as untested across the project. Replace the relevant row when evidence changes. Record the revision, input method, visible result and whether settlement was checked.
