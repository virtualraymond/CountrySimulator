---
name: ledger-ui-check
description: Register UI implementation, coordinate authorized visual and player checks, and verify completion.
---

Raymond authorizes autonomous UI implementation and validation throughout the current Victoria 3 parity effort. The coordinator decides and coordinates in-game UI checks. Gameplay and simulation permissions remain unchanged. Outside this effort Raymond handles UI testing unless he explicitly delegates specific checks.

Apply the following instructions only within the authorized scope. Start with [UI progress and remaining items](../../../docs/ledger/reference/ui/verification.md). Reuse passing evidence only for unaffected behavior. Check uncovered actions and affected regressions first. After each check, update `workspace/docs/ledger/reference/ui/verification.md` in the guarded game folder, submit through the guard and synchronize the desktop copy with the tested revision, scope, result and remaining items. Keep unresolved fixes, visual-only evidence and untested controls separate. Move only verified outcomes to the completed section.

For Unity trace the C# screen through its order handler and refreshed reader. Run the relevant installed project with `node tools/verify.mjs --native PROJECT` after checking its inputs. Verify the action and result in Unity and inspect the native capture per victoria-3-ui. Use --screen only for browser reference evidence.

For the browser reference run `node tools/verify.mjs --screen market` with the screen name. Inspect matched test paths with `--json`. Add a focused test when coverage is missing. Check the route from the displayed problem to the player action and a visible result, including empty or disabled states, labels, numerical breakdowns and explanations.

Leave unrelated play-throughs to Raymond. Inspect affected screens for overlap, truncation and inaccessible controls. The automated tests do not supply visual evidence. Use the project’s existing UI tests directly on branches without verify.mjs. Update tests, worker readers and relevant skills together when the screen contract changes.

## UI completion

Run these commands from the desktop workspace with the full session ID. Before UI implementation each implementing session runs `python -B .codex/archive_check.py ui-start SESSION_ID "scope"`. Use `python -B .codex/archive_check.py ui-status SESSION_ID` to check the exact registered scope, including automatic registration from the guarded task or unique STATUS claim. Repeating the same scope is safe. Verify it before starting another.

Coordinate checks through the UI coordinator. Compare each affected Unity screen against the same Victoria 3 screen and state, ignoring mod overlays. Inspect every visual layer. Exercise each affected interaction including empty and disabled cases where applicable. Fix every UI discrepancy and repeat affected comparisons and actions after changes. Track missing mechanics separately. Follow simulation permissions and notices. During a timing hold pause only running the game, compiling and linking. Continue all other work including packaging alone, art, static checks, documentation and coordination. Split mixed commands by actual phase and defer only the affected phases.

Save evidence in a thread-specific temporary folder. Verify using Python with Pillow via `python -B .codex/archive_check.py ui-verify SESSION_ID PATH.json`. Replace all illustrative values with distinct, concrete observations for each affected screen and state.

```json
{
  "scope": "exact registered scope",
  "checkout": "absolute guarded game folder that produced the captures",
  "revision": "full 40-character tested commit SHA",
  "screens": [{
    "screen": "Buildings",
    "state": "USA opening, expanded",
    "capture": "absolute path to current 3840 × 2160 Unity PNG",
    "reference": "absolute path to distinct matching Victoria 3 PNG or JPEG",
    "checks": {
      "materials": "background, texture, gradient and lighting observations",
      "frames": "borders, gold trim, dividers and shadows",
      "controls": "button layers, fields, scrollbars and interaction states",
      "icons": "symbols, size, centering and selection marks",
      "typography": "capitals, text size, hierarchy and readability",
      "layout": "alignment, proportions, spacing and density"
    },
    "interactions": [{"action": "specific player action", "result": "observed response and resulting game state"}]
  }],
  "open_ui": [],
  "mechanical_dependencies": []
}
```

A clean coordinator checkout can cover team changes at the tested revision or a descendant without further UI edits. New UI edits require fresh evidence. A handoff, pending update or failed verification leaves the obligation active. Resolve failures and verify again. Avoid idle loops. Stop early only for a genuine blocker or required decision, or Raymond’s explicit pause or cancellation. Report the specific blocker and remaining work or use “Paused at Raymond’s request” or “Cancelled at Raymond’s request” as appropriate. Keep open status without archive signoff.
