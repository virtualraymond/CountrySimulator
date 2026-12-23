"""Summarise Windows CPU samples of the Ledger player.

UNVERIFIED RECORDER: this has never been run on this machine. Its overhead and
symbol resolution are unmeasured. The xperf dumper layout it parses has not been
checked against output from the installed toolkit.

  python sample_report.py export <captureDir> --xperf <xperf.exe>
      reads <captureDir>/cpu.etl (or --etl <path>), writes
      <captureDir>/cpu_samples.csv
  python sample_report.py <captureDir>
      reads cpu_samples.csv, writes sample_summary.json and sample.html

Counts are self samples (the function at the instruction pointer), not inclusive
time. _NT_SYMBOL_PATH and _NT_SYMCACHE_PATH are inherited from the caller.
"""
import argparse
import collections
import csv
import html
import itertools
import json
import pathlib
import re
import subprocess

PROCESS = "Ledger.exe"
CSV_NAME = "cpu_samples.csv"
CSV_COLUMNS = ("Process", "PID", "Module", "Function", "Weight")
DUMP_PROCESS = "Process Name ( PID)"
DUMP_FUNCTION = "Image!Function"
DUMP_COUNT = "Count"
UNRESOLVED = "(unresolved)"
TOP = 40

_SUFFIX = re.compile(r"_m[0-9A-Fa-f]+(?:_(?:gshared|inline|gshared_inline))?$")
_PROCESS = re.compile(r"^(.*?)\s*\(\s*(-?\d+)\s*\)$")


class NoHeader(ValueError):
    """The dumper output ended without a SampledProfile header."""


def demangle(name):
    """HEURISTIC readable form of an IL2CPP symbol.

    Strips the _m<hex> suffix, then treats the text before the first "_" as the
    type and the rest as the method. Types containing "_" (generics, nested or
    namespaced names) split wrongly. Names without the suffix are unchanged.
    """
    match = _SUFFIX.search(name)
    if not match:
        return name
    stem = name[: match.start()]
    kind, separator, method = stem.partition("_")
    if not separator or not kind or not method:
        return stem
    return f"{kind}.{method}"


def _split_symbol(symbol):
    module, separator, function = symbol.strip().strip('"').partition("!")
    function = function.strip()
    if not separator or not function or function == "?" or function.startswith("0x"):
        function = UNRESOLVED
    return module.strip() or UNRESOLVED, function


def parse_dump(lines):
    """Total Ledger SampledProfile rows of `xperf -a dumper` text.

    Returns {(process, pid, module, function): weight}. Function names can hold
    unquoted commas, so the symbol is rejoined from the last field with "!".
    """
    columns = None
    in_header = False
    totals = collections.Counter()
    for line in lines:
        text = line.strip()
        if text == "BeginHeader":
            in_header = True
            continue
        if text == "EndHeader":
            in_header = False
            if columns is None:
                raise ValueError("xperf dump header has no SampledProfile line")
            continue
        if not text.startswith("SampledProfile,"):
            continue
        fields = [field.strip() for field in text.split(",")]
        if in_header:
            columns = fields
            missing = [c for c in (DUMP_PROCESS, DUMP_FUNCTION, DUMP_COUNT) if c not in columns]
            if missing:
                raise ValueError(f"xperf dump is missing columns {missing}; found {columns}")
            process_at = columns.index(DUMP_PROCESS)
            symbol_at = columns.index(DUMP_FUNCTION)
            count_from_end = columns.index(DUMP_COUNT) - len(columns)
            continue
        if columns is None:
            raise ValueError("SampledProfile data appeared before its header")
        process = _PROCESS.match(fields[process_at])
        if not process or process.group(1).lower() != PROCESS.lower():
            continue
        middle = fields[symbol_at:count_from_end]
        start = next((i for i in range(len(middle) - 1, -1, -1) if "!" in middle[i]), len(middle) - 1)
        module, function = _split_symbol(",".join(middle[start:]))
        totals[(process.group(1), int(process.group(2)), module, function)] += int(fields[count_from_end])
    if columns is None:
        raise NoHeader("No SampledProfile header found in xperf output")
    return totals


def _head(path, count=10):
    with path.open(encoding="utf-8", errors="replace") as source:
        return "".join(itertools.islice(source, count)).rstrip() or "(empty)"


