# Checkout, simulation notices and claims procedure

Read STATUS.md first. Use `master` for stable source, comparisons, documentation and delivery checks. For Unity follow docs/ledger/SETUP.md#unity-integration. Create a unique worktree from the repository with `git worktree add -b codex/TOPIC ../TOPIC master`. From the private game folder run the following with $skill set to this skill's absolute directory.

    python "$skill/scripts/unity_base.py" --require-base

It checks master against the backing reference and reports the private staging difference. Only the integration owner should use an unconfirmed staging tip by default. A nonzero exit means reconcile the checkout first. Read-only historical comparisons may inspect a different revision when labeled. Return isolated work to the integration owner. After every confirmed stable commit the owner submits immediately and verifies the resulting integration SHA with the following command.

    python "$skill/scripts/unity_base.py" --delivered FULL_INTEGRATED_SHA

Reachability checks prove inclusion only. Review correctness and stability separately.

## Simulation notices

Read the desktop STATUS.md before work. It is the sole schedule. Direct messages to the active coordinator are always allowed by default without asking Raymond. Keep scheduling in STATUS. No broadcasts or coordination messages to other chats. Only when the exact Unity production commits are ready to merge to master, Codex invokes `unity_integrator` once for final read-only review. Never use it for testing, builds, candidate review or diagnostics. The owner independently completes those checks, resolves failures and supplies evidence before requesting review, then submits to master and verifies delivery. Include the full base SHA, ordered production SHAs, exclusions, net paths, test results and baseline evidence. Resolve review findings and rerun only failed checks locally before submission. Other clients follow the same checklist locally. Never route work to an archived chat. Verify delivery on master.

Use the desktop skill directory as $skill. Supply --session FULL_ID if CODEX_THREAD_ID is unset.

    python "$skill/scripts/simulation_notice.py" list
    python "$skill/scripts/simulation_notice.py" start --owner "UI implementation" --phase compile --minutes 5 --workload "Compile UI changes"
    python "$skill/scripts/simulation_notice.py" end

Post before starting play, compile, link, packaging, integration or profiling work, including queued and background jobs. Repeat start to update the single row for your session as phases or estimates change. List concurrent phases in the workload. Recheck STATUS immediately before every launch. Use STATUS alone to check which phases are active. An estimate never ends an active phase. After the last child exits run end promptly, including on failure or cancellation. Remove only your own row.

Only active profiling opens a timing window. During that window only other profiling and compilation wait. All other work, including play and standalone linking, can continue. Mark queued or pending work clearly in the workload. It blocks nothing. Use --phase profiling and mark the workload active at the start of capture. Update or end the row as soon as capture stops, including on failure or cancellation. Split mixed commands by phase when possible. A command that cannot be separated from compilation or profiling waits with that phase. Existing simulation permissions still apply.

Offline check on Windows with Python 3: copy the helper under a temporary project at .agents/skills/ledger-coordination/scripts with a sample STATUS.md containing the Simulation windows heading, another session row and a Claims heading. Run start, list, update and end against that copy. Expect one owner and phase row per session, other rows unchanged and invalid minutes rejected. Legacy callers may omit both new flags and supply the task and phase in --workload.

## Claims

Maintain one claim per coding task through integration. Use the full unique session ID, never a shared prefix. Claim other work manually before edits and release when done. Keep STATUS.md to claims, uncommitted work, known failures and notes. Limit each task to one line of 200 characters. Trim above 40 lines or 4 KB. Remove committed or moved lines and acted-on notes. Remove stale uncommitted entries only after verifying clean files, and stale claims only after 24 hours with no active session. Recheck before closing.


Check the target checkout’s dirty files separately. Compare both direct overlaps and static import links, including generated tables, shared measurements and data outside Git. Review code and test outcomes before judging merge readiness. Claims inform sessions and never lock files. Respect authorization for messages and merges. Never reset someone else's work. On branches lacking this command use git status, worktree list, merge-base and diff by path.
