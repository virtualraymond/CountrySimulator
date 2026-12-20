"""Summarize player updates. Never infer displayed frames from CPU samples."""
import csv
import math
from pathlib import Path
import sys


def report(path):
    with path.open(encoding="utf-8-sig") as handle:
        rows = [{k: float(v) for k, v in row.items()} for row in csv.DictReader(handle)]
    if len(rows) < 2 or rows[-1]["ms"] < 17000:
        raise ValueError("Incomplete route")
    intervals = [b["ms"] - a["ms"] for a, b in zip(rows, rows[1:])]
    if min(intervals) <= 0:
        raise ValueError("Non-monotone timestamps")
    print(path.name, len(rows), "updates,", int(sum(r["events"] for r in rows)), "events")
    for field in ("interval", "input", "advance", "draw", "pages", "grid", "town", "rivers", "mesh", "labels",
                  "submit", "read", "copy", "encoding", "cpu", "gpu"):
        if field != "interval" and field not in rows[0]:
            continue
        values = sorted(intervals if field == "interval" else [r[field] for r in rows])
        if not all(math.isfinite(v) for v in values):
            raise ValueError(field)
        if values[-1] == 0:
            print(field, "unavailable")
            continue
        percentiles = [values[math.ceil(q * len(values)) - 1] for q in (.5, .95, .99, 1)]
        print(field, "p50/p95/p99/max ms", *(round(v, 3) for v in percentiles),
              "over 33 ms", sum(v > 33 for v in values))
    print("slowest draw at", max(rows, key=lambda r: r["draw"])["ms"], "ms")
    peak = max(rows, key=lambda r: r["zoom"])
    print("peak", peak["zoom"], "at", peak["x"], peak["y"], "end", rows[-1]["zoom"])
    if peak["zoom"] < 1000 or rows[-1]["zoom"] > 12 or max(r["x"] for r in rows) < 70:
        raise ValueError("Replay missed a required navigation phase")


if __name__ == "__main__":
    for filename in sys.argv[1:]:
        report(Path(filename))