def export(capture, xperf, etl=None):
    """Stream the dumper through parse_dump so no text dump is kept on disk."""
    capture = pathlib.Path(capture)
    command = [str(xperf), "-i", str(etl or capture / "cpu.etl"), "-tle", "-symbols", "-a", "dumper"]
    log = capture / "xperf.log"
    with log.open("w", encoding="utf-8") as errors:
        with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors,
                              encoding="utf-8", errors="replace") as process:
            try:
                totals = parse_dump(process.stdout)
            except NoHeader as error:
                # The stream is exhausted: let xperf finish writing its errors.
                process.wait()
                errors.flush()
                raise ValueError(f"{error} (exit code {process.returncode}). "
                                 f"xperf stderr ({log}):\n{_head(log)}") from error
            except BaseException:
                process.kill()
                raise
    if process.returncode:
        raise RuntimeError(f"xperf failed with exit code {process.returncode}; see {log}")
    if not totals:
        raise ValueError(f"No {PROCESS} CPU samples in the trace")
    with (capture / CSV_NAME).open("w", newline="", encoding="utf-8") as out:
        writer = csv.writer(out)
        writer.writerow(CSV_COLUMNS)
        for key, weight in totals.most_common():
            writer.writerow((*key, weight))


def player_pids(capture):
    """PIDs player_launch.ps1 recorded in load.jsonl; empty when unavailable."""
    path = pathlib.Path(capture) / "load.jsonl"
    if not path.exists():
        return set()
    pids = set()
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip().lstrip("\ufeff")
        if line:
            pid = json.loads(line).get("playerPid")
            if pid:
                pids.add(int(pid))
    return pids


def _category(module):
    lower = module.lower()
    if lower == "gameassembly.dll":
        return "GameAssembly"
    if lower == "unityplayer.dll":
        return "Unity"
    return "OS and other"


def summarise(path, pids=()):
    with open(path, newline="", encoding="utf-8-sig") as source:
        reader = csv.DictReader(source)
        missing = [c for c in CSV_COLUMNS if c not in (reader.fieldnames or [])]
        if missing:
            raise ValueError(f"{path} is missing columns {missing}; found {reader.fieldnames}")
        modules = collections.Counter()
        categories = collections.Counter()
        functions = collections.Counter()
        for row in reader:
            if row["Process"].lower() != PROCESS.lower():
                continue
            if pids and int(row["PID"]) not in pids:
                continue
            weight = int(row["Weight"])
            modules[row["Module"]] += weight
            categories[_category(row["Module"])] += weight
            functions[(row["Module"], row["Function"])] += weight
    total = sum(modules.values())
    if not total:
        raise ValueError(f"No {PROCESS} samples for the recorded player in {path}")

    def entry(samples):
        return {"samples": samples, "share": samples / total}

    unresolved = sum(n for (_, function), n in functions.items() if function == UNRESOLVED)
    return {
        "verified": False,
        "process": PROCESS,
        "pids": sorted(pids),
        "samples": total,
        "unresolved": entry(unresolved),
        "categories": [{"name": k, **entry(n)} for k, n in categories.most_common()],
        "modules": [{"module": k, **entry(n)} for k, n in modules.most_common()],
        "functions": [
            {"module": module, "function": function,
             "readable": demangle(function) if _category(module) == "GameAssembly" else function,
             **entry(n)}
            for (module, function), n in functions.most_common()
        ],
    }


def render(summary):
    rows = "".join(
        f"<tr><td>{html.escape(f['module'])}</td>"
        f"<td title=\"{html.escape(f['function'])}\">{html.escape(f['readable'])}</td>"
        f"<td>{f['samples']}</td><td>{f['share']:.1%}</td></tr>"
        for f in summary["functions"][:TOP]
    )
    return (
        "<!doctype html><meta charset=\"utf-8\"><title>Ledger CPU samples</title>"
        "<style>body{font:14px sans-serif}td,th{padding:2px 10px;text-align:left}</style>"
        f"<h1>Top {TOP} functions by self samples</h1>"
        "<p>Unverified recorder: overhead and symbol resolution are unmeasured. "
        "Readable names are heuristic; hover for the raw symbol.</p>"
        f"<p>{summary['samples']} samples, {summary['unresolved']['share']:.1%} unresolved.</p>"
        "<table><tr><th>Module</th><th>Function</th><th>Samples</th><th>Share</th></tr>"
        f"{rows}</table>"
    )


def report(capture):
    capture = pathlib.Path(capture)
    summary = summarise(capture / CSV_NAME, player_pids(capture))
    (capture / "sample_summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    (capture / "sample.html").write_text(render(summary), encoding="utf-8")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("args", nargs="+", metavar="[export] captureDir")
    parser.add_argument("--xperf")
    parser.add_argument("--etl")
    options = parser.parse_args(argv)
    if len(options.args) == 2 and options.args[0] == "export" and options.xperf:
        export(options.args[1], options.xperf, options.etl)
    elif len(options.args) == 1:
        report(options.args[0])
    else:
        parser.error("use <captureDir>, or export <captureDir> --xperf <path> [--etl <path>]")


if __name__ == "__main__":
    main()
