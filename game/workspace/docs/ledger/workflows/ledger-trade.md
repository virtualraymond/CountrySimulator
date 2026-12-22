# Work on trade

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Read the [trade design](../reference/trade.md) first. It is the only current one. [Standing decisions](../design/markets-trade.md#freight) win if they differ, so report the difference. A changed rule needs Raymond's approval.

## Diagnose a complaint

1. Follow one good from one source to one market. Read its price, stock, output, sales and goods on the way at both ends.
2. Find the first step that stops it. No supplier found, too dear, source has nothing to send, infrastructure full, no port, no cash, or bought and still travelling.
3. For full infrastructure name the state. Read what it uses, what roads, railways and ports supply there, and its fee. Either end can be the full one.
4. Tell cash from space. Merchants' cash cuts orders first, then space is shared out.
5. Being outbid is a market outcome. A market that could pay, with goods and infrastructure available, and still gets nothing is a fault.

## Change a rule

1. Change [flat_model.py](../runs/trade-model/flat_model.py) first and add the failing case to flat_cases.py.
2. Run the [small checks](../runs/trade-model/README.md#small-checks). More local output must not raise imports.
3. Change the C#. The planner cases compare only the auction between blocks. Fees, infrastructure and matching are checked in the C# by the `rules` mode below, which advances game time.
4. When the whole change is built and Raymond has asked for the run, check once on Real Earth and Aurelith that every rule holds each week, goods and money balance, and a save reloads identically.
5. Balance is separate work. Compare food, jobs and output only when the task is balance.
6. Update the design, its results and its table of rejected ideas together.

## Checks in the game

From the private game folder. Follow ledger-coordination before any run that advances time.

- `Unity/TradeModelChecks` compares the planner with the reference, runs private campaigns and tests save and reload. Its `rules` mode plays a campaign and checks every shipment each week against the freight rules with its own formulas. Once a trade change is complete, build it with `dotnet build Unity/TradeModelChecks -c Release -o OUT`, then run `dotnet OUT/TradeModelChecks.dll rules CONTENT MAP SEED WEEKS`. `reload CONTENT MAP WEEKS MORE` checks that a saved campaign plays on identically.
- Speed is measured only when Raymond asks, through [ledger-profile](ledger-profile.md) and [runtime-benchmark](runtime-benchmark.md).
