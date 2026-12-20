# Parallel work for the next chats

Raymond requested capacity for up to 40 agents. These are independent assignments, not running jobs. Use only as many slots as the host permits. This chat had four slots total. One coordinator owns integration, shared files and builds. If using separate chats, start each through the project guard with its own full session ID, bring the private tip into each isolated checkout, and return private commit IDs. Never share a Git index. Never submit this work to live v2.

## Common assignment

Read START-HERE.md and VERIFY.md first. Select ONE row, announce the exact files, and work on the private port. Review the actual reference implementation and the adapters in Unity/Tools/views. Keep the same order, rounding, typed-array behavior, rejection and event ordering. Move live state changes into C# and remove the replaced JS path at integration. Give the coordinator the private hash, changed files, hook signature, tests and remaining gaps. Do not edit another owner's files. Use individual parity programs until integration. Use scratch directories outside the project and isolated build outputs.

## Ownership

All paths below are relative to game. New C# files belong under Unity/Assets/Simulation unless stated. Names describe work areas, not existing APIs. Narrow actual file ownership before edits.

| # | Assignment | Start from | Evidence to return |
|---|---|---|---|
| 1 | Integration and scheduling | Player/CampaignSession.cs, WeeklySettlement.cs, Tools/settlement.mjs, week.mjs, content.mjs, Parity/Program.cs, all.mjs | Single ordered phase list and private merged build |
| 2 | Live state and typed storage | SaveEnvelope.cs, SaveArrays.cs, checkpoint.mjs | Native world with exact array widths, aliases and round trips |
| 3 | Deterministic transactions | core/tick.js, DailyClock.cs, GameDate.cs | Day checkpoints and failure isolation without worker dependence |
| 4 | Random streams and arithmetic | RandomStreams.cs, DMath.cs, core/rng.js | Exact stream states after draws, replay and reload |
| 5 | Opening command effects | opening-orders.mjs, Commands/OpeningOrders.cs | 82 handlers with callback effects and receipts under native state |
| 6 | Event cards and timers | event-triggers.mjs, core/events/cards.js | Eligible choices, expiry, chained commands and unknown kinds |
| 7 | Building recipes and run plans | core/production.js, weekly-buildings.mjs | Replace prep, recipe indexes and JS state application |
| 8 | Labour demand and wage expectations | staffing, signals, expectations, decisions views | Native staffing, forecasts and stale view handling |
| 9 | Labour allocation | matching, groups, plots, separation views | Match hiring, fired staff, plot workers and household totals |
| 10 | Labour payments and records | payments, wages, labour-records views | Exact balances and wage/cost history |
| 11 | Routes and supplier search | routes-adapter.mjs, review-offers and route-demand | Exact source order, paths, hooks and relay buffers |
| 12 | Freight and dispatch | transit, dispatch, flows, shipment-ledger | Exact delivered, queued and rerouted quantities |
| 13 | Tariffs and overseas trading | tariffs, overseas, trade-month | Identical duties, closures, purses and trade history |
| 14 | Trader settlements | trader-settlement, spoil, inventory | Exact stock ownership, cash and spoilage |
| 15 | Clearing goods | goods-clearing, clearing, core/market | Bid order, fills, prices and daily boundaries |
| 16 | Services and transport | service-clearing, transport, core/services.js | Port carting and service settlements |
| 17 | Household purchases | household-outcome, household-mix, core/households.js | Match budgets, baskets, living standards and UI purchase records |
| 18 | Population and demography | weekly-pop, monthly-population, vital, disease | Births, deaths, employment and disease history |
| 19 | Migration and cities | migration-plans, migration-limits, immigration, emigration, city | State changes, cross-border moves and reasons |
| 20 | Bank accounting | finance, bank-month, loan-service | Loan books and bank balances after all callbacks |
| 21 | Currency and bonds | currency, bullion, central-bank, bonds | Currency, debt, default and gold reconciliation |
| 22 | Public finances | taxes, budget-lines, public-services, servants | Tax bases, spending, administrative limits and wages |
| 23 | Private investment | investment, owner-planning, private-quotes | All owner slices, stale caches and project payments |
| 24 | Construction | sites, queued-builds, auto-build, switch-funding | Native commitments, progress, materials, ownership and ETA |
| 25 | Industry and ownership | firms, returns, ownership-orders | Profit, shares, foreign assets and nationalization |
| 26 | Technology | research, research-points, licences, innovation | Invention, spread, effects and versioned research IDs |
| 27 | Government and law | government-refresh, law-campaigns, law-effects | Cabinets, votes, laws, legitimacy and history |
| 28 | Movements and unrest | political-movements, revolutions, weekly-mood | Native support changes, loyalty and revolution outcomes |
| 29 | Diplomacy and power blocs | diplomatic-month, embassies, bloc-month | Treaties, influence, events and AI replies |
| 30 | AI economic decisions | treasury-desk, budget-desk, trade-desk, works-desk | Match plans and command queue after AI |
| 31 | AI political decisions | desks, civic-desk, crisis-desk, bloc-desk | Match decision dates, RNG and orders |
| 32 | Campaign progression | weekly-progress, weekly-paths, verdict | Scoring, recommendations, endings and alerts |
| 33 | Save reader and migrations | save-adapter.mjs, legacy-save, Storage, saves/envelope.js | Native decoding, axes, fresh defaults, shares, legacy government and incompatible saves |
| 34 | Forecasts, reports and warnings | worker/forecast.js, worker/snapshot.js | Match forecast text, triggers and no RNG or state mutation from inspection |
| 35 | UI and inspector data | interface, population, workforce, budget-ui views | Native view models. Coordinate with the existing UI chat |
| 36 | Nonworld presentation | Unity/Assets/Interface, Player screens | Existing UI chat owns this. Check interactions and 4K/other resolutions |
| 37 | World integration | Unity/Assets/RealEarth, CampaignAtlas, bootstrap | Existing map chat owns this. Combined campaign tests and asset restrictions |
| 38 | Source drift | diff private snapshot against v2, UI and map handoffs | Report changed behavior and independent baseline comparisons first |
| 39 | Parity and longer runs | Unity/Parity, existing check projects | Explicitly track tested scenario, seed, modes, receipt coverage and failure diagnostics |
| 40 | Desktop packaging | Unity/Assets/Editor, Tools/campaign-preview.mjs | Fullscreen clean-machine test without Node, packaged assets and licenses |

## Order and completion

Start with 1–4 and 38–39 so parallel work shares a stable native state contract. The other rows can inventory dependencies and prepare comparison cases immediately. Coordinate any overlap in files via the lead. Keep the two existing UI and map owners in place unless they hand their work off. Integrate each group in isolation and rerun affected tests. A C# kernel with a JS callback still belongs on the remaining-work list. Remove the worker only when a native session can run, inspect, save and reload every supported campaign without it. Leave performance tuning until functional parity as Raymond requested.
