# Ledger of Nations v2 | Local implementation decisions

## 16 December 2026 · Prices and input shortages

Producer decision for goods pricing, production, construction and investor shortage estimates. Supersedes price smoothing, early edge snapping, gradual input fill penalties and completion conditional on delivery of every material. See core/market/CONTRACTS.md and core/finance/CONTRACTS.md.

Use the local base price. After weekly clearing, adjust from base by 75% times net demand divided by the smaller side, clamped to ±75%. Equal or empty books quote base. A lone side quotes its corresponding extreme. Retain statutory caps and freight floors.

At +75%, an input shortage halves otherwise feasible throughput once, even for several scarce inputs. Below the ceiling, incomplete deliveries alone impose no throughput cut. Factories use the quote when their first output posts. Construction uses the current quotes for outstanding materials. Completion depends on work and time. Record only actual purchases and deliveries. Wages, financing and staffing still matter.

The market and building planner distinguish the price threshold from unfilled orders. Investment forecasts apply a single ceiling signal using the last monthly observation. Existing private investment limits are unchanged.

Verified with isolated checks and a two-week interface check. The producer will assess campaign results. Earlier construction outcomes predate this rule.
