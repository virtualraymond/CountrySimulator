"""Ask Claude to make each C# file faster while keeping its JavaScript pair's behaviour.

Writes review candidates only. Nothing in the game source is changed.

Usage:
  python tools/pair-optimize.py --pairs <pairs.json> --out <review folder> --dry-run
  python tools/pair-optimize.py --pairs <pairs.json> --out <review folder> --only 001,002 --budget-usd 5

Signs in through `ant auth login` (or ANTHROPIC_API_KEY if set).
Each pair writes: <id>/Cs.optimized.cs (if returned), <id>/response.md, <id>/meta.json.
"""
import argparse
import threading
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import sys
import time

import anthropic

GAME = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Opus 5.5 list prices, USD per million tokens (from the Claude API docs cache).
PRICE_IN = 4.00
PRICE_OUT = 20.00

SYSTEM = """You optimise one C# file from a Unity game (Ledger of Nations) against its JavaScript reference.

The JavaScript is the behavioural reference. For the same inputs the C# must produce the same results: same values, same order of operations, same floating-point arithmetic, same errors and same saved output.

Aim for extreme performance, not tidy-ups. Look first for the areas that can give order-of-magnitude or large constant-factor gains, then for smaller ones:
- algorithmic complexity: quadratic or repeated scans replaced by single passes, indexes, hash lookups, sorting once, caching or incremental updates;
- data layout: JSON/JToken/dictionary/string-keyed access replaced by arrays, structs, ids and precomputed indexes; contiguous memory and cache-friendly access;
- allocations: remove boxing, closures, LINQ, enumerators, string building, temporary lists and copies; reuse buffers and pools;
- hot-path restructuring: hoist invariant work out of loops, fuse loops, avoid repeated parsing or conversion, short-circuit early, specialise the common case;
- parallelism or batching only where results and order stay exactly the same.

Do not stop at micro-optimisations if a structural change is available. For every change say which area it falls in and give the expected speedup as an estimate (label it unmeasured), and rank changes from largest to smallest expected gain.

Do not change public signatures, serialized formats or anything other code depends on. If a change could alter any result, keep the behaviour identical or leave it out and say so; list bigger changes that need other files to change under Risks.

Answer in this order:
1. "Changes": one line per change, largest expected gain first, with area, reason and estimated speedup.
2. "Risks": one line per change that could alter behaviour, or "none".
3. The complete optimised file in one ```csharp block.

If no safe improvement exists, say so under Changes and return the original file unchanged in the block."""

CODE_RE = re.compile(r"```csharp\s*\n(.*?)\n```", re.S)


def build_user(cs_path, cs_text, js_path, js_text):
    return (
        f"C# file: {cs_path}\n```csharp\n{cs_text}\n```\n\n"
        f"JavaScript reference: {js_path}\n```javascript\n{js_text}\n```"
    )


def read(rel):
    with open(os.path.join(GAME, rel.replace("/", os.sep)), encoding="utf-8") as f:
        return f.read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pairs", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="claude-opus-5-5")
    ap.add_argument("--only", default="")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--budget-usd", type=float, default=5.0)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--max-tokens", type=int, default=64000)
    ap.add_argument("--parallel", type=int, default=1, help="pairs sent at once")
    args = ap.parse_args()

    with open(args.pairs, encoding="utf-8") as f:
        pairs = json.load(f)
    if args.only:
        wanted = set(args.only.split(","))
        pairs = [p for p in pairs if p["id"] in wanted]

    client = anthropic.Anthropic(max_retries=8)
    spent = 0.0
    total_in_est = 0.0

    lock = threading.Lock()
    state = {"spent": 0.0, "stop": False}

    def work(p):
        cs_text, js_text = read(p["cs"]), read(p["js"])
        user = build_user(p["cs"], cs_text, p["js"], js_text)
        messages = [{"role": "user", "content": user}]

        folder = os.path.join(args.out, p["id"])
        if os.path.exists(os.path.join(folder, "meta.json")) and not args.force:
            print(f"{p['id']} already done (use --force to redo)", flush=True)
            return
        with lock:
            if state["spent"] >= args.budget_usd:
                state["stop"] = True
        if state["stop"]:
            print(f"budget reached; skipping {p['id']}", flush=True)
            return

        os.makedirs(folder, exist_ok=True)
        t0 = time.time()
        with client.messages.stream(
            model=args.model,
            max_tokens=args.max_tokens,
            system=SYSTEM,
            messages=messages,
            thinking={"type": "adaptive"},
            output_config={"effort": "high"},
        ) as stream:
            msg = stream.get_final_message()

        text = "".join(b.text for b in msg.content if b.type == "text")
        cost = msg.usage.input_tokens * PRICE_IN / 1e6 + msg.usage.output_tokens * PRICE_OUT / 1e6
        with lock:
            state["spent"] += cost
            total = state["spent"]

        with open(os.path.join(folder, "response.md"), "w", encoding="utf-8") as f:
            f.write(text)
        m = CODE_RE.search(text)
        if m:
            with open(os.path.join(folder, "Cs.optimized.cs"), "w", encoding="utf-8", newline="\n") as f:
                f.write(m.group(1) + "\n")
        meta = {
            "id": p["id"], "cs": p["cs"], "js": p["js"], "model": args.model,
            "stop_reason": msg.stop_reason, "input_tokens": msg.usage.input_tokens,
            "output_tokens": msg.usage.output_tokens, "est_usd": round(cost, 4),
            "has_code": bool(m), "seconds": round(time.time() - t0, 1),
        }
        with open(os.path.join(folder, "meta.json"), "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=1)
        print(f"{p['id']}  stop={msg.stop_reason}  code={'yes' if m else 'NO'}  usd={cost:.3f}  total=${total:.2f}", flush=True)

    if args.dry_run:
        for p in pairs:
            messages = [{"role": "user", "content": build_user(p["cs"], read(p["cs"]), p["js"], read(p["js"]))}]
            n = client.messages.count_tokens(model=args.model, system=SYSTEM, messages=messages).input_tokens
            est_out = min(32000, int(n * 0.6))
            cost = n * PRICE_IN / 1e6 + est_out * PRICE_OUT / 1e6
            total_in_est += cost
            print(f"{p['id']}  in={n:>7}  est_out={est_out:>6}  est_usd={cost:.3f}  {p['cs']}")
    elif args.parallel > 1:
        with ThreadPoolExecutor(max_workers=args.parallel) as ex:
            for fut in [ex.submit(work, p) for p in pairs]:
                try:
                    fut.result()
                except Exception as e:
                    print(f"error: {e!r}", flush=True)
    else:
        for p in pairs:
            work(p)
            if state["stop"]:
                break

    if args.dry_run:
        print(f"estimated input+output cost for {len(pairs)} pairs: ${total_in_est:.2f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
