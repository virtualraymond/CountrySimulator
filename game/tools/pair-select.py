"""Select C#/JavaScript pairs from the equivalency map and check both files exist in the checkout.

Usage:
  python tools/pair-select.py --map "<Ledger Map.csv>" --out <pairs.json>

Keeps rows with category Native and relationship supporting, and a JavaScript path.
Each pair records the C# and JS paths and byte sizes. Nothing is written into the game.
"""
import argparse
import csv
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.dirname(HERE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--map", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--category", default="Native")
    ap.add_argument("--relationship", default="supporting")
    args = ap.parse_args()

    with open(args.map, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))

    pairs, missing = [], []
    seen = set()
    for r in rows:
        if r["category"] != args.category or r["relationship"] != args.relationship or not r["js_path"]:
            continue
        key = (r["cs_path"], r["js_path"])
        if key in seen:
            continue
        seen.add(key)
        cs = os.path.join(GAME, r["cs_path"].replace("/", os.sep))
        js = os.path.join(GAME, r["js_path"].replace("/", os.sep))
        if not (os.path.isfile(cs) and os.path.isfile(js)):
            missing.append(key)
            continue
        pairs.append({
            "id": f"{len(pairs) + 1:03d}",
            "cs": r["cs_path"],
            "js": r["js_path"],
            "cs_bytes": os.path.getsize(cs),
            "js_bytes": os.path.getsize(js),
            "role": r["role"],
        })

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(pairs, f, indent=1)
    print(f"pairs: {len(pairs)}  missing on this checkout: {len(missing)}")
    for cs, js in missing[:20]:
        print(f"  missing: {cs} | {js}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
