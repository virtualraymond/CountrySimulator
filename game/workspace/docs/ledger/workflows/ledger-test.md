# Native checks and failure comparison procedure

Prioritize fast iteration with small, reversible commits. During implementation compile only. Reuse applicable evidence. At the end the lead runs targeted automated correctness checks once and reruns only failed checks after fixes. Never run a full suite manually.

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Never brief implementation agents to test. Explain wider checks to Raymond before running them.

For Unity select the affected installed project by exact name with `node tools/verify.mjs --native NAME`. ClockChecks covers timing and EarthChecks covers geography. Select only affected correctness cases. Exclude performance measurements. Inspect check.mjs inputs first and follow Unity/Handoff/VERIFY.md where present. Report unavailable projects and missing content. A smoke pass covers only timing and geography.

Review key changes, code and maths. Test the player’s goal in code. Report only failures. For browser checks read text once. For UI changes follow [UI checks](../../../.agents/skills/ledger-ui-check/SKILL.md) to review existing captures and player paths. Report missing evidence.

From the active game folder use `node tools/verify.mjs --changed`, `--topic investment`, or explicit tests/... paths. For saved reports read its compact known, new, changed and resolved summary. It compares recorded failures by runtime, file, test name and exact error digest at the printed revision. New means absent from that failure list. Check against a matched baseline before attributing a regression. Tests may change fixtures. Inspect paths reported as changed before attributing them to this task.

For comparison tests Raymond directly requests, save each run’s `--json` output to a separate UTF-8 file in the session scratchpad. Run `node tools/verify.mjs --results candidate.json --baseline baseline.json` with absolute scratch paths. Require matching environments, seed and inputs. Missing, skipped, renamed or ambiguous cases require evidence. Use `--details` for failure messages. Check every new or changed failure. Remove scratch reports at close-out. If the tool is absent use node --test with explicit affected files and compare failures directly.
