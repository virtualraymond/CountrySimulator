# UI wording rules (17 Dec 2026)

Raymond: "the UI text and buttons are confusing as hell and look really dull like a spreadsheet." Example: the Construction screen offered "Subsidy or state project" where the action is simply **Build**; a subsidy is a separate policy. Every player-facing string follows these rules. Terms come from `docs/ledger/design/terminology.md` (Victoria 3 names).

## Buttons

1. **A button says what happens when you click it, as a verb:** Build, Subsidise, Stop subsidy, Idle a level, Switch method, Enact. Never a bare noun ("Plan", "Economic system", "Review subsidy", "Preview").
2. **One button, one action.** Never "X or Y" on one button. If two actions exist, show two buttons.
3. **Buttons that only open another screen say where they go:** "Open Laws", "See workers in Elelard", "See Timber in the market". Keep them visually lighter than action buttons (class `lnk` where the screen has one).
4. **Keep a blocked action visible but disabled,** with the reason as its tooltip, rather than replacing it with a different action.
5. Confirm dialogs: title is the question ("Build a Grain farm in Elelard?"), the confirm button repeats the verb ("Build", "Start subsidy"), the other button is "Cancel" or "Keep it".

## Concepts stay separate

| Concept | Player word | Where it lives |
|---|---|---|
| The state builds something (queued, paid from the budget) | **Build** (the project is "government construction") | per-state row, Build button |
| Private owners build | "Investors build" / "Investors are building here" | chip, never a button |
| Weekly payment to every private building of a type | **Subsidy** (verb: Subsidise) | the building type (Construction hero, building page), never a per-state row |
| Top-up of owners' return | **Return guarantee** | the building page |
| Things the player set to steer investors | **Incentives** (not "nudges") | Money > Investment |
| Budget line paying for state building | **Government construction** (not "State works") | Budget |
| The list of waiting and running projects | **Construction queue** (not "works queue") | Construction |

## Words

- Plain English, short. Drop internal terms: "hurdle" -> "the return investors need"; "nudge" -> "incentive"; "throughput" -> "output"; "staffed run" -> "staffed"; "covers" -> say what it is.
- No unit in a label that the value already shows ("Employed / needed (thousands of workers)" -> "Workers").
- No two rows in one panel showing the same number.
- Labels in sentence case; numbers carry their unit ("a week", "levels", "%").
- Reason chips say the blocker in 1-3 words ("No room", "No workers", "Does not pay", "Reserved for investors"); the tooltip says the fix.
- Avoid "·" chains of more than three facts; split into chips or lines.
- Never show placeholder or engine words to the player ("Phase 4", "PROV", raw ids, "fix 6").
- Money per worker is shown per 1,000 workers (the unit of `bWage`); a per-head figure rounds to £0.00. (Building page productivity and average wage read £0.00 until switched, 17 Dec.)
