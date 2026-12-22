# Measure a runtime change

For a batch Raymond requests, follow the [matched timing and paired analysis workflow](../../../docs/ledger/workflows/runtime-benchmark.md).

## Historical browser comparisons

The [legacy comparison reader](scripts/compare_runs.py) requires all three groups, including Chrome. Use only for saved historical runs with compatible boundaries. Set `$skill` to this skill directory.

    python -B "$skill/scripts/compare_runs.py" --weeks 8 --block 4 --before old.log --after new.log --chrome browser.json

Unity inputs use CHECK week and elapsed markers in ms. Browser inputs use seen entries with week and roundtrip in ms. Supply complete launches and a block size that divides the window. Saved ms equals before minus after. Gap ms equals after minus Chrome. Browser snapshot arrival and Unity map readiness differ. This reader does not implement paired inference or validate state parity.
