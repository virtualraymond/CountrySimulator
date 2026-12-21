---
name: ledger-ui-check
description: Check screen behavior, player actions and layout only when Raymond explicitly authorizes UI testing.
---

Raymond handles all UI testing. Unless Raymond explicitly authorizes specific checks, spend no tokens planning, writing, running or reviewing UI tests, including automated checks, screenshots and visual comparisons. This overrides automatic testing instructions in all skills. UI testing does not block submission or completion.

Apply the following instructions only within the authorized scope. Start with [UI progress and remaining items](../../../docs/ledger/reference/ui/verification.md). Reuse passing evidence for unchanged behavior. Check uncovered actions and affected regressions first. After each check, update `workspace/docs/ledger/reference/ui/verification.md` in the guarded game folder, submit through the guard and synchronize the desktop copy with the tested revision, scope, result and remaining items. Keep unresolved fixes, visual-only evidence and untested controls separate. Move only verified outcomes to the completed section.

For Unity trace the C# screen through its order handler and refreshed reader. Run the relevant installed project with `node tools/verify.mjs --native PROJECT` after checking its inputs. Verify the action and result in Unity and inspect the native capture per victoria-3-ui. Use --screen only for browser reference evidence.

For the browser reference run `node tools/verify.mjs --screen market` with the screen name. Inspect matched test paths with `--json`. Add a focused test when coverage is missing. Check the route from the displayed problem to the player action and a visible result, including empty or disabled states, labels, numerical breakdowns and explanations.

Leave play-throughs to Raymond. Inspect the screen’s text once and one layout screenshot for overlap, truncation and inaccessible controls. The automated tests do not supply visual evidence. Use the project’s existing UI tests directly on branches without verify.mjs. Update tests, worker readers and relevant skills together when the screen contract changes.
