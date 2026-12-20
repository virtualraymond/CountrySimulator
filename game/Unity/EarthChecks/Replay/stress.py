"""Generate or verify the separate UI stress trace. No camera poses are set."""
import csv
import json
import sys
from pathlib import Path


def generate(path):
    inputs = []

    def event(kind, ms, x, y, delta=None):
        inputs.append([kind, ms, ms, x, y, delta])

    # 2 seconds to approach the physical switch, then 60 direction changes.
    for i in range(6):
        event("wheel", i * 140, .27, .38, -250)
    for half in range(60):
        for step in range(10):
            event("wheel", 2000 + half * 500 + step * 46, .5, .5, 125 if half % 2 == 0 else -125)
    # 60 full seconds of dragging through the antimeridian. Begin and end
    # each sweep on-screen so every press can be routed to the map.
    for sweep in range(90):
        start = 33000 + sweep * 2000 / 3
        event("pointerdown", start, .87, .5)
        for step in range(1, 41):
            event("pointermove", start + step * 16, .87 - step * .74 / 40, .5)
        event("pointerup", start + 650, .13, .5)
    path.write_text(json.dumps(dict(rect=dict(x=0, y=0, width=1, height=1),
                                    inputs=inputs, t0=0, t1=94000)), encoding="utf8")


def verify(path):
    with path.open(encoding="utf8") as stream:
        rows = [{k: float(v) for k, v in row.items()} for row in csv.DictReader(stream)]
    if len(rows) < 2 or rows[-1]["ms"] < 94000 or sum(r["events"] for r in rows) != 4386:
        raise ValueError("Incomplete stress trace")
    for start, end, title in [(2000, 32000, "reverse"), (33000, 93000, "pan")]:
        group = [r for r in rows if start <= r["ms"] <= end]
        pairs = list(zip(group, group[1:]))
        changes = sorted(b["ms"] - a["ms"] for a, b in pairs)
        print(title, "p50/p95/p99/max update ms", *(round(changes[int(q*(len(changes)-1))], 2)
              for q in (.5, .95, .99, 1)), "over 33", sum(v > 33 for v in changes))
        if title == "reverse":
            switched = sum((a["zoom"] > 33) != (b["zoom"] > 33) for a, b in pairs)
            print("switches", switched)
            if switched < 58:
                raise ValueError("Missing reversals")
        else:
            travel = sum((b["x"] - a["x"] + 180) % 360 - 180 for a, b in pairs)
            print("signed longitude travel", round(travel, 2), "peak resident tiles", max(r["tiles"] for r in group))
            if travel < 360 or max(r["tiles"] for r in group) != 384:
                raise ValueError("Long pan missed wrap or cache limit")


if __name__ == "__main__":
    for arg in sys.argv[1:]:
        file = Path(arg)
        if file.suffix == ".json":
            generate(file)
        elif file.suffix == ".csv":
            verify(file)
        else:
            raise ValueError("Use .json for a fresh trace or .csv for results")
