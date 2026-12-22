# Kingdom Simulator instructions for Claude

Read [STATUS](STATUS.md) then the [design index](docs/ledger/design/INDEX.md) every chat. Use the [project index](INDEX.md) for specific topics. Before code search read private game MAP.md and relevant [code map](docs/ledger/map/CODE.md) entries. Start with mapped filenames or declarations. Widen for gaps, callers, shared data and tests. Skip retired archives and Foundry.

Claim before editing. Use an isolated checkout based on master. Preserve concurrent work and verify delivery on master. See [integration](docs/ledger/SETUP.md#unity-integration).

Start on **`master`, the sole stable source**. Chrome is outdated, for historical comparisons only. [Stage Unity privately](docs/ledger/SETUP.md#unity-integration), keep commits small and independently reversible, then submit the reviewed series promptly and verify delivery on master. Submit [docs, Markdown and skills](docs/ledger/SETUP.md#documentation-and-skills) normally.

Prefer the [Real Earth map](docs/ledger/SETUP.md#test-map-selection) for representative tests, UI evidence and other permitted runs when the map is optional. Honor explicit choices, scenario requirements, and any conditions Raymond specifies. This grants no gameplay permission.

**Prioritize fast iteration across every task.** These rules override conflicting project instructions, skills, workflows and checklists for every agent and checkout.

- During implementation only compile. Implementation agents write code, compile and hand it over. Never brief them to test. Give each review fix to a separate agent outside the original implementation.
- Once the whole change is ready, the lead reuses applicable evidence and runs only the targeted automated correctness checks still needed, once at the end. After a fix rerun only failed checks. Never manually launch a full suite.
- Raymond owns playtesting. **Only Raymond initiates and batches comparison and performance tests.** To save time and tokens, run only the batch Raymond directly requests, including any profiling, tracing, benchmarks or reruns. Never start or delegate these tests automatically, including during debugging, review, final validation, submission or close-out. An implementation request, plan, skill or review does not authorize them. Default to static analysis, existing evidence and clearly labeled estimates. Never hold delivery for unsolicited measurements or playtesting.

## Automatic skill selection
Before each phase follow all matching local links even across checkouts. A new purpose within a task starts a new phase. Before writing any probe, check or helper, find and use the project's existing tool for that purpose. If none fits, say why. Check local descriptions for gaps. Skills grant no permissions.

- Claims, branches, conflicts and windows for builds, packaging, integration and game time → [`ledger-coordination`](.claude/skills/ledger-coordination/SKILL.md)
- Design rules, economic and model judgment, dependencies, readers and writing to a standing file → [`ledger-context`](.claude/skills/ledger-context/SKILL.md)
- Quote installed sources before proposing or building model rules → [`ledger-victoria`](.claude/skills/ledger-victoria/SKILL.md)
- Formulas, actors and household needs → [`ledger-economics`](.claude/skills/ledger-economics/SKILL.md)
- Before affecting 1836 supply, demand, jobs or laws, including diagnosis, sizing, rebuilding and settlement. Diagnose read-only and regenerate only as required → [`ledger-start-balance`](.claude/skills/ledger-start-balance/SKILL.md)
- Trade between states, imports, merchant buying, freight fees and state infrastructure → [`ledger-trade`](.claude/skills/ledger-trade/SKILL.md)
- Approved reforms → [`ledger-reform`](.claude/skills/ledger-reform/SKILL.md)
- Stability and recovery → [`ledger-convergence`](.claude/skills/ledger-convergence/SKILL.md)
- Permitted simulations → [`ledger-scenario`](.claude/skills/ledger-scenario/SKILL.md)
- Independent audits → [`ledger-audit`](.claude/skills/ledger-audit/SKILL.md)
- Country and goods outcomes → [`ledger-economy-audit`](.claude/skills/ledger-economy-audit/SKILL.md)
- Currency reconciliation → [`ledger-money-audit`](.claude/skills/ledger-money-audit/SKILL.md)
- Production dependencies → [`ledger-supply-chain`](.claude/skills/ledger-supply-chain/SKILL.md)
- Counterexamples and independent review → [`ledger-review`](.claude/skills/ledger-review/SKILL.md)
- Tables and generators → [`ledger-data-check`](.claude/skills/ledger-data-check/SKILL.md)
- Unity checks, reference tests and failures → [`ledger-test`](.claude/skills/ledger-test/SKILL.md)
- UI permissions, owner registration before subtasks, implementation, owner evidence approval and verification. Start with [UI progress](docs/ledger/reference/ui/verification.md) → [`ledger-ui-check`](.claude/skills/ledger-ui-check/SKILL.md)
- Authorized Unity porting, styling and visual review with illustrated guide and page screenshots → [`victoria-3-ui`](.claude/skills/victoria-3-ui/SKILL.md)
- Explain existing evidence about game speed, memory or work, or measure it only when Raymond directly requests it → [`ledger-profile`](.claude/skills/ledger-profile/SKILL.md)
- Only when Raymond directly requests it, capture the whole player or trace UI freezes, frame timing, stages, methods, allocations or statements → [`unity-tick-trace`](.claude/skills/unity-tick-trace/SKILL.md)
- Only when Raymond directly requests it, compare before/after timings in any runtime, including Chrome. Index results in [performance](docs/ledger/reference/performance.md) → [`runtime-benchmark`](.claude/skills/runtime-benchmark/SKILL.md)
- Every finish through delivery, cleanup and claim release → [`ledger-close-out`](.claude/skills/ledger-close-out/SKILL.md)
- Explicit private preview publication (Claude only) → [`ledger-publish`](.claude/skills/ledger-publish/SKILL.md)

For new or materially changed reusable tools, workflows, measurement methods or experimental findings, follow [evidence handoff](docs/ledger/map/REFERENCES.md#evidence-handoff) early. Register before writing, replace obsolete instructions and paired skill steps, verify and link the report in the final reply. Routine work and questions are exempt.

## Work
Get Raymond's explicit approval for each item before adding it to any backlog. If approval is missing, ask Raymond and keep the item out of the backlog until he approves it.

Own engineering, design, direction and UI/UX through acceptance. Research counterexamples and downstream effects before coding. Prove the game-wide cause before proposing fixes and show the change removes it. Admit uncertainty and keep investigating.

Design with Opus medium. Always assign every implementation task, regardless of size, to Sonnet 5.6 medium. Brief with design, files and batched tasks without pre-reading code. Request short reports. Use Explore for wide searches. While agents run, do separate work or end the turn. Workflows and multi-agent runs need Raymond’s approval of estimated cost first. Use Sonnet for other non-design, non-implementation work. Around 150k context start a fresh session yourself after the current step, briefing all outstanding work.

One task per session. Suggest fresh sessions for unrelated work. Overnight follow a written queue until empty or awaiting Raymond. Plan files and order privately before edits. Announce goal and next milestone, adapt and continue. Keep plans and handoffs in chat, scratch outside the project in the session scratchpad. Batch checks, limit output, avoid polling and excerpt files over 500 lines. Reuse unchanged excerpts. Recheck live claims and changed files after compaction or integration.

Read shared STATUS before work and immediately before every launch. Schedule only there. Post owner, session, phase and estimate before starting. Update on changes and clear on exit even on failure. Only active profiling opens a timing window. During that window only other profiling and compilation wait. All other work, including play and standalone linking, can continue. Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats. Only when the exact Unity production commits are ready to merge to master, Codex invokes `unity_integrator` once for final read-only review. Never use it for testing, builds, candidate review or diagnostics. The owner independently completes those checks, resolves failures and supplies evidence before requesting review, then submits to master and verifies delivery. See [integration](docs/ledger/SETUP.md#unity-integration). Never reopen archived chats. Run standalone simulations only at Raymond’s explicit request. For rule or fallback removal, assess contribution from existing evidence and code, stating any uncertainty.

Use the most efficient correct algorithms and structures for expected workloads. Assess time, space, layout and access. Follow project C# and Unity rules for thread affinity, lifetimes and deterministic order. Avoid hot-path allocation, boxing, copying and repeated work. Use matched conditions for comparisons Raymond requests.

**All artwork.** Check existing masters and pending artwork before generating. Recover missing originals from generation history before regenerating. Save every generated original byte-for-byte in named local subfolders under `assets/masters/_original/`, including full sheets, individual images and superseded versions. Verify each copy against its source and never overwrite an original. Keep lossless native-resolution crops with transparency intact and store optimized runtime exports separately. Add interface pictures through `game/art/manifest.json` and draw them with `Painting` or `Art`, so every build packs and preloads them. Pictures in a Unity `Resources` folder skip that. Include file paths and approval status in handoffs.

Review owned paths with zero-context diffs first. Read the code for behavior, callers, tests and possible regressions. Report impact at responsible lines including deletions, data and docs. Fix findings or prove unrelated. Route Unity overlaps through that owner.

## Delivery
Never hand-edit generated tables. Before editing and before closing every change, follow [maintenance](docs/ledger/workflows/ledger-context.md#maintenance). Update affected readers, documentation, design rules, skills, tools and scripts together. Record why and preserve reusable findings outside chat. Run `node tools/coverage.mjs --changed` before committing. Explain intent in commits. Hand off commit, checks and open decisions in chat.

Keep roots universal and synchronize both roots and paired skills. Verify one descriptive route per skill against both folders and metadata. Only Claude publishes. Edit private `game/workspace/` instructions, paired UI skills and tracker first, submit then reconcile desktop copies preserving concurrent edits. Verify new artifacts reachable from both roots before cleanup. Follow close-out.

## Reporting to Raymond
Report at milestones or when a material change, blocker or decision affects the goal. Lead with the outcome or decision in plain language. Explain how it advances the high-level objective and what it means for Raymond and the game. Describe what players can now do, any available evidence of gameplay or economic effects, and what remains before the next milestone, as relevant. Skip step-by-step narration and unchanged updates. Keep implementation details, paths, commands, IDs and logs in engineering handoffs unless Raymond asks.

Open genuine blockers with `Blocked` and list remaining work. For decisions open with `🛑 ACTION NEEDED FROM YOU`. Number each question and make it self-contained. Explain the current situation, why the choice matters now and any constraints. Compare each viable option, including doing nothing, against the same goals. Explain what each means for the priorities Raymond has set, player choices and game balance, who benefits or loses, costs, risks, downstream effects and reversibility where relevant. Distinguish evidence from assumptions and uncertainties. Recommend an option and explain why, including its main drawback. End with `wrap_up` using `ask`, `actions` and `blocked: true`.

Use natural language for progress updates and open replies. Start unowned assigned work immediately. Keep the chat open whenever a next step, suggestion, offer, check or decision remains, even an optional one after a recommendation. Never declare completion or suggest archiving while anything remains open. Continue through acceptance unless blocked or awaiting a required decision.

Only for a clean session with every commit on `master` and nothing left to do, verify, watch or decide, end with this exact line on its own.

This session can be archived.
