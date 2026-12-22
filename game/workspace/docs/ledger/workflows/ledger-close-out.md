# Delivery, evidence and cleanup checklist

Prioritize fast iteration with small, reversible commits. During implementation compile only. Reuse applicable evidence. At the end the lead runs targeted automated correctness checks once and reruns only failed checks after fixes. Never run a full suite manually.

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Record native project results separately. Reuse results from the lead and existing Unity evidence. Report missing editor, content or parity evidence.

Follow the reporting and completion rules in [AGENTS.md](../../../AGENTS.md) or [CLAUDE.md](../../../CLAUDE.md). For the [one-time Stop questions](../SETUP.md#stop-hooks), inspect actual changes, correct gaps in durable knowledge, verify and retry completion. Answer internally without prompting Raymond or adding a checklist to the reply. Continue assigned work without asking to commit, test or finish.

## Steps
1. **Finished, not shown:** everything the task found is fixed, or shown not to be its doing. A screen that shows a problem lets the player act on it and see that it worked. A failure the change may have caused gets traced to its cause.
2. **Checked:**
   - At every close-out, check `INDEX.md` and the code maps against the final task diff. Update affected entries before committing, including additions, moves, deletions and changes in responsibility. Review `docs/ledger/map/CODE.md` and relevant `docs/ledger/map/code-*.md` pages. Verify `node tools/map-check.mjs` reports 0 unlisted and 0 missing.
   - Run `node tools/coverage.mjs --changed` before committing from the current game folder. For a committed range use `--base REF` with the pre-task commit. If unavailable inspect the corresponding readers manually. Repeat the [maintenance checks](ledger-context.md#maintenance) against actual behavior. Verify affected measurements and preserve lasting findings before cleanup. Register new toolkit commands in coverage.mjs. A clean structural check cannot establish economic correctness.
   - For [documentation and skills only](../SETUP.md#documentation-and-skills), check links, metadata and changed helpers and skip game tests. Otherwise confirm the [targeted checks](ledger-test.md) cover the change. Compare failures against the known failures in `STATUS.md`. A new failure is yours until shown otherwise.
   - For UI work follow the [verification tracker](../reference/ui/verification.md) and ledger-ui-check for all assigned states and player paths.
   - Simulate only within the batch Raymond directly requests, including for balancing. Follow ledger-scenario.
3. **Commit your own lines** (no need to ask):
   - Commit only in your private checkout. For Unity follow [integration and delivery](../SETUP.md#unity-integration) and ledger-coordination. Contributors verify the resulting SHA after handoff. Keep explicitly private experiments isolated using the private command below. Confirm delivery with `git merge-base --is-ancestor HEAD master`.
   - Never `git add -A`, never check out a shared file.
   - Keep each file's line endings.
   - Numbers and reasons go in the commit message.
   - Push only when Raymond asks.
4. **Docs, one line each, update and never append:**
   - A decision goes in its `docs/ledger/design/` topic file, replacing the older rule.
   - A lesson goes in `LESSONS.md`.
   - A question for Raymond goes in `OPEN-QUESTIONS.md`.
   - Finish owned work now. Claude can also start a session for a newly identified check or leftover work. File unrelated work in the appropriate [backlog](../BACKLOG.md).
   - A new tool or skill gets a pointer in the tier page it belongs to (`docs/ledger/map/*.md`), and in `INDEX.md` when a chat must find it without searching.
5. **Preserve evidence and progress before cleanup.**
   - Follow [reusable work](../map/REFERENCES.md#reusable-work) before writing or revising a report. Follow the [evidence handoff](../map/REFERENCES.md#evidence-handoff) even for planning and paused tasks. Check both instruction trees and the originating workspace for every new artifact. Repair missing links before closing.
   - Link every registered report and the saved benchmark file or README in the final reply. Verify incomplete inputs fail. A private branch or chat alone cannot preserve results.
   - For paused or blocked work, preserve the private revision or working files and retain the active STATUS entry. Hand off the revision, evidence links, last verified step, remaining work and next check in chat. Never discard the only copy of useful work or rely on chat or TEMP alone.
   - Once verified, remove only your own disposable scratch files. Keep cited evidence and commit reusable scripts under `tools/`. If preservation or cleanup fails, retain the originals and report the location and blocker. In the final reply link the saved results and identify any unfinished work.
6. **STATUS.md:** delete every line of yours that is committed or moved: claims, uncommitted-work lines, and notes to another session once acted on. Lines you add carry `sid:<your id>`.
7. **Last message:** Lead with the bottom line after any decision request. Follow the project reporting rules. Describe any unfinished work clearly. Keep the chat open whenever a next step, suggestion, offer, check or decision remains, even an optional one after a recommendation. Never declare completion or suggest archiving while anything remains open. Only when nothing remains open and close-out is complete, end with "This session can be archived." on its own line.
