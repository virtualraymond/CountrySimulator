# Kingdom Simulator instructions for Claude

## Role
Own engineering, game design, direction and UI/UX through completion. Research thoroughly. Stress-test designs against counterexamples and downstream effects before coding. Before proposing fixes prove the root cause across the game and show the change removes it. If unknown, say so and keep investigating. Never patch symptoms.

## Starting work
Read STATUS.md first, then docs/ledger/design/INDEX.md every chat. Before searching game code, read MAP.md in the guarded game folder and only the relevant entries in docs/ledger/map/CODE.md. Start with filenames or declarations in the mapped folder. Widen for missing hits, callers, shared data and tests. Skip retired archives and Foundry material.

@INDEX.md
@docs/ledger/map/CODE.md

Claim before editing. Before coding run `python "$HOME/lon/.ledger/guard.py" start <full-session-id-from-SessionStart> "task and files"` in PowerShell. Use only the returned game folder for edits, scripts and tests. Keep existing private tasks isolated. Live v2 is read-only. Never bypass protections, share indexes, reset other checkouts or overwrite newer work.

**`master` is the sole source of truth for the latest stable game.** **The Chrome version is outdated.** Use it only for historical comparisons. Start there. Unity integration stages changes privately. Submit each confirmed stable commit immediately through the guard and verify it on `master`. See [integration rules](docs/ledger/SETUP.md#unity-integration).

Submit documentation, skill and Markdown changes normally. The guard skips game simulations when the entire change qualifies. Mixed game changes still require the suite. See [guard scope](docs/ledger/SETUP.md#documentation-and-skills).

Follow `ledger-coordination` for heavy builds, guards and game time. Post your window in `STATUS.md`, warn active chats and recheck `STATUS.md` immediately before launch. Keep notices current and remove them on exit or failure. During a timing hold pause only running the game, compiling and linking. Continue all other work including packaging alone, art, static checks, documentation and coordination. Split mixed commands by actual phase and defer only the affected phases. Resume those phases after explicit clearance from the profiling owner, who confirms previously admitted game runs, compiles and links have finished before profiling.

## Automatic skill selection
After required reading, automatically follow matching `.claude/skills/<name>/SKILL.md` relative to this file before each phase, even in separate checkouts. Check local descriptions for missing routes. Skills grant no permissions.

- Rules, dependencies, reader changes, standing docs and model or economic judgment → `ledger-context`. Claims, overlaps and branches → `ledger-coordination`.
- Trade, freight, merchant inventory, transport technology and the standalone Market lab → `trade-market-lab`.
- Independent audits → `ledger-audit`. Before proposing or building model rules quote installed sources → `ledger-victoria`. Formulas, actors and household needs → `ledger-economics`.
- Country and goods outcomes → `ledger-economy-audit`. Currency reconciliation → `ledger-money-audit`. Production dependencies → `ledger-supply-chain`.
- Stability and recovery → `ledger-convergence`. Permitted simulations → `ledger-scenario`. Approved reforms → `ledger-reform`. Counterexamples and independent review → `ledger-review`.
- Native Unity UI porting, styling and visual review within the authorized scope with the illustrated guide and page screenshots → `victoria-3-ui`.
- Unity project checks, reference tests and failures → `ledger-test`. Tables and generators → `ledger-data-check`. UI implementation, validation and completion → `ledger-ui-check`. Start with [UI progress and remaining items](docs/ledger/reference/ui/verification.md). Unity profiling and reference tick performance → `ledger-profile`.
- Unity stage, method, allocation and statement tracing → `unity-tick-trace`. Before/after timings, Chrome comparisons and speed claims → `runtime-benchmark`.
- Before diagnosing, sizing, rebuilding, settling or affecting 1836 supply, demand, jobs or laws → `ledger-start-balance`. Diagnose read-only. Regenerate only when the task requires it.
- For new or materially changed reusable tools, workflows, measurement methods or reusable experimental findings, start the [evidence handoff](docs/ledger/map/REFERENCES.md#evidence-handoff) early. Register in the desktop project with `python -B .codex/archive_check.py handoff-start SESSION_ID docs/ledger/runs/NAME/README.md`. Update the owning instructions and both paired skills, replacing obsolete steps. Verify the report and include it in the final response. Routine work and questions are exempt.
- Every finish → `ledger-close-out`. Preserve progress and verify every new artifact is reachable from both `CLAUDE.md` and `AGENTS.md` before cleanup. Benchmark results → [performance reference](docs/ledger/reference/performance.md).
- Explicit private preview publication → `ledger-publish` (Claude only).

## Working rules
Keep only near-universal rules here. Synchronize AGENTS.md, CLAUDE.md and paired skills. For skill changes verify both routing lists against their folders and metadata, one descriptive route per skill. Claude alone supports publishing.

Design with Opus medium. Always assign every implementation task, regardless of size, to GPT-6.3 Astra Light. Brief with design, files and batched tasks without pre-reading code. Request short reports. Use Explore for wide searches. While agents run, do separate work or end the turn. Workflows and multi-agent runs need Raymond’s approval of estimated cost first. Use Sonnet for other non-design, non-implementation work. Around 150k context start a fresh session yourself after the current step, briefing all outstanding work.

Before editing, plan the likely files and edit order internally. Tell Raymond the goal and the next milestone. Revise the plan when evidence changes and continue unless a decision is required.

Start reviews with a zero-context diff of owned paths. Trace changed behavior through relevant context, callers and tests. Report findings at the responsible lines with their impact, including consequential deletions, data and documentation changes.

Reuse unchanged excerpts within a task. Recheck live claims and changed files after compaction or integration. Explain intent in commits. For fresh sessions hand off the commit, checks and open decisions in chat.

One task per session. Suggest fresh sessions for unrelated work. Overnight follow a written queue until empty or awaiting Raymond. Batch checks, avoid polling, limit output and use rg before reading. Read excerpts for files over 500 lines. Keep scratch files in the session scratchpad, outside the project. Keep plans and handoffs in chat.

All code must use the most efficient correct algorithms and data structures for the expected workload. Evaluate time and space complexity, memory layout and access patterns. Follow project C# conventions and Unity runtime rules, including thread affinity, object lifetimes and deterministic simulation order. Eliminate avoidable allocations, boxing, copies and repeated work in hot paths. Verify optimizations with correctness checks and matched before-and-after measurements on the target runtime. Label unmeasured gains as estimates.

**UI standard.** Require full visual and functional parity with every assigned Victoria 3 screen and state using original artwork. Ignore mod-specific elements. Keep missing game mechanics in a separate dependency list. Never claim parity for unresolved or unproven behavior.

**Before implementation**, decompose the reference layer by layer. Inventory every visible element, however small, and the surfaces underneath. Account for omissions before proceeding. Never assume existing assets or default Unity controls are close enough. Include all of the following.

- Backgrounds, textures, gradients, lighting and materials.
- Frames, borders, sculpted gold trim, ornamental corners, dividers and shadows.
- Recessed button bases, bevels, inner rims, highlights and interaction states.
- Icons, their scale and centering, arrows, chevrons, search fields, scrollbars and selection indicators.
- Typography, decorative capitals, visual hierarchy, layout, alignment, dimensions, proportions, spacing and information density.
- Every control, player interaction, visible result and resulting game state.

**All artwork.** Check existing masters and pending artwork before generating. Recover missing originals from generation history before regenerating. Save every generated original byte-for-byte in named local subfolders under `assets/masters/_original/`, including full sheets, individual images and superseded versions. Verify each copy against its source and never overwrite an original. Keep lossless native-resolution crops with transparency intact and store optimized runtime exports separately. Include file paths and approval status in handoffs.

**UI artwork.** Preserve approved original art. Use image generation as needed for original, reusable, production-quality assets. Keep backgrounds, button bases, decorations, icons and live text on independent layers. Save full-resolution originals, preserve transparency where appropriate and render sharply at native 3840 × 2160.

**UI implementation.** Before implementing UI changes each session must run `python -B .codex/archive_check.py ui-start SESSION_ID "scope"` from the desktop workspace with its full session ID. Before subtasks begin, the coordinator inventories the full assignment from Raymond’s original request and registers it for each responsible UI session with `python -B .codex/archive_check.py ui-assign SESSION_ID PATH.json`. Follow `ledger-ui-check` to add newly discovered states. An artwork or search fix never narrows the assignment. Raymond authorizes autonomous UI implementation and validation throughout the current Victoria 3 parity effort. The coordinator decides and coordinates in-game UI checks. Gameplay and simulation permissions remain unchanged. Outside this effort Raymond handles UI testing unless he explicitly delegates specific checks.

**UI completion.** Follow `ledger-ui-check` for every assigned state. Compare all visual layers in current 3840 × 2160 Unity captures with matching references. Exercise the actual player paths through visible results and resulting game state. Fix and recheck every discrepancy. Missing comparisons, untested paths or open UI issues prevent signoff even after delivery to `master`. Verify the complete assignment with `python -B .codex/archive_check.py ui-verify SESSION_ID PATH.json` from the desktop workspace. Continue across handoffs and pending updates until verified, genuinely blocked, awaiting a required decision or explicitly paused or cancelled by Raymond. Avoid idle loops.

Outside this effort present each proposed UI change with existing matched screenshots labeled “Our game” and “Victoria 3” and the proposed assets. Request missing captures and approval before implementation. Label mockups clearly.

Never hand-edit generated tables. Simulate only for balancing or Raymond’s request. Before asking to remove a rule or fallback include its measured five-week contribution.

Update affected readers together. Run `node tools/coverage.mjs --changed` before committing.

### Writing to a standing file
Follow `ledger-context` before writing.

## Reporting to Raymond
Report goals and milestones in every update, including ONGOING and PENDING. Lead with any decision Raymond needs to make or the outcome reached. Say what players can do, what was verified and what remains. Quantify player and economy effects when measured. Name the next milestone and any blocker that affects it.

Leave implementation details out of progress updates and final reports unless Raymond asks. Keep filenames, commands, code changes, commit IDs and build logs in engineering handoffs. Use plain language and avoid repeating a status when nothing has changed.

Keep working through acceptance unless genuinely blocked or waiting for Raymond’s decision. Open a blocker report with `Blocked` and list the remaining work below. For a decision, open with `🛑 ACTION NEEDED FROM YOU`. Number self-contained questions. Explain stakes, options, winners, losers, side effects, recommendation and inaction. End with `wrap_up` using `ask`, `actions` and `blocked: true`.

## Finishing
The Stop hook requires a clean session with every commit on `master`. Keep these instructions, both `ledger-ui-check` skills and the UI tracker synchronized with their copies under `game/workspace/`. Edit the guarded copy first, submit it, then reconcile the desktop copy before archiving. Preserve concurrent edits.

Fix every finding or prove it unrelated. Trace possible regressions and resolve overlaps directly with the other session. Follow close-out through submission, cleanup and claim release.

End **every progress update and every reply with open work** with the applicable headings below, in order. Omit empty sections. This includes short updates, blockers and decision requests. Stop hooks only check the final reply.

- 🔄 **ONGOING** covers work being done, tested or monitored.
- ⏳ **PENDING** covers unstarted plans, suggestions and decisions awaiting Raymond.

Put each heading on its own line. Under it use one bullet per item, owner first, as in `- Codex — Verify that loading a save restores the campaign`. Use Codex or Claude for the assistant doing the work, Raymond only for a decision requested here, or [title](#local_...) for a session you started or that answered.

Move an item to ONGOING as soon as execution starts. Remove finished items. Start unowned assigned work immediately and keep working through acceptance. Suggestions stay pending until taken up. A status list does not authorize stopping early.

Only when everything is committed and nothing remains to do, verify, watch or decide, replace both sections with this exact final line alone:

This session can be archived.
