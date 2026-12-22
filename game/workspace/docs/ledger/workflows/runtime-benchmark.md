# Measure a runtime change

Raymond owns playtesting. Run simulations (including balancing), full UI captures, comparison tests, performance tests, profiling and traces only in batches Raymond directly requests. Never launch them automatically, including for debugging, review or close-out. Default to static analysis and saved evidence. Label estimates clearly.

For Raymond's manual [trade toggle](../runs/Trade-toggle/README.md), compare fresh starts with identical settings. Keep these diagnostics separate from matched speed claims because one arm changes the economy.

Start with the [performance reference](../reference/performance.md), [worked Earth trial](../runs/Earth-104-20pct/README.md) and [weekly samples](../runs/Earth-104-20pct/full-weeks.csv). Read saved evidence first. Use [unity-tick-trace](unity-tick-trace.md) for attribution and profiler overhead. For new work use the private game checkout. Check STATUS, simulation permission and ledger-coordination before each restricted phase.

## Read a completed comparison

Group rows by pair and attempt. Within each launch check all weeks are consecutive and sum weekly milliseconds before converting to seconds. Report the median and range of launch totals for each build. Never pool pilots with full trials or treat weeks from a launch as independent repetitions.

For the six-pair Earth example, set `$archive` to the complete Perf archive linked from the worked trial. With Python 3.12+ read the candidate hash from its build identity. The pinned scripts are specific to this baseline, opening and protocol.

```powershell
$identity = Get-Content "$archive/v6/build-identity.json" -Raw | ConvertFrom-Json
$sha = $identity.sha256.'GameAssembly.dll'
python -B "$archive/goalpairs/score.py" "$archive/v6/full" --mode full --candidate-hash $sha
if ($LASTEXITCODE) { throw 'Trial validation failed' }
```

The paired estimate uses one natural log of candidate / baseline per pair. Exponentiate the mean and its two-sided Student t interval, then subtract one and multiply by 100 for percent change. Negative means less time. The example’s six-pair design uses five degrees of freedom and assumes independent, approximately normal log ratios. The 20% goal requires the upper confidence bound on the ratio to be at most 0.80. The historical median threshold is a separate descriptive check.

## Plan a fresh comparison

1. Define the question, baseline, workload, timing boundaries, exclusions, sample count, analysis and success rule before observing results. Name the revision and patch for each build. Keep the same content, opening hash, seed, scenario, commands, network, autosave, speed, camera, resolution and warm-up. Capture hardware, build logs, binary hashes, compiler, launch flags, GC settings and load samples.
2. Use clean Windows IL2CPP players with normal collection. Keep Release iteration separate from final Master measurements. Verify [backend evidence](../SETUP.md#unity-backends). Standard and Deep probes are for diagnosis. `Unity/MethodProfiler/report.py --baseline` estimates instrumentation overhead for a matched revision. A before/after experiment needs independent clean runs of both revisions.
3. Use fresh processes, stagger launches and balance order. The Earth example uses CB, BC, BC, CB, CB, BC, with C the candidate. Recheck clearance and available memory before each launch. Monitor competing players, compilers, CPU, disk and memory pressure. Preserve failed attempts and reasons. Repeat a rejected pair only if the requested batch allows retries, preserving the assigned order. Never drop a slow accepted observation or stop on a promising result.
4. Check completed weeks, boundaries and settings against the log. Sum Step-to-map-ready intervals for the Earth harness. Separate startup and presentation latency. Inspect year 1 versus year 2 and month ends (completed week modulo 13 equals 4, 8 or 0) separately. Label these exploratory. Report sample count, spread, effect, interval and exclusions. Separate process peak working set from managed allocations.
5. State the scope of correctness evidence. When authorized, compare matched state hashes, saves, commands, reports, ledgers and alerts at named checkpoints. Record the first divergence. If parity was omitted, say so. Different workload counts may reflect changed counter coverage. Limit measured claims to the tested revision.
