---
name: trade-market-lab
description: Trace Ledger of Nations trade, freight pricing, reservations, merchant inventory, route eligibility, transport production methods and recovery. Use for the trade design, standalone Market lab, stress tests and private-to-game comparisons. Excludes generic finance or unrelated commerce.
---

# Ledger trade and freight

## Approved delivery rule

Use delayed freight from native Unity 4b8b7053. Purchases can wait at origin. The lowest required service fill limits dispatch. Cargo stays in transit until its scheduled arrival at least one week later. Verify current master separately. A private timing reversal does not establish a shipped rollback.

The same-week work order, shared Pages, reservation experiments, CPU hierarchy and standalone solver are historical research. Do not apply their acceptance gates to delayed freight. For a live diagnosis track waiting goods, dispatched lots, due weeks, landed stock and actual sales separately. Keep independent fixes and 16-worker settings.

## Find the record

In Kingdom Simulator resolve the project root containing docs/ledger/design/markets-trade.md. From a protected game checkout or Perf use the desktop project under $HOME/OneDrive/Desktop/Kingdom Simulator. The installed user copy also works outside the project. Follow the project's current instructions and permissions.

- Start with [standing decisions](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/docs/ledger/design/markets-trade.md#freight), then [delayed sequence and historical proofs](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/docs/ledger/reference/trade-clearing.md).
- Read [the shared design](https://chatgpt.com/space/page_b49c3ba102a48191a36c716c012c2347) as a superseded proposal. [Implementation sections 03A–03B, 06A–06B, 08–09A and 11](https://chatgpt.com/space/page_cd73d935d880819186471de0fca4deb3) define the fractional proof, staging order and acceptance checks. The saved earlier implementation plan is in docs/ledger/runs/freight-2026-12-20. Its Earth data covers earlier rules.
- Open [Market lab](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/docs/ledger/runs/market-lab/README.md), [later experiments](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/docs/ledger/runs/market-lab/RESULTS.md) and [stress failures](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Desktop/Kingdom%20Simulator/docs/ledger/runs/market-lab/STRESS.md). The working lab lives in $HOME/OneDrive/Documents/ChatGPT/Perf/Freight evidence/Market lab. Compare revisions before mixing observations.

## Choose the right experiment

Use a disposable copy of the entire market-lab folder when regenerating reports. Scripts overwrite CSVs beside themselves. The lab only consumes synthetic data. Do not run a game replay, submit a gameplay change or assume game-time clearance from a lab request.

- Open lab.html locally. The first two tabs show the original fixed-bid auction and block pricing. Tab 03 uses clearing.js for continuous cargo, uniform weekly bills and transport method changes.
- Run python verify.py with Node 20+, Python 3.10+ and SciPy for the original 520 comparisons and stock checks. Use node cases.js for quote thresholds, capital, legacy arrivals, ledger invariants, shock pairs and productivity. Use node networks.js for overlapping integer routes, repeated clearing, quote history and path-order reversal.
- For the wider suite run node stress-net.js and node stress-routes.js. Run python probe.py last to compare a temporary rounding fix with the saved control. Never describe that candidate as installed. Preserve a failing seed, exact settings, raw series, units, exclusions and control revision. An excerpt is not a full replay.

## Historical same-week diagnostics only

1. Separate aggregate production minus use, opening shelf inventory, actual offers, funded local orders, eligible opening exports and imports already confirmed. A positive aggregate stock says little about local delivery.
2. Rebuild one candidate from its owner, source, destination, good, legs, work per unit, FX, tariff, fees and hurdle. Reprice the full uniform quantity and all affected incumbents. Check budgets before receipts. A negative next-unit gain can justify no trade even with ample transport.
3. Compare offered, protected, booked, confirmed, delivered and paid amounts. Test one service increase at a time and then the complete package. A missing seller, a withheld offer, an exhausted physical link, a closed route, scarce inputs and an owner with no cash require different remedies. Never add two independent estimates of the same cargo or shared willingness to pay.
4. Inspect ending stocks, actual receipts, inventory cost basis, source asks, destination prices, freight rates and path switches separately. Compare stable flow against the conserved-stock benchmark and also report the original control. Do not count old-price recovery alone as success. Check construction returns under All projects, competing investments, inputs and staffing before claiming investment recovery.
5. For precision regressions preserve run 1137 and the six capacity cases in probe-diff.csv. For long shortages inspect 1058 and stress-long.csv. For invisible route cycling inspect heavy-mine in stress-tail.csv. Recompute metrics using the final window defined by each suite.
6. State what is approved, modeled, privately implemented, verified on master and still unknown. Never infer a scalable global optimizer from tiny enumeration. Consult the user before changing economic mechanisms. Keep both instruction trees, skills and the archived evidence linked when updating the design.
