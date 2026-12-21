"""Check and summarize the two recorded coupled runs, without advancing game time."""
from pathlib import Path
from collections import defaultdict
import csv, json, sys
from offline import check_control, check_series, require

def records(path):
    with path.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))

def report(root):
    control=check_control()
    results=[]
    ordinary={}
    for folder,mode in [("native01","ordinary"),("native01","paired"),("native02","ordinary"),("native02","paired")]:
        path=root/folder/(mode+".csv")
        check_series(path,control)
        cases=defaultdict(list)
        for row in records(path):
            key=(row["opening"],row["shipCapacity"],row["step"],row["shock"])
            cases[key].append(row)
        for gate in records(path.with_suffix(".conditional.csv")):
            key=gate["opening"],gate["ships"],gate["speed"]
            baseline,shock=[cases[key+(flag,)] for flag in ("False","True")]
            for history in (baseline,shock):
                require([int(x["week"]) for x in history]==list(range(1,165)), "Unordered or incomplete history")
                require(max(abs(float(r["stockResidual"])) for r in history)<1e-6,"Unexplained stock residual")
            require(abs(float(gate["lostStock"])+float(gate["additionalUnmet"])-572)<1e-6,"Shock balance")
            if mode=="ordinary": ordinary[key]=shock
            divergence=next((i+1 for i,(a,b) in enumerate(zip(ordinary[key],shock)) if a!=b),None)
            tail=shock[-13:]
            volumes=[float(r["delivered"]) for r in tail]
            feasible=sum(r["feasible49"]=="True" for r in tail)
            cause="Remaining inventory supports a different equilibrium after the eight-week production loss."
            if gate["conditionalGate"]!="pass":
                if max(volumes)-min(volumes)<.001 and min(volumes)<49:
                    cause="Both offers bind at the same load. No independent service increase releases cargo. The joint gap does not raise ordinary prices."
                    if mode=="paired": cause+=" The original paired search also failed to move out of this state."
                elif float(gate["unmet"])>0:
                    cause="The binding leg alternates. Separate pressure on one leg each week prevents joint expansion and leaves use unmet."
                else:
                    cause="Prices and stock are still adjusting after the joint increase. Restocking above 49 changes the stock split through the final window."
            results.append(dict(run=folder,mode=mode,firstChangedShockRow=divergence,minimum=min(volumes),maximum=max(volumes),
                                feasible49Weeks=feasible,endingFlow=volumes[-1],cause=cause,**gate))
    require((root/"native01/ordinary.csv").read_bytes()==(root/"native02/ordinary.csv").read_bytes(),"Ordinary mode changed")
    return results

if __name__=="__main__":
    out=report(Path(sys.argv[1]))
    print(json.dumps(out,indent=2))
