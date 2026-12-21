# Weekly freight trace

> Historical record of the same-week freight experiment through 23365ff3. The restored delayed-delivery checks omit this trace. The commands below describe the archived revision only.

Control HEAD, master and merge base were fef1e825 before the port. The planning reference is 95d82029. The integration uses bd5fa8f9 for reservations and d4001050 for the transport toggle. The current private port retains the worker settings of its stable target. See [control inputs](../NativeFreightChecks/Control/manifest.json). Compare the same opening and orders with tracing off and on after clearance. Save and events must match byte for byte.

Add "freightAudit":{"run":"control-01","routes":[]} to a NativeChecks weekly input. Empty selection still emits aggregates. Supplying route keys enables those rows only. Each observed week replaces freight-audit.json. State and service indices use the service matrix layout. Balance arrays follow the save indices. Building cash includes carriers. Owners include traders. Trader flows, held stock and bank cross entries are memorandum items and must not be counted again.

## Writes in execution order

1. NativeFreight.Days commits expirations, overseas updates and Land. Due lots leave transit for held stock and state quantity or regional sale. Seed weeks contribute to Arrived without a physical receipt. NativeRoutes.Run commits route creation, retention, removal and cost fields.
2. Planner.Prepare commits averages and resets route counters. NativeFreightPlanning computes scratch targets and commits order and seed fields. Pay plans national cash scaling and emits financing reasons without debiting funds. Orders commits scaled orders, unpaid waiting stock, fill vectors and route reasons. Month end can update service floors.
3. NativeClearing.ReserveFreight calculates scratch service grants and sets temporary Booked and Bottleneck. This is a reservation calculation. Two scratch previews surround one redistribution. Only the committed book updates trader histories. Goods books commit stock, waiting lots, purchases, cash, price history and reasons. The goods snapshot follows balance flush.
4. NativeServices.Run commits fills, seller payments, service prices and statistics. The original NativeDispatch.Run committed waiting deductions, border charges, subsidies, regional payments, guarantees, transit lots, rail usage and shipment reasons. With the integrated solver, NativeDispatch.CreditInbound credits confirmed receipts before final goods settlement. Run consumes the source lots and settles freight without creating new delayed cargo. Capture precedes reservation reset. NativePosting.Settle and the rest of clearing precede the households boundary.

## Limits

Snapshots bracket these groups of writes. Cause is a diagnostic inference with one primary label per route. Goods shortfall compares reservation-eligible purchases with bought units. Unsold supply does not establish executable spare capacity. The integrated allocator adds gapCargo totals, selected freightGaps and pairSearchCuts. A missing gap entry does not establish optimality. The trace still lacks event-level receipts, cash withheld on new orders, separate exchange and subsidy postings and full reconciliation. It cannot certify the section 01 exit gate.
