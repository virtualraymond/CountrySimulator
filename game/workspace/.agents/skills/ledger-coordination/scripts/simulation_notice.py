"""Post and clear an in-game simulation window in the shared STATUS.md."""
import argparse
import datetime as dt
import os
from pathlib import Path
import re
import uuid


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("start", "end", "list"))
    p.add_argument("--session", default=os.getenv("CODEX_THREAD_ID"))
    p.add_argument("--minutes", type=int)
    p.add_argument("--workload")
    p.add_argument("--owner", help="readable task owner")
    p.add_argument("--phase", choices=("play", "compile", "link", "packaging", "suite", "integration", "profiling", "queued"))
    args = p.parse_args()
    path = Path(__file__).resolve().parents[4] / "STATUS.md"
    heading = "## Simulation windows"
    if args.action != "list" and not re.fullmatch(r"[A-Za-z0-9-]{8,80}", args.session or ""):
        p.error("supply your full session ID")
    if args.action == "start" and (not args.minutes or args.minutes < 1 or not args.workload
                                  or len(args.workload) > 78 or not args.workload.isprintable()):
        p.error("supply positive --minutes and a one-line --workload of up to 78 characters")
    if args.owner is not None and (not args.owner.strip() or not args.owner.isprintable() or len(args.owner)>32):
        p.error("supply a one-line owner of 1 to 32 characters")
    import msvcrt
    with (Path.home() / "lon/status.lock").open("a+b") as lock_file:
        lock_file.seek(0)
        msvcrt.locking(lock_file.fileno(), msvcrt.LK_LOCK, 1)
        raw = path.read_bytes()
        text = raw.decode("utf-8")
        newline = "\r\n" if "\r\n" in text else "\n"
        lines = text.splitlines()
        begin = lines.index(heading) + 1
        end = next(i for i in range(begin, len(lines)) if lines[i].startswith("## "))
        key = f"- sid:{args.session} "
        others = [line for line in lines[begin:end] if line.startswith("- sid:") and not line.startswith(key)]
        if args.action == "list":
            print("\n".join(line for line in lines[begin:end] if line.startswith("- sid:")) or "No posted windows")
            return
        rows = [line for line in lines[begin:end] if not line.startswith(key)]
        if args.action == "start":
            now = dt.datetime.now().astimezone()
            finish = now + dt.timedelta(minutes=args.minutes)
            line = f"{key}{now:%d %b %H:%M} to {finish:%d %b %H:%M %z} | {args.workload}"
            if args.owner or args.phase:
                label = " / ".join(value for value in (args.owner, args.phase) if value)
                line = line[:-len(args.workload)] + label + " | " + args.workload
            rows.insert(len(rows) - 1 if rows and not rows[-1] else len(rows), line)
        updated = (newline.join(lines[:begin] + rows + lines[end:]) + newline).encode("utf-8")
        if updated != raw:
            temp = path.with_name("STATUS." + uuid.uuid4().hex + ".tmp")
            try:
                temp.write_bytes(updated)
                if path.read_bytes() != raw:
                    raise SystemExit("STATUS changed. Retry.")
                os.replace(temp, path)
            finally:
                temp.unlink(missing_ok=True)
        print("Other posted simulations", *others, sep="\n")
        if args.action == "start":
            print("Posted", line)
            print("Recheck STATUS immediately before launch. Use STATUS alone for scheduling.")


if __name__ == "__main__":
    main()
