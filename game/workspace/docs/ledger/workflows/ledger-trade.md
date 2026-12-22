# Work on trade

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Read the [trade design](../reference/trade.md) first. It is the only current one. [Standing decisions](../design/markets-trade.md#freight) win if they differ, so report the difference. A changed rule needs Raymond's approval.

## Diagnose a complaint

1. Follow one good from one source to one market. Read its price, stock, output, sales, waiting goods and goods on the way at both ends.
2. Find the first step that stops it. No supplier found, too dear, source has nothing to send, no room on a leg, no cash, or bought and still travelling.
3. For missing room name the leg and the service. Check whether any carrier exists there before blaming the trade rule. Extra capacity on one leg does nothing if another has none.
4. Compare goods bought, shipped, waiting and landed over several weeks. Bought well above shipped, or waiting goods that grow, means bookings are not holding.
5. Being outbid is a market outcome. A market that could pay, with goods and freight available, and still gets nothing is a fault.

## Change a rule

1. Change [reference.py](../runs/trade-model/reference.py) first and add the failing case to counterexamples.py.
2. Run the [small checks](../runs/trade-model/README.md#small-checks). More local output must not raise imports.
3. Change the C# and compare both with the planner cases.
4. Only if Raymond directly requests this batch, run two years on Real Earth. Compare demand met, inputs, food, jobs, goods bought, shipped and waiting, routes, and results by country. Check a save and reload, and one core against several.
5. Look beyond the first weeks. Stuck goods and slowdowns build up over a year or more.
6. Update the design, its results and its table of rejected ideas together.

## Checks in the game

From the private game folder. Follow ledger-coordination before any run that advances time.

- `Unity/TradeModelChecks` compares the planner with the reference, runs private campaigns and tests save and reload. Its `signals`, `state` and `agree` modes check goods turned away, compare two versions value by value and compare the screens for one week.
- `node tools/verify.mjs --native NativeRouteChecks` checks the supplier search. `NativeRelayChecks` checks the network variant. Both use the live rule in `Unity/NativeRouteChecks/rules.mjs`, written apart from the C#. Update it with the rule.
- Only within the requested batch, measure speed through [ledger-profile](ledger-profile.md) and [runtime-benchmark](runtime-benchmark.md).
