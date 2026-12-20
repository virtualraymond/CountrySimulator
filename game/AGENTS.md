# Working in game/

Keep the workspace guard, reading, skill and verification rules. Read [MAP.md](MAP.md) before searching this checkout. Start with filenames or a declaration in the mapped folder. Expand for missing hits, callers, shared data and downstream tests.

For UI work, read [progress and remaining items](workspace/docs/ledger/reference/ui/verification.md) and the [UI check skill](workspace/.agents/skills/ledger-ui-check/SKILL.md). Archive only after the guard verifies delivery to `master` and the shared workspace copies agree.

Before editing, give only the likely files in edit order as the plan. Correct it if evidence changes. Continue without waiting unless a decision is required.

Start review with a zero-context diff of owned paths. Trace changed behavior through callers, tests and relevant surrounding code. Report findings at the lines responsible, with impact. Include consequential deletions and data or documentation changes.

Reuse unchanged excerpts within a task. Recheck live claims, changed files and checkout state after compaction or integration. Explain intent in the commit. At task boundaries use a fresh session for unrelated work. For handoffs give the commit, checks and outstanding decisions in chat.
