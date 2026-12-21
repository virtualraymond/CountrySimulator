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

### Order settlement, warnings and recovery

20 Dec 2026 · Windows IL2CPP candidate built on `9c8a1f86`, Earth 1836 USA, 3840 × 2160. Use isolated slots for all save checks.

| Scenario | Observed outcome | Remaining check |
|---|---|---|
| All six paused actions followed by `order-settlement` with explicit settlement enabled | All six accepted after one week. An invalid licence was declined. The pending list emptied and Auto-pause unlocked. | See the Debug mode checks below. |
| `urgent-warning` with detached samples | Routine and foreign news stayed quiet. A later routine message did not hide an urgent warning. Hover held it past eight seconds, leaving resumed expiry, right-click dismissed it and left-click opened credit without an order. | Natural alerts, matching reference state and research discovery. |
| Aurelith Yorsevholm · opening day | 191 pointer and navigation checks passed on `9c8a1f86` and again with Debug mode off. | Repeat affected cases after shared changes. |

### Title and campaign recovery

Windows IL2CPP candidate `ee9a95ae` · Earth 1836 USA · paused at 3840 × 2160 · isolated saves. Raymond disabled the title tutorial.

- Title · Saves opened with Export current available. Reversing the slot sort put autosaves first. Escape returned to the title.
- Manual save · All 20 manual destinations appeared in order. Save here wrote Slot 1 and Replace save rewrote it. Back preserved the map and paused clock.
- Transfers · Storage rejected malformed JSON and export from an empty slot. Slot 1 remained intact. Its export matched the campaign and imported successfully. Native file pickers and failed destination writes remain untested.
- Capacity · Saving the imported campaign into slots 2–20 filled all 20 slots. Storage rejected slot 21 and replaced slot 20 without changing other timestamps. Cleanup left only Slot 1.
- Load · Slot 1 restored the paused USA map, date and treasury. Autosave started off, stayed on after opting in and reopening Saves, then reset to off on load.

### Settings and construction priority

20 Dec 2026 · Windows IL2CPP on `7406b63a` with the Debug mode changes, Earth 1836 USA at 3840 × 2160. The subsequent worker count update did not change the interface.

- Settings · Debug mode started off. After the six orders settled, pointer clicks switched technical results on and off. No raw receipt was visible in the normal map capture or the Construction report. The rejected licence had a plain-language explanation in Alerts. Layout checks deliberately skip saving preferences. Verify persistence across ordinary launches separately.
- Construction · `construction-move` used twelve synthetic waiting orders. Pointer clicks moved orders down and up across pages and then first and last. Page navigation stopped at the last page. Queue order, cancellation, reopening and clearing checks passed without advancing time. Settlement of the rearranged queue remains open.

## Remaining fixes and regression checks

Check selection, scroll, focus and exact read and redraw counts. The earlier `72fc6a8a` baseline had three report reads on planner + and one each elsewhere. Outliner redraws were three for planner and pause, two elsewhere. No latency or Windows hang diagnosis is established.

The 4K captures still differ from the reference in map treatment, information density and the research inspector. Exact matching states and full visual acceptance remain open.

## Layout reviewed, functional checks remaining

Government reform, Laws, Debt and credit, National paths, Verdict and Construction Returns were captured at `b558b94b`. Their individual actions still need functional evidence.

## Controls with separate dependencies

- Debt and credit · Print money is marked unavailable. There is no player action to verify.
- Population · The cut-harvest explanation marks granary release unavailable. A separate food shortage diagnosis can suggest a store release through `set_store_order` when reserves suffice. That path still needs player verification.
- Planned economy · `set_plan_order` records allocation priorities and `NativeClearing` reads them under a planned economy. Players have no control for changing that order.

## Remaining coverage

- Construction queue movement through settlement, priority modifiers, canceling all active levels, planner modifiers and nationwide orders.
- Building methods, ownership and downsizing. Research queue changes, licensing and automatic methods.
- Budget, taxation, borrowing, repayment, market orders, trade routes, tariffs and embargoes.
- Laws, coalition changes, institutions and remaining diplomacy actions.
- Population, workforce, states, alerts, events, journal and notifications.
- Other map actions, Back navigation, filters, sorting, settings, scheduled autosaves and recovery from disk errors.

## Maintaining this file

Keep one entry per action and scenario. When a check fails, record the observed problem and the remaining acceptance check. When it passes, move the result to verified controls and remove the matching open item. Preserve unrelated entries from other sessions.

Other sessions may have additional evidence. Check existing tests before marking a gap as untested across the project. Replace the relevant row when evidence changes. Record the revision, input method, visible result and whether settlement was checked.
