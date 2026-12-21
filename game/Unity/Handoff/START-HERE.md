# Ledger of Nations Unity handover

Raymond asked this session to stop after the assigned batch. It is paused for other chats. No work is running under this session. Keep all further port work private.

## Paste into the next lead chat

> Continue the complete Unity/C# port of Kingdom Simulator, Ledger of Nations v2. Read STATUS.md, docs/ledger/design/INDEX.md, relevant code map and skills, then read game/Unity/Handoff/ on private branch session/ledger-093c07c5be6c322c. Start a new guarded private checkout with your own full thread ID. Preserve the private tip. Do not change live v2, publish, replace existing builds or add new art. Ignore tutorial. Coordinate with the map and native UI owners. Use parallel agents within the actual host limit. Prioritize the native world and eliminating the runtime Node process before performance tuning. Prove equivalence against the browser with complete saves, reasons, alerts, order outcomes, player interactions and a Windows player. Leave the reference JavaScript available for parity tests.

## Baseline

- Code checkpoint **6f6f04b9bdd9cd0d479acb0c21bb839e12a7b833**. The handover-only commit follows it. Use the branch tip or that code commit to recover.
- Existing private game folder on Raymond's PC is `C:\Users\virtu.RAYMONDPC\.codex\worktrees\ledger-093c07c5be6c322c\v2\game`. Read it as a reference. A different chat should work from its own guard path.
- Browser common ancestor **0e971d4**. At handoff, live v2 was **ed43fbc**. Compare subsequent changes before claiming current parity. In particular inspect 227d670 and ed43fbc in core/finance, households, labour, ledger, production, trade, saves/envelope.js and the worker. The new tests use this branch's browser baseline. They do not establish parity with later browser commits.
- Local private player `Unity/Builds/CampaignHandoff/Play Fullscreen.lnk` in that game folder. Runs 3840×2160 fullscreen. For current campaigns rebuild from source. Earth 1836 is the default and Aurelith is the other choice. The ignored build directory does not follow a checkout. Node 24 is installed in Program Files and still required.
- Separate Real Earth source was integrated via 0a0c7c9 including map tip 183b74a. Map chat 01a290bf-f120-7220-b0df-0448879ad971 owns combined launch, scene, camera, world assets and distribution. Its branch session/ledger-7f1e0a1a4dbcd63a has newer work. Ask which private tip is approved before merging. Do not redistribute assets or change live defaults.
- UI chat 01a2918a-6a92-7782-933a-ac81c5dca19e owns nonworld native UI Toolkit. Through Politics 0941309 is integrated as 97b101b. Pending efcb45c is a reference-only guide on session/ledger-df57ab1a68430c2b. The final native UI handoff c8acd55 follows efcb45c and includes market-ui.mjs. The UI owner reported 53 4K routes, five openings, IPC and weekly checks passed. Both private commits await integration by the next lead. Preserve both sides when merging Tools/content.mjs, settlement.mjs, CampaignDesk and InterfaceChecks. No WebView.
- Browser performance chat 01a290fb-aa70-7140-a881-d3b57228d1e2 supplied earlier timing and simulation changes. Reconcile against Git.

## Where the port stands

191 C# files tracked under Assets/Simulation. File count is not a completion percentage. The Windows player runs a hybrid simulation. There is no defensible overall percentage or completion date yet.

1. Unity owns the campaign clock, input, display, seeded openings, save assembly, slots, order queue and substantial simulation kernels. All 82 opening command types route through C#. Some effects are still applied by JavaScript. Timed orders and weekly accounting checks are wired into C#.
2. CampaignSession.cs still launches node.exe and sends JSON to Runtime/settlement.mjs. Live state and some callbacks, forecasts, UI readers and post-load work are JavaScript. WeeklySettlement.cs sequences native calls through Tools/week.mjs. Tools/views contains adapters that both project data and mutate the worker world. A view name alone does not establish what was ported.
3. SaveEnvelope.Capture reads plain state plus binary columns from Tools/views/checkpoint.mjs. SaveArrays matches dense versus sparse browser encoding. The last batch added Storage/*Migration.cs, Tools/save-adapter.mjs, native shape checks, debt history, laws, political groups, budget lines, trade, needs, staff, wealth, construction pace, mood history and weekly account resets. The generated reader still uses browser decoding, fresh defaults, ID remapping, share/centre upgrades, government rebuilding and some labour hooks. Do not bypass migrations based on saveVersion alone.
4. Next high-value work is to move ownership of live typed state, effects and the save reader into the player. Keep one durable transaction per week with six resumable breaks. Publish only after the ledger passes. A midweek save captures the opening and day cursor. openingCount separates opening orders from late commands appended after AI. Never repeat an already paid day.
5. Remaining validation includes every map in a combined player, long campaigns, manual save import/export, player choices and visual comparison, current browser drift, and offline operation with no Node runtime. Finish equivalence before optimizations. Earlier 156 weekly matches were measured before the last changes.

## Known limits

- An older browser save with a changed list of states has a possible political membership sizing and axis problem. Finance remapping normally rejects changed axes except the specific goods expansion. Verify against the browser before altering migration semantics.
- Invalid fractional territory identifiers in press_claim were reported to be rejected as unknown_state in C# while the browser can throw. Valid campaigns do not supply such identifiers. This malformed-input difference remains unverified in the final player.
- The private guard may block Git's automatic pack-refs maintenance after a successful commit. Check git status and log. Do not bypass the guard. The previous session ran private close-out, with no promotion to live v2.

Read **VERIFY.md** for tests and build instructions and **AGENT-ASSIGNMENTS.md** for the 40 proposed roles. Paths inside Unity in those files are relative to game/Unity unless a command starts at game.
