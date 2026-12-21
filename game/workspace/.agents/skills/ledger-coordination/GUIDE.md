# Checkout, simulation notices and claims procedure

Read STATUS.md first. Use `master` for stable source, comparisons, documentation and delivery checks. For Unity follow docs/ledger/SETUP.md#unity-integration. From the guard-returned game folder run the following with $skill set to this skill's absolute directory.

    python "$skill/scripts/unity_base.py" --require-base

It checks master against the protected reference and reports the private staging difference. Only the integration owner should use an unconfirmed staging tip by default. A nonzero exit means reconcile the checkout first. Read-only historical comparisons may inspect a different revision when labeled. Return isolated work to the integration owner. After every confirmed stable commit the owner submits immediately and verifies the resulting integration SHA with the following command.

    python "$skill/scripts/unity_base.py" --delivered FULL_INTEGRATED_SHA

Reachability checks prove inclusion only. Review correctness and stability separately.

## Simulation notices

Read the desktop STATUS.md before work. It is the sole schedule. Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats. Only when the exact Unity production commits are ready to merge to master, Codex invokes `unity_integrator` once for final read-only review. Never use it for testing, builds, candidate review or diagnostics. The owner independently completes those checks, resolves failures and supplies evidence before requesting review, then submits through the guard and verifies delivery. Include the full base SHA, ordered production SHAs, exclusions, net paths, test results and baseline evidence. Resolve review findings and repeat affected checks locally before submission. Other clients follow the same checklist locally. Never route work to an archived chat. Verify delivery on master.

Use the desktop skill directory as $skill. Supply --session FULL_ID if CODEX_THREAD_ID is unset.

    python "$skill/scripts/simulation_notice.py" list
    python "$skill/scripts/simulation_notice.py" start --owner "UI review" --phase play --minutes 5 --workload "Paused USA checks"
    python "$skill/scripts/simulation_notice.py" end

Post before starting play, compile, link, packaging, suite, guard or profiling work, including queued and background jobs. Repeat start to update the single row for your session as phases or estimates change. List concurrent phases in the workload. Recheck STATUS immediately before every launch. Compatible work may proceed. For conflicts the earlier reservation goes first. Wait using STATUS alone and continue independent work. An estimate never releases a reservation. After the last child exits run end promptly, including on failure or cancellation. Remove only your own row.

Post a timing hold with --phase profiling and mention the hold in the workload. Pending holds block new play, simulations, compilation and linking only. Existing running phases drain first. Mark deferred jobs queued and do not start them during the hold. Split mixed commands or defer inseparable ones. Packaging existing binaries, static work and docs-only guards can continue. Before timing verify restricted processes have exited, queued phases are deferred and STATUS still permits timing. Release in STATUS by ending or updating the row after timing. Existing simulation permissions still apply.

Offline check on Windows with Python 3: copy the helper under a temporary project at .agents/skills/ledger-coordination/scripts with a sample STATUS.md containing the Simulation windows heading, another session row and a Claims heading. Run start, list, update and end against that copy. Expect one owner and phase row per session, other rows unchanged and invalid minutes rejected. Legacy callers may omit both new flags and supply the task and phase in --workload.

## Claims

The guard maintains one claim per coding task through integration. Use the full unique session ID, never a shared prefix. Claim other work manually before edits and release when done. Keep STATUS.md to claims, uncommitted work, known failures and notes. Limit each task to one line of 200 characters. Trim above 40 lines or 4 KB. Remove committed or moved lines and acted-on notes. Remove stale uncommitted entries only after verifying clean files, and stale claims only after 24 hours with no active session. Recheck before closing.

Both assistants run `python "$HOME/lon/.ledger/guard.py" start SESSION_ID "task and files"` with the full ID before coding. Reuse the returned folder. Run `python "$HOME/lon/.ledger/guard.py" status` for the queue and `python "$HOME/lon/.ledger/guard.py" overlap` in your private checkout for incoming files, imports and economic areas. The setup guide covers recovery. From the intended game folder run `node tools/coordinate.mjs status` or `node tools/coordinate.mjs overlaps investment --compare master`. Use `branches` for linked branches and `--json` for the complete path lists.

Check the target checkout’s dirty files separately. Compare both direct overlaps and static import links, including generated tables, shared measurements and data outside Git. Review code and test outcomes before judging merge readiness. Claims inform sessions and never lock files. Respect authorization for messages and merges. Never reset someone else's work. On branches lacking this command use git status, worktree list, merge-base and diff by path.
