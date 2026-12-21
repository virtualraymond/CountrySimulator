# Ledger of Nations setup

Start with [STATUS](../../STATUS.md) and the [design index](design/INDEX.md). Record approved decisions in the owning topic. The old Claude Doc is archived.

## Where things live

Use the private folder returned by the [checkout procedure](../../.agents/skills/ledger-coordination/GUIDE.md). Read MAP.md there and the relevant [code map](map/CODE.md) entries. Unity lives in Unity/, tables in data/tables/ and starts in data/aurelith/. The live checkout ~/lon/v2 is protected. Chrome and its preview are historical references only.

## Shared schedule

Read the live desktop [STATUS](../../STATUS.md) before work and immediately before every launch. Use it alone for scheduling, including timing holds and releases. Follow the [notice procedure and helper checks](../../.agents/skills/ledger-coordination/GUIDE.md#simulation-notices). Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats.

## Test map selection

Use **Real Earth** by default for representative testing, UI evidence and other authorized runs when the test supports a choice of map. Follow Raymond’s explicit map choice. Keep scenario-specific checks on their required maps, including Aurelith fixtures. Run mandatory suites unchanged and preserve the map, seed, starting state and other matched conditions across benchmark comparisons. This preference grants no permission to launch, simulate or advance game time.

## Unity integration

Raymond selected **`master` as the single stable source of truth** on 20 Dec 2026. Resolve `git rev-parse refs/heads/master` at the time of use. In this repository master is a Git symbolic ref to the guard's protected `refs/heads/v2`. Both resolve to the same commit. The live directory retains its existing name. Never delete the backing ref, update either ref directly or submit twice.

1. **Start from master.** Read STATUS, claim through the guard and run the read-only check in ledger-coordination from the returned game folder. Record the full master SHA and current HEAD. Use master for documentation, new work and stable measurements. Label historical or experimental revisions explicitly.
2. **Keep integration private.** A clean session behind master can run `git merge --ff-only master` inside its own guarded checkout. For divergent history inspect both sides and reconcile privately. Use the current delivery owner’s own guarded branch for integration checks. A private tip is staging only. Preserve local work and never reset or write through another session's index.
3. **Prepare the production commits independently.** The requesting session owns its guarded checkout and submission unless explicitly reassigned. Only the owner edits that checkout. Re-read the tip, isolate the exact ordered production commits, exclude private experiments and reconcile overlaps by content. The owner independently runs builds, candidate review, diagnostics, tests and the applicable combined suite. Resolve conflicts, regressions and unexplained failures before requesting final review. Document unchanged baseline failures with evidence. Never invoke the integrator for testing or preparation, even when integration was requested.
4. **Confirm stability on the exact combined commit.** Require a clean checkout, coverage, mapped files, the applicable project tests and evidence for the changed behavior. Check the live map player for playback changes and matched saves, orders and reports for simulation changes. Distinguish pre-existing failures from regressions. A fast benchmark, a build or a private label alone cannot establish stability.
5. **Review only when ready to merge to master.** After steps 1–4, Codex invokes [unity_integrator](runs/Unity-integrator/README.md) once for final read-only review of the ready Unity change. Provide the full base and ordered production SHAs, exclusions, net files, validation results and evidence paths. Wait for review. The owner resolves findings and repeats affected checks independently. Never delegate testing or invoke the role recursively. If unavailable, disclose the fallback and apply the same checklist locally. Other clients use that checklist directly. Documentation-only submissions skip this role.

   **Deliver immediately.** Once that commit is confirmed stable, the owner runs `python "$HOME/lon/.ledger/guard.py" submit` from the clean integration checkout before accepting another change. Do not batch stable commits. The guard tests the combined candidate. Never merge directly into the protected live checkout. This does not authorize an external push or player release.
6. **Prove delivery.** Run the coordination check with `--delivered FULL_INTEGRATED_SHA` and record the resulting master SHA. If the queue rejects or the check fails, keep the work open, record the SHA, owner and blocker in STATUS, resolve it privately and retry. Clear the blocker only after verified delivery. Recheck after concurrent updates. If the owner is inactive, arrange a fresh handoff without messaging archived sessions. Never silently switch targets.

## Unity backends

Raymond chose IL2CPP for both profiling and gameplay on 20 Dec 2026. Use Release for rapid diagnostic iterations and Master for playable builds and final timing measurements by default. Keep diagnostic probes in an isolated staged copy. Check the backend before compiling even when a checkout inherits old settings. Verify the selected compiler configuration in the build log and confirm the Windows player has GameAssembly.dll and Ledger_Data/il2cpp_data/Metadata/global-metadata.dat without MonoBleedingEdge.

Keep compiler configuration, backend and probes in the report. Compare like configurations, separate build latency from gameplay time, and keep historical Mono measurements separate. If IL2CPP is unavailable, report the build problem instead of silently switching backend.

## Run and test

Check [coordination and permissions](../../.agents/skills/ledger-coordination/GUIDE.md) before launches. Choose [native tests](../../.agents/skills/ledger-test/SKILL.md) and [UI checks](../../.agents/skills/ledger-ui-check/SKILL.md) for the affected behavior. Preserve the preceding save and orders for player failures. Check tool callers before changing exports.

- **Line endings:** core files are CRLF, `ui/` and `worker/` files are LF. Keep each file's endings.
- **Git:**
  - Both assistants use the full session ID from startup. Run python "$HOME/lon/.ledger/guard.py" start SESSION_ID "task and files" before edits. It returns a private game folder and maintains the claim. Use python "$HOME/lon/.ledger/guard.py" status to see branches and requests. For Unity follow the integration rules above. For other delivery from the private game folder commit your lines, inspect python "$HOME/lon/.ledger/guard.py" overlap and run python "$HOME/lon/.ledger/guard.py" submit. Never push unless Raymond asks.
  - Only the queue advances master through its protected backing ref. For changes outside the [documentation and skills exemption](#documentation-and-skills), it tests a combined revision, compares passing tests with the current revision, checks generators, saves a checkpoint and fast-forwards. On rejection merge master privately, reconcile both changes, regenerate affected data, test and resubmit. Use python "$HOME/lon/.ledger/guard.py" drain to resume after interruption. If live files differ, preserve them before recovery. Never force reset.
  - Guard state lives in ~/lon/.ledger. Compare installed files with reviewed game/tools copies before relying on parity. The local Git reference-transaction hook uses guard-ref. Keep controller updates separate from candidate execution. For an authorised reversal inspect git for-each-ref refs/ledger/checkpoints and run python "$HOME/lon/.ledger/guard.py" rollback FULL_CHECKPOINT_HASH. This tests a new commit restoring that entire tree. Prefer a targeted revert in a private checkout for individual fixes.

## Stop hooks

Keep the chat open whenever a next step, suggestion, offer, check or decision remains, even an optional one after a recommendation. List it under ⏳ **PENDING** until addressed or explicitly declined. Never declare completion or suggest archiving while anything remains open. The shared reply checker looks for conflicting language before review or report release across both workspaces. It checks the current reply heuristically. Review prior commitments yourself.

- **One-time review.** On explicit archive sign-off, desktop and Perf ask Codex or Claude to review the work once. Without sign-off, Perf also asks on a registered completion and desktop Claude can ask on detected work or a registered completion. Ordinary chat skips this review. Answer internally by inspecting actual changes against [maintenance](workflows/ledger-context.md#maintenance), correcting missing or stale knowledge, verifying the result and retrying completion. Never send Raymond the questions or add a review ritual to the reply.

- New [reusable work registrations](map/REFERENCES.md#reusable-work), including reusable scripts, add a check for the linked Maintenance bullet in `## Reuse`. Earlier records keep their original checks. Verify [maintenance](workflows/ledger-context.md#maintenance) independently.
- Desktop [Codex](../../.codex/hooks.json) and [Claude](../../.claude/settings.local.json) run the [guard](file:///C:/Users/virtu.RAYMONDPC/lon/.ledger/guard.py) and separate reply checks. On archive sign-off or empty text the guard checks delivery and workspace parity and can clear a claim independently. [Codex](../../.codex/archive_check.py) checks final format, STATUS, UI evidence and [handoffs](map/REFERENCES.md#reusable-work). [Claude](../../.claude/hooks/ledger_done_gate.py) also reads transcript activity. Missing transcripts skip ordinary Claude reporting. Repeated ordinary blocks have a safety valve. Check ledger_done_gate.log for exceptions.
- Perf [Codex](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/.codex/hooks.json) and [Claude](file:///C:/Users/virtu.RAYMONDPC/OneDrive/Documents/ChatGPT/Perf/.claude/settings.json) use handoff-stop for registration checks and the one-time review. Missing text and open replies retain registration. Verify experimental claims independently.
- **Safe recheck**. Copy [tests](../../.codex/test_archive_check.py), both reply scripts and STATUS.md to a fresh temporary folder preserving paths. In a disposable PowerShell process there set `$env:USERPROFILE=$env:HOME=$env:LOCALAPPDATA=$env:TEMP=$env:TMP=$PWD.Path`, clear CODEX_THREAD_ID and CLAUDE_SESSION_ID and run `python -B .codex/test_archive_check.py` with Git and Pillow available. Compare configured paths, interpreter flags and timeouts. Verify per-hook trust and actual invocation separately. Passing tests and project trust alone cannot establish activation. Never replay a real session through Stop for testing.

## Documentation and skills

Submit through the normal guard. A nonempty merged change skips game tests if every changed path is a regular file meeting one of these conditions.

- The extension is .md, .markdown or .mdx anywhere, ignoring case.
- The file lives under docs/, .agents/skills/, .claude/skills/ or .codex/skills/ at the repository root, game/, workspace/ or game/workspace/. This includes support scripts inside those directories.

Check both sides of moves. Validate links, examples, skill metadata and any changed helper independently. The queue records `documentation-only`, retains overlap, checkpoint and publication checks, and creates no game-test baseline. The next executable change establishes a missing baseline before testing the candidate. Game code, guard code, mixed submissions, rollbacks and unrecognized paths follow the full path. The exemption grants no permission to launch the game.

## Old v1 game (purged 17 Dec 2026)

- Removed at Raymond's request: the single-file game, its 25 package worktrees and branches, `v2-rail`, wave-3 plans, league results, the v1 art pipeline, `Documents\Ledger of Nations`, and the v1 artifact (deleted). Its final state is the git tag `v1-final`. Don't revive or read it; `HISTORY.md` sections about v1 tools are history only.
- `C:\Users\virtu.RAYMONDPC\lon\main` now holds only the repo's `.git` (empty `git-store` branch) because `lon\v2` is its worktree. Never delete it.
- Kept v1-era docs that v2 cites: `lon\design\PM-DESIGN.md` (s.3, method switching) and `lon\design\VISUAL-LANGUAGE.md` (visual rules). Art masters stay in `assets\masters`; v2 art scripts are `lon\art\gen_v3*.py` and `process_v3*.py`.
- The `Foundry_*` folders, `START_HERE.md` and `PROMPT_FOR_CHATGPT*.txt` belong to a different game: leave them alone.
