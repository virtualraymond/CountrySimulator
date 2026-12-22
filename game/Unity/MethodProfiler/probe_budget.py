"""Choose tiny frequent methods to leave unprobed. Run python probe_budget.py CAPTURE --out exclude.json."""
import argparse
import csv
import json
from collections import Counter
from pathlib import Path


def table(folder, name):
    with (folder / (name + ".csv")).open(encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream, strict=True)


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def budget(capture, min_calls_per_week=25000, max_mean_ns=2000):
    """Return the exclusion list and the share of all recorded calls it covers."""
    capture = Path(capture).resolve(strict=True)
    # Ids are local to one build. Only signatures leave this function.
    keys = {int(m["id"]): m["key"] for m in read(capture / "manifest.json") if m["included"]}
    weeks = ({int(r["week"]) for r in table(capture, "weeks")}
             if (capture / "weeks.csv").is_file() else None)
    calls, total_ns = Counter(), Counter()
    if (capture / "hotspots.csv").is_file():
        rows = list(table(capture, "hotspots"))
        if weeks is None:
            weeks = {int(r["week"]) for r in rows} - {0}
        rows = [r for r in rows if int(r["week"]) == 0]
    else:
        if weeks is None:
            raise ValueError("methods.csv needs weeks.csv")
        # Unfinished week rows are ignored, as in report.py.
        rows = (r for r in table(capture, "methods") if int(r["week"]) in weeks)
    if not weeks:
        raise ValueError("No recorded weeks")
    for r in rows:
        i = int(r["id"])
        if i not in keys:
            raise ValueError(f"Unknown method {i}")
        calls[keys[i]] += int(r["calls"])
        total_ns[keys[i]] += int(r["total_ns"])
    methods = [dict(key=key, calls_per_week=n / len(weeks), mean_ns=total_ns[key] / n)
               for key, n in calls.items()
               if n and n / len(weeks) >= min_calls_per_week and total_ns[key] / n < max_mean_ns]
    methods.sort(key=lambda m: (-m["calls_per_week"], m["key"]))
    result = dict(source=str(capture))
    for name in ("run.json", "player.json"):
        path = capture / name
        revision = read(path).get("revision") if path.is_file() else None
        if revision:
            result["source_revision"] = revision
            break
    result.update(rule=dict(min_calls_per_week=min_calls_per_week, max_mean_ns=max_mean_ns,
                            recorded_weeks=len(weeks)), methods=methods)
    total = sum(calls.values())
    share = sum(calls[m["key"]] for m in methods) / total if total else 0
    return result, share


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--min-calls-per-week", type=float, default=25000)
    parser.add_argument("--max-mean-ns", type=float, default=2000)
    args = parser.parse_args()
    result, share = budget(args.capture, args.min_calls_per_week, args.max_mean_ns)
    args.out.write_text(json.dumps(result, indent=2), encoding="utf8")
    print(f"{len(result['methods'])} methods excluded, {share:.1%} of all recorded calls")
