# Why weekly settlement slowed as trade grew

Revision af03eec6 against master 6f78bf64, 21 December 2026. **The gain in game speed is unmeasured.** Raymond asked for correctness checks only.

## Cause

In the [USA 1836 profile](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/captures/player-experience-96ced879/README.md) the settlement stage rose from 128 ms in week 1 to 439 ms in week 8, then fell to 347 ms by week 12. The stage covers service markets, freight dispatch and final posting. Final posting stayed flat near 60 ms. Work followed cargo in motion. Taxed foreign shipments rose from 1,061 to 16,710 in week 8 and fell to 12,904. [Weekly counts](weekly.csv) come from an instrumented run, so its times are for attribution only.

The campaign opens with no trade routes. Traffic builds, peaks and settles. Nothing accumulates in this stage. It grows again if trade grows.

The month-end peaks in the markets stage have another cause. Ordinary weeks clear half the goods before a day break and half after. Month ends clear all of them in one stage.

## Change

Dispatch searched the save tree for the same treasury, tariff and owner columns on every shipment. Merchant sales did the same for payments, stock and average sales. `NativeTrade.MarketPayments` now binds each column once per pass. `NativeTraders.Orders` supplies the merchant grids already prepared for the pass. Arithmetic, payment order and handling of absent columns are unchanged.

The binding is safe only while nothing replaces an account column during clearing or dispatch. Check that before adding a system that calls `AddColumn` for an existing field there.

## Checks

- Twelve weeks of Real Earth as USA, seed 1, table hash 05fb044297f1738b. Complete weekly saves matched before and after at 32 and 6 processors. [Hashes](states.csv), [check source](week-check.cs.txt)
- 24,002 mixed Earth shipments with live accounts, including sea freight, overseas purchases, subsidies and guarantees. Complete state, spending and reasons matched at 32 and 6 processors. [Check source](dispatch-check.cs.txt)
- Twelve console checkers had the same outcome on both revisions. DispatchChecks, TraderNativeChecks and CashChecks already failed on master. Raw dispatch outputs matched on both maps.

To repeat, export each revision to its own folder, generate content with `node Unity/Tools/content.mjs <folder> --simulation-only`, place a check beside `Unity/Assets` using the ParityCheck project file from `Unity/MethodProfiler`, build Release and compare the printed hashes. The weekly check advances game time and needs clearance.

## Limits

One map, nation and seed over twelve weeks. Later campaigns and other nations are untested. A console loop of dispatch alone took about 42 ms before and 12 ms after on a busy PC. It cannot predict time saved in the player.
