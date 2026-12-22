# Ledger of Nations setup

Start with [STATUS](../../STATUS.md) and the [design index](design/INDEX.md). Record approved decisions in the owning topic. The old Claude Doc is archived.

## Where things live

Use the private folder returned by the [checkout procedure](../../.agents/skills/ledger-coordination/GUIDE.md). Read MAP.md there and the relevant [code map](map/CODE.md) entries. Unity lives in Unity/, tables in data/tables/ and starts in data/aurelith/. Keep ~/lon/v2 available for integration. Chrome and its preview are historical references only.

## Shared schedule

Read the live desktop [STATUS](../../STATUS.md) before work and immediately before every launch. Use it alone for scheduling. Only active profiling opens a timing window. During that window only other profiling and compilation wait. All other work, including play and standalone linking, can continue. Follow the [notice procedure and helper checks](../../.agents/skills/ledger-coordination/GUIDE.md#simulation-notices). Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats.

Raymond owns playtesting. Only Raymond initiates and batches performance tests, benchmarks, traces, profiling and runtime comparisons. All measurement instructions below apply only within his explicitly requested batch. Never launch them automatically for debugging, review, submission or close-out. Reuse existing evidence and default to static analysis and labeled estimates.

## Test map selection

Use **Real Earth** by default for representative testing, UI evidence and other authorized runs when the test supports a choice of map. Follow Raymond’s explicit map choice. Keep scenario-specific checks on their required maps, including Aurelith fixtures. For requested comparisons preserve the map, seed, starting state and other matched conditions across benchmark comparisons. This preference grants no permission to launch, simulate or advance game time.

## Unity integration

Raymond selected **`master` as the single stable source of truth** on 20 Dec 2026. Resolve `git rev-parse refs/heads/master` at the time of use. Local master aliases refs/heads/v2. Preserve the alias and backing branch. Deliver once and verify the result.

Use ordinary Git. Give each concurrent session a unique branch and worktree. From the repository run `git worktree add -b codex/TOPIC ../TOPIC master` and work in its game folder. Stage owned paths with `git add -- PATH` and review `git diff --cached` before committing. At delivery verify the integration checkout is clean, on v2 and still at the approved master base. Merge with `git merge --no-ff codex/TOPIC`. Inspect both parents and verify ancestry. To undo a merge use `git revert -m 1 MERGE_SHA` after reviewing subsequent changes. Keep history and other worktrees intact.

1. **Start from master.** Read STATUS, record ownership in STATUS and run the read-only check in ledger-coordination from the private game folder. Record the full master SHA and current HEAD. Use master for documentation, new work and stable measurements. Label historical or experimental revisions explicitly.
2. **Keep integration private.** A clean session behind master can run `git merge --ff-only master` inside its own private checkout. For divergent history inspect both sides and reconcile privately. Use the current delivery owner’s own private branch for integration checks. A private tip is staging only. Preserve local work and never reset or write through another session's index.
3. **Prepare the production commits independently.** The requesting session owns its private checkout and submission unless explicitly reassigned. Only the owner edits that checkout. Re-read the tip, isolate the exact ordered production commits, exclude private experiments and reconcile overlaps by content. Keep commits small and independently reversible for fast iteration. During implementation only compile. The requesting owner handles builds, candidate review and correctness checks independently. Resolve conflicts, regressions and unexplained failures before requesting final review. Document unchanged baseline failures with evidence. Never invoke the integrator for testing or preparation, even when integration was requested.
4. **Confirm stability on the combined change.** Require a clean checkout, coverage and mapped files. The lead reuses applicable evidence and runs only outstanding targeted automated correctness checks once at the end. Never manually launch a full suite. Record evidence and gaps. Only run standalone simulations at the explicit request of Raymond.
5. **Review only when ready to merge to master.** After steps 1–4, Codex invokes [unity_integrator](runs/Unity-integrator/README.md) once for final read-only review of the ready Unity change. Provide the full base and ordered production SHAs, exclusions, net files, validation results and evidence paths. Wait for review. The owner resolves findings and reruns only failed checks independently. Never delegate testing or invoke the role recursively. If unavailable, disclose the fallback and apply the same checklist locally. Other clients use that checklist directly. Documentation-only submissions skip this role.

   **Deliver promptly.** Integrate the reviewed series into local master from a clean checkout. Reconcile concurrent changes privately and reuse valid evidence for unchanged behavior. Preserve the backing branch and existing work. External pushes and player releases require separate authorization.
6. **Prove delivery.** Run the coordination check with `--delivered FULL_INTEGRATED_SHA` and record the resulting master SHA. If integration fails or the check fails, keep the work open, record the SHA, owner and blocker in STATUS, resolve it privately and retry. Clear the blocker only after verified delivery. Recheck after concurrent updates. If the owner is inactive, arrange a fresh handoff without messaging archived sessions. Never silently switch targets.

## Unity backends

Raymond chose IL2CPP for both profiling and gameplay on 20 Dec 2026. Use Release for rapid diagnostic iterations and Master for playable builds and final timing measurements by default. Keep diagnostic probes in an isolated staged copy. Check the backend before compiling even when a checkout inherits old settings. Verify the selected compiler configuration in the build log and confirm the Windows player has GameAssembly.dll and Ledger_Data/il2cpp_data/Metadata/global-metadata.dat without MonoBleedingEdge.

Keep compiler configuration, backend and probes in the report. Compare like configurations, separate build latency from gameplay time, and keep historical Mono measurements separate. If IL2CPP is unavailable, report the build problem instead of silently switching backend.

## Run and test

Check [coordination and permissions](../../.agents/skills/ledger-coordination/GUIDE.md) before launches. Choose [native tests](../../.agents/skills/ledger-test/SKILL.md) and [UI checks](../../.agents/skills/ledger-ui-check/SKILL.md) for the affected behavior. Preserve the preceding save and orders for player failures. Check tool callers before changing exports.

- **Line endings:** core files are CRLF, `ui/` and `worker/` files are LF. Keep each file's endings.
- **Git:**
  - Record the session ID, scope and ownership in STATUS. Use an isolated checkout. Never push unless Raymond asks.

## Stop hooks

Keep the chat open whenever a next step, suggestion, offer, check or decision remains, even an optional one after a recommendation. Never declare completion or suggest archiving while anything remains open. Desktop Codex and Claude no longer register Stop or SessionStart hooks. Claude still runs the PostToolUse map hook. The scripts remain available for manual checks. Review prior commitments yourself and follow the desktop close-out rules.

- **One-time review.** Perf and Simulation use their own hooks for archive sign-off and registered completion. Ordinary chat skips this review. Answer internally by inspecting actual changes against [maintenance](workflows/ledger-context.md#maintenance), correcting missing or stale knowledge, verifying the result and retrying completion. Never send Raymond the questions or add a review ritual to the reply.

- New [reusable work registrations](map/REFERENCES.md#reusable-work), including reusable scripts, add a check for the linked Maintenance bullet in `## Reuse`. Earlier records keep their original checks. Verify [maintenance](workflows/ledger-context.md#maintenance) independently.
- When invoked manually, [Codex](../../.codex/archive_check.py) checks final format, STATUS, UI evidence and [handoffs](map/REFERENCES.md#reusable-work). [Claude](../../.claude/hooks/ledger_done_gate.py) also reads transcript activity. Missing transcripts skip ordinary Claude reporting. Repeated ordinary blocks have a safety valve. Check ledger_done_gate.log for exceptions.
- Perf [Codex](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/.codex/hooks.json) and [Claude](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/.claude/settings.json) and Simulation ([Codex](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Simulation/.codex/hooks.json), [Claude](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Simulation/.claude/settings.json)) use handoff-stop for registration checks and the one-time review. Trust the hooks separately in each workspace. Registered final replies in Perf and Simulation need no archive sign-off. Desktop still requires archive sign-off. Missing text and open replies retain registration. Verify experimental claims independently.
- **Safe recheck**. Copy [tests](../../.codex/test_archive_check.py), both reply scripts and STATUS.md to a fresh temporary folder preserving paths. In a disposable PowerShell process there set `$env:USERPROFILE=$env:HOME=$env:LOCALAPPDATA=$env:TEMP=$env:TMP=$PWD.Path`, clear CODEX_THREAD_ID and CLAUDE_SESSION_ID and run `python -B .codex/test_archive_check.py` with Git and Pillow available. Compare configured paths, interpreter flags and timeouts. Verify per-hook trust and actual invocation separately. Passing tests and project trust alone cannot establish activation. Never replay a real session through Stop for testing.

## Documentation and skills

Commit documentation and skills with ordinary Git. Validate links, examples, metadata and changed helpers independently. For mixed changes check affected behavior. Merging runs no game tests.

## Old v1 game (purged 17 Dec 2026)

- Removed at Raymond's request: the single-file game, its 25 package worktrees and branches, `v2-rail`, wave-3 plans, league results, the v1 art pipeline, `Documents\Ledger of Nations`, and the v1 artifact (deleted). Its final state is the git tag `v1-final`. Don't revive or read it; `HISTORY.md` sections about v1 tools are history only.
- `C:\Users\virtu.RAYMONDPC\lon\main` now holds only the repo's `.git` (empty `git-store` branch) because `lon\v2` is its worktree. Never delete it.
- Kept v1-era docs that v2 cites: `lon\design\PM-DESIGN.md` (s.3, method switching) and `lon\design\VISUAL-LANGUAGE.md` (visual rules). Art masters stay in `assets\masters`; v2 art scripts are `lon\art\gen_v3*.py` and `process_v3*.py`.
- The `Foundry_*` folders, `START_HERE.md` and `PROMPT_FOR_CHATGPT*.txt` belong to a different game: leave them alone.
