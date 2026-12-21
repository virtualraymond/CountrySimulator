"""Run Aurelith correctness checks on .NET 8. Requires game-time clearance."""
import argparse
import csv
import json
import shutil
import subprocess
from pathlib import Path

import report
import stage


def check(root, content, weaver, weeks):
    if weeks < 1 or not (content / "aurelith.opening.gz").is_file():
        raise ValueError("Expected positive week count and staged native content")
    root = stage.destination(root)
    root.mkdir(parents=True)
    for mode in ("clean", "standard", "deep"):
        project = root / mode
        stage.stage(project, mode, "Release", preflight=True, weaver=weaver)
        harness = project / "ParityCheck"
        shutil.copytree(stage.HERE / "ParityCheck", harness, ignore=shutil.ignore_patterns("bin", "obj"))
        shutil.copyfile(stage.HERE / "Weaver/global.json", harness / "global.json")
        output = project / "Assets/StreamingAssets/MethodProfiler"
        record = output / "run.json"
        run = json.loads(record.read_text(encoding="utf8"))
        run.update(backend=".NET 8", scenario="Aurelith first playable nation standard",
                   weeks=weeks, purpose="correctness only")
        record.write_text(json.dumps(run, indent=2), encoding="utf8")
        subprocess.run(["dotnet", "build", "-c", "Release", "-m:1",
                        "-p:TraceMethods=" + str(mode != "clean").lower()], cwd=harness, check=True)
        subprocess.run(["dotnet", harness / "bin/Release/net8.0/ParityCheck.dll",
                        content.resolve(), output, mode, str(weeks)], cwd=harness, check=True)
        with (output / "states.csv").open(encoding="utf-8-sig", newline="") as stream:
            states = list(csv.DictReader(stream))
        if [int(s["week"]) for s in states] != list(range(1, weeks + 1)):
            raise ValueError(f"{mode} missing state hashes")
        if mode == "clean":
            baseline = states
        elif states != baseline:
            raise ValueError(f"{mode} differs from clean. Compare states.csv under {root}")
        run.update(complete=True, world_hash=states[-1]["sha256"])
        record.write_text(json.dumps(run, indent=2), encoding="utf8")
        if mode != "clean":
            capture = report.summarize(output)
            if (capture["warnings"] or not capture["hotspots"] or
                    any(row["deep"] != int(mode == "deep") for row in capture["weeks"])):
                raise ValueError(f"{mode} incomplete method capture")
        print(mode, output, run["world_hash"])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("content", type=Path)
    cli.add_argument("--weaver", type=Path, required=True)
    cli.add_argument("--weeks", type=int, default=1)
    check(**vars(cli.parse_args()))
