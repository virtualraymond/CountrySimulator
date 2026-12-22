# Approved reform and regression checks

Prioritize fast iteration with small, reversible commits. During implementation compile only. Reuse applicable evidence. At the end the lead runs targeted automated correctness checks once and reruns only failed checks after fixes. Never run a full suite manually.

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

Check ledger-coordination first. Use a dedicated checkout and keep unrelated changes separate. Establish the evidence and baseline under ledger-audit. Compare candidate designs against identical criteria including accounting, behaviour, player choices, complexity, alternatives and recovery. Identify genuine design decisions.

Build the complete reform before validating it. Trace each defect to its originating rule and correct it there. Run no tests between steps. Give each fix to its own agent. Once the whole reform is built, validate once: reproduce the original defects and test adjacent cases. Reconcile intermediate and actor-level outcomes. Use `node tools/invariants.mjs RUN` from game/ for a permitted observation directory, plus affected model tests. Inspect the actual checks and profile. Run ledger-review before claiming a regression is unrelated.

When a rule, source field, timing or unit changes, update affected observers, formulas, reports, examples, paired skills and tests together. Bump the dataset schema for incompatible observations. Run `node tools/coverage.mjs` where installed and resolve stale contracts. Follow ledger-close-out. Commit owned work and retain the reform branch unless integration is authorized.
