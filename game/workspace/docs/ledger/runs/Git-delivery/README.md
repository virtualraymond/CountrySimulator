# Git delivery and rollback

Raymond requested ordinary commits and reversible merges to avoid repeated tests and shared checkout restrictions. The owner remains responsible for deciding when a change is ready. Use one branch and worktree per concurrent owner.

## Reuse

- Change — Follow the [Codex skill](../../../../.agents/skills/ledger-coordination/SKILL.md) or [Claude skill](../../../../.claude/skills/ledger-coordination/SKILL.md) to create an isolated branch. Review staged paths and commit only owned changes.
- Verification — From base 92948af3618a39f6b5102ef37111a181ada20954 in a separate worktree, run `git merge --no-ff --no-edit d643bcb3488fde1519306e059bf5d5e83b5b5a4f` on a new verification branch created at that base. Check the two parents and compare the merged tree with the topic tree. Run `git revert -m 1 --no-edit HEAD` and verify `git diff --exit-code 92948af3618a39f6b5102ef37111a181ada20954 HEAD` returns zero. The rollback restored the original tree. The desktop evidence suite passed 47 checks.
- Limits — Local Git only. The rehearsal ran without changing master. No Unity execution, performance measurements or pushes. The Git history retains earlier versions.
- Maintenance — [Setup](../../SETUP.md#unity-integration) documents the clean integration checkout and reversal procedure. Both coordination skills use the shared schedule. Evidence registration reads STATUS claims independently of Git delivery.

## Local delivery record

The live configuration and desktop instructions changed immediately. Master aliases v2. The rehearsal kept the original tip fixed. Raymond clarified that new checkouts from master must inherit the cleanup. Deliver the tracked changes by a two-parent merge preserving the original tip as first parent. No gameplay rules changed.

- Cleanup commit d643bcb3488fde1519306e059bf5d5e83b5b5a4f on codex/git-delivery-01a29f07.
- Verification merge 56f853978fdc6cde1f59765dbf99fdbfb24f139f and rollback 16b6ff43717944dfca4bfc7334496dbeb305ddf8 on codex/verify-delivery-01a29f07. Both parent IDs and both tree comparisons passed.
- The first whitespace check flagged line endings. Restoring the unrelated file and normalizing the new report resolved it. Git's automatic object maintenance delayed the commit and finished successfully.
- A temporary file write and deletion succeeded in the v2 checkout. Both workspace hook configurations parsed without startup entries. The local executable backup is stored as ~/lon/retired-local-tools-01a29f07.zip outside the active hooks directory.
