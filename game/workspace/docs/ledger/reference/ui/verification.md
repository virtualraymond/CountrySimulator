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

### Paused order checks

20 Dec 2026 · Windows IL2CPP candidate based on `7b649559` · Earth 1836 USA · 3840 × 2160 · week zero, day zero. Each action issued one order and kept the active panel mounted. All six passed navigation submit. Five also passed pointer input. The outliner is hidden on Research, so only navigation submit exercised that combination.

| Screen and control | Verified behavior | Capture |
|---|---|---|
| Construction · Auto-pause | Disabled after the order and on reopening. A second submit issued nothing. | `refresh-construction` |
| Diplomacy · Improve relations with Mexico | Stayed disabled through a second submit and reopening with a receipt. | `refresh-diplomacy` |
| Research · Auto research | Opening Research queue exposed the control. Its label changed and the outliner stayed mounted. | `refresh-research` |
| Buildings · Nationwide grain farm subsidy | The action changed to its inverse. The outliner stayed mounted. | `refresh-buildings` |
| Outliner · Pause government construction | The outliner updated without reloading Research. | `refresh-outline` |
| Construction planner · + | Submitted a farm order and refreshed the construction outliner. | `refresh-planner` |

## Remaining fixes and regression checks

Repeat the six captures with a fresh paused USA player. Set `LEDGER_UI_CLICKS=1` for pointer checks. Use separate runs to verify accepted and rejected settlement, selection, scroll, focus and exact read and redraw counts. The earlier `72fc6a8a` baseline had three report reads on planner + and one each elsewhere. Outliner redraws were three for planner and pause, two elsewhere. No latency or Windows hang diagnosis is established.

The 4K captures still differ from the reference in map treatment, information density and the research inspector. Exact matching states and full visual acceptance remain open.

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
