"""Offline only. No check executables or game worlds are launched."""
import argparse, csv, hashlib, itertools, json, math, shutil, subprocess, sys
from pathlib import Path

here = Path(__file__).resolve().parent
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def check_control():
    folder = here / "Control"
    manifest = json.loads((folder/"manifest.json").read_text())
    for name, expected in manifest["files"].items():
        require(digest(folder/name)==expected, "Changed control input "+name)
    case = manifest["coupled"]
    require(case["seed"] is None and case["save"] is None and case["workers"]==1 and
            not any(case[key] for key in ("pooling","coordinated","history")), "Invalid deterministic control settings")
    require(digest(here/"CoupledFreightChecks.cs")==case["input"],"Changed coupled instrument")
    return case

def check_series(path,case):
    seen=set()
    with path.open(encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            key=(float(row["step"]),float(row["opening"]),float(row["shipCapacity"]),row["shock"],int(row["week"]))
            require(key not in seen, f"Duplicate observation {key}")
            seen.add(key)
            for field in ("delivered","cash","originStock","destinationStock","unmet","stockResidual","quotedExtra"):
                require(math.isfinite(float(row[field])),f"Invalid {field} at {key}")
    expected=set(itertools.product(case["steps"],case["opening"],case["ships"],["True","False"],range(1,case["weeks"]+1)))
    require(seen==expected,f"Incomplete coupled history, missing {len(expected-seen)}, unexpected {len(seen-expected)}")
    with path.with_suffix(".conditional.csv").open(encoding="utf-8-sig") as f:
        rows=list(csv.DictReader(f))
        require(len(rows)==12 and {(float(r["speed"]),float(r["opening"]),float(r["ships"])) for r in rows}
                ==set(itertools.product(case["steps"],case["opening"],case["ships"])),"Incomplete conditional grid")

def main():
    args=argparse.ArgumentParser()
    args.add_argument("lab",type=Path)
    args.add_argument("output",type=Path)
    args.add_argument("--series",type=Path,nargs=2)
    a=args.parse_args()
    case=check_control()
    if a.series:
        require(a.series[0].resolve()!=a.series[1].resolve(),"Reused series")
        for path in a.series: check_series(path,case)
    output=a.output.resolve()
    output.mkdir(parents=True,exist_ok=False)
    lab=output/"lab"
    shutil.copytree(a.lab,lab)
    commands=[["node",x+".js"] for x in ("cases","networks","stress-net","stress-routes")]
    commands.extend([[sys.executable,"probe.py"],[sys.executable,"verify.py"],["node",str(here/"reference.mjs"),str(lab)]])
    log=[]
    for cmd in commands:
        name=Path(cmd[1]).stem
        with (output/(name+".log")).open("wb") as stream:
            result=subprocess.run(cmd,cwd=lab,stdout=stream,stderr=subprocess.STDOUT)
        log.append(dict(command=cmd,exit=result.returncode))
        (output/"commands.json").write_text(json.dumps(log,indent=2))
        print(name,result.returncode,flush=True)
        result.check_returncode()
    changed=[]
    for src in a.lab.glob("*.csv"):
        if src.read_text()!= (lab/src.name).read_text(): changed.append(src.name)
    require(not changed,"CSV divergence "+str(changed))
    print("Matched archived CSV files",len(list(a.lab.glob("*.csv"))))
    subprocess.run(["node",str(here/"outcomes.mjs"),str(output)],check=True)

if __name__=="__main__": main()
