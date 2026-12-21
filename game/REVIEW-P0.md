# Phase 0 review (adversarial)

> [Historical JavaScript reference](specs/ARCHIVE.md). Check current design and Unity separately.

Reviewer pass over everything in `lon/v2/game` on 16 Dec 2026. Node v24, Chrome 156 (the desktop app's built-in browser), served by `node tools/serve.js 8811`. Nothing committed.

## 1. Results at the end of the review

```
$ node --test
ℹ tests 53
ℹ pass 53
ℹ fail 0

$ node harness/run.js --all        (exit 0)
scenario probe_rngwalk  map test5  1836+3y  seeds 1,2,3  tables 710909b55f480497
RESULT: PASS (6 checks passed)
scenario skeleton_mid12  map mid12  1836+5y  seeds 1,2  tables 95b362ffadc1694f
RESULT: PASS (6 checks passed)
scenario skeleton_test5  map test5  1836+2y  seeds 1,2,3  tables 710909b55f480497
RESULT: PASS (6 checks passed, 1 n/a)        (the n/a is unemployment, Phase 4)

$ node tools/check-tables.js --no-convert --no-report      (exit 1, as expected)
check-tables: 3 errors, 46 warnings, 0 converter problems; tables hash b6b7abdecf0e1de9
```

The 3 table errors are the known goods.md need-group ids (CHECK-REPORT.md). "0 converter problems" only because `--no-convert` skips the converter.

## 2. What I tested

| # | Test | Result before fixes | Now |
|---|---|---|---|
| 1 | **Node vs browser worker determinism.** 520 weeks of the `rng-walk` probe on testmodel + mid12, seed `xbrowser`, yearly `hashWorld` + random-stream hash, in Node, in a Chrome module worker and on Chrome's main thread | ✖ **world hashes differed from year 1** (stream hashes matched). Cause below (fix 1) | ✔ all 10 years identical in Node, the worker and the main thread (e.g. 1836 `fe7a3bf23a0c0874:e64619a15e410464`, 1845 `ba738829b19967d2:17d592c76dcd8309`) |
| 2 | Math fingerprints: 2000 inputs through `Math.cos/log/exp/sin/pow`, hashed bit-for-bit, Node vs Chrome | Node `{"cos":"c2257bbc","log":"24b91b","exp":"763e841a","pow":"ab7a56bb","sin":"7a24e3e7"}` vs Chrome `{"cos":"b27b2b09","log":"60fca6c6","exp":"a4c83033","pow":"ab7a56bb","sin":"df434b26"}`: cos, log, exp, sin differ | core no longer uses them |
| 3 | Save round trip mid-run: probe stages, save at weeks 0, 1, 7, 26, 51, 53 (mid-month too) with a queued command and a stream created but never drawn, through `serialiseSave`/`parseSave`, then 52 weeks with the ledger on | ✔ world and every stream equal at all 6 points | ✔ |
| 4 | Damaged saves | ✖ a valid but **short `markets.price` array loaded** and ran (out-of-range writes silently dropped); ✖ a save **with no `stocks` section loaded**; ✖ bad base64 threw a raw `InvalidCharacterError` instead of a `SaveError` | ✔ all refused as `SaveError` code `damaged` (fix 3) |
| 5 | NaN: a stage writes NaN into one price at week 20; Infinity into a treasury | ✖ **ledger 0 breaks, run "completed"**; only the probe scenario's price band noticed it, and the skeleton scenarios have no such check. NaN treasury passed everything | ✔ ledger check `finite` stops the run in the week it appears: `markets.price state:m12_a0 good:… ` / `nations.treasury nation:…` (fix 2) |
| 6 | NaN in stocks | ✔ already caught: `ledger break [goods] week 5 at state:m12_a0 good:haulage: expected 0, got NaN` | ✔ |
| 7 | Hash of non-finite numbers | ✖ NaN, Infinity, -Infinity and null all hashed the same (JSON writes them as `null`) | ✔ distinct; finite data hashes unchanged (fix 4) |
| 8 | Worker host vs direct `runWeek` with an unknown command | ✖ **hashes differ**: the host drains `world.alerts` into snapshots, the harness does not (`tests/worker-shell.test.js` hid this by clearing alerts by hand) | ✔ same hash (fix 5) |
| 9 | Harness actually uses the test-model tables | ✖ all 3 scenarios said `"tables": "tables"`, which is now the schema folder, so **every run silently used the 3-good fixture** (`note: tables "tables" not built yet`) | ✔ `maps/testmodel` (fix 6) |
| 10 | Checker false passes: delete a golden file | ✖ golden check became n/a and the result was PASS | ✔ FAIL "no golden trace file (run with --record)" (fix 7). A seed not in the file (`--seeds 5`) is still n/a, shown per seed |
| 11 | Golden detection after a rule change | ✔ `differs from 1836: golden d3dcd324e8d85b13, now 49a07ae1304dd062` when `normal()` changed; tables change shows `tables changed (golden 1f9030ce066fc89e, now 710909b55f480497)` | ✔ |
| 12 | Table checker mutation test: every ref/refs/number/int/enum/bool field of every schema (also inside lists, objects and maps) set to a bad value in turn, plus a duplicate id per table, on the real `data/tables` + `data/aurelith` | ✔ `caught 110 missed 0`, no schema names an unknown table | ✔ |
| 13 | Tables hash: same in Node and Chrome (`95b362ffadc1694f`); independent of source order (`b6b7abdecf0e1de9` both ways); equals the hash in CHECK-REPORT.md | ✔ | ✔ |
| 14 | FNV-1a 64 against known vectors: "a" `af63dc4c8601ec8c`, "foobar" `85944171f73967e8` | ✔ | ✔ |
| 15 | Real client in Chrome: `startSim` auto and `mode: 'main'`, 104 weeks on mid12 | ✔ auto: `mode worker`, 104 snapshots, worst month 1.3 ms, no errors; main: `mode main`, worst month 0.4 ms, no errors | ✔ |
| 16 | Tick timing: harness months 0.03–1.6 ms in Node; browser worker 520 probe weeks in 21.7 ms | ✔ far inside 150 ms (empty stages: overhead only) | ✔ |
| 17 | rng: `getState()` returns a copy; restore continues the stream; seed `1` = seed `"1"`; 12 month-ends per 52 weeks | ✔ | ✔ |

## 3. What I fixed (smallest changes)

1. **`core/dmath.js` (new)**: `log`, `exp`, `cos`, `sin`, `pow` built only from + − × ÷ and `Math.sqrt/floor/round`, which every engine computes bit-for-bit the same. Within about 2e-15 of `Math`. `core/rng.js` `normal()` now uses them. This is what made Node and the Chrome worker agree (test 1).
2. **`core/ledger.js`**: new check `finiteNumbers` (id `finite`) in `DEFAULT_CHECKS`: every Float64/Float32 array in the world must be finite at week end; the break names the array and the state/good/nation.
3. **`saves/envelope.js`**: `openEnvelope` refuses a save whose typed arrays are missing or have the wrong kind or length (compared with a new world from the current tables), and turns decode errors into `SaveError` `damaged`.
4. **`core/hash.js`**: non-finite numbers are written as marked strings, so NaN / ±Infinity / null hash differently. Hashes of finite data are unchanged.
5. **`core/state.js`** `hashWorld` leaves out `world.alerts` (it is drained by the worker host, not by the harness). Saves still contain alerts.
6. **`harness/scenarios/*.json`**: `"tables": "maps/testmodel"`. Golden traces re-recorded (`node harness/run.js --all --record`), and `probe_rngwalk` again after fix 1.
7. **`harness/lib/golden.js`**: no golden file = fail, not n/a. `tests/harness.test.js` updated to expect that.
8. **`tests/review-p0.test.js` (new, 6 tests)**: fixes 2–5, a scan that fails if `core/` or `harness/lib/` (except `metrics.js`) calls `Math.log/exp/pow/sin/cos/...` or `Math.random`, and dmath accuracy and special values.
9. **`ARCHITECTURE.md`**: one line in the core rules: no engine-dependent maths in `core/`, use `core/dmath.js`.

## 4. What is left

1. **Artifact host still not checked.** The hostcheck page (`tools/hostcheck/`) was never opened in a browser, so the Phase 0 proof "the artifact host runs the worker build" is not done. Everything above ran on a local server, not on claude.ai.
2. **Worker `save` / `load` / `detail` still answer "not available yet".** The save round trip is proven in Node only, not through the worker. When wiring it, the host must also save its command `seq` counter (it restarts at 0 today).
3. **Worker that never answers**: `tryWorker` in `worker/client.js` waits forever if the worker loads but never posts; it needs a timeout that falls back. The fallback after a worker *load* failure was not tested in a browser (only "no Worker" in Node).
4. **`step` has no upper limit**: `{type:'step', weeks: 1e9}` blocks the worker with no way to pause.
5. **150 ms target not checked**: the scenarios check only the 250 ms hard limit. Timings are on empty stages, so they say nothing yet about the real budget.
6. **Ledger tolerance** is relative 1e-6 per cell per week; slow leaks below that can build up unseen. Fine for now; review when money is added (Phase 3).
7. **Commands bypass the ledger**: command handlers run before `ledger.begin`, so a handler that creates goods is never caught. Owners of commands (Phase 1+) should move goods only inside stages, or the ledger should begin before commands.
8. **Damaged-save check covers typed arrays only.** Lists (firms, buildings, banks) and their fields are not checked yet; each owner should add a shape check with `REMAP_LISTS`.
9. **dmath reduction**: `cos/sin` reduce by a rounded 2π, accurate to about 2e-15 for |x| up to about 50 and less for large x. Fine for random numbers; tell me if a stage needs trig of large angles.
10. `ui/debug.js` line 15 comment still talks about `tables/`; the code default (`maps/testmodel/`) is right. `worker/protocol.js` names `sim.worker.js`, the file is `worker/worker.js` (noted by the worker package).
11. The map check for test5/mid12 lives only in `tests/test-maps.test.js` and was not mutation-tested (the content-table checker was).
