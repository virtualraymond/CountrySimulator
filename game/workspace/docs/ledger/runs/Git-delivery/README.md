# Git delivery and rollback

Raymond requested ordinary commits and reversible merges to avoid repeated tests and shared checkout restrictions. The owner remains responsible for deciding when a change is ready. Use one branch and worktree per concurrent owner.

## Reuse

- Change — Follow the [Codex skill](../../../../.agents/skills/ledger-coordination/SKILL.md) or [Claude skill](../../../../.claude/skills/ledger-coordination/SKILL.md) to create an isolated branch. Review staged paths and commit only owned changes.
- Verification — From base 92948af3618a39f6b5102ef37111a181ada20954 in a separate worktree, run `git merge --no-ff --no-edit codex/git-delivery-01a29f07` on a new verification branch. Check the two parents and compare the merged tree with the topic tree. Run `git revert -m 1 --no-edit HEAD` and verify `git diff --exit-code 92948af3618a39f6b5102ef37111a181ada20954 HEAD` returns zero. The rollback restored the original tree. The desktop evidence suite passed 47 checks.
- Limits — Local Git only. No Unity execution, performance measurements, pushes or changes to master. The Git history retains earlier versions.
- Maintenance — [Setup](../../SETUP.md#unity-integration) documents the clean integration checkout and reversal procedure. Both coordination skills use the shared schedule. Evidence registration reads STATUS claims independently of Git delivery.
