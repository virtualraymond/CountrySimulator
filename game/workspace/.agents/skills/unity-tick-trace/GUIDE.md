# Trace a simulation slowdown

For a batch Raymond requests, follow the [capture, allocation and trace interpretation workflow](../../../docs/ledger/workflows/unity-tick-trace.md).

## Legacy stage traces

For a stages.txt with `heap BYTES` week boundaries and optional `pair NAME MS CALLS [MAX_MS]` rows, set `$skill` to this skill directory and run the [stage reader](scripts/trace_totals.py) on a saved copy.

    python -B "$skill/scripts/trace_totals.py" "$run/stages.txt" --weeks 104 --mode weekly

Use the recorded week count. Choose weekly for reset counters or cumulative only when the writer records running totals. Missing timers are unknown. Validate the trace writer before using this on another format.
