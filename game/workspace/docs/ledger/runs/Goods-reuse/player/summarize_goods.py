"""Read a complete ABBA matrix, or a single pilot1 directory. JSON to stdout."""
import json, math, os, re, sys
from collections import defaultdict, namedtuple
from pathlib import Path
from statistics import median

if "GOODS_PROFILER" in os.environ:
    prof = Path(os.environ["GOODS_PROFILER"])
else:
    prof = next((base/"Unity/MethodProfiler" for base in Path(__file__).resolve().parents
                 if (base/"Unity/MethodProfiler/player_report.py").is_file()), None)
if not prof or not (prof/"player_report.py").is_file():
    raise SystemExit("Set GOODS_PROFILER to the game Unity/MethodProfiler directory")
sys.path.insert(0,str(prof))
from player_report import records, require

Row = namedtuple("Row","ms frame event day orders hits stepping")
actions = "open picker picker-return back reopen world applications".split()
cases = "paused live closed month month-closed".split()
arms = "off1 on1 on2 off2".split()

def dist(values):
    return dict(n=len(values), median=median(values), worst=max(values)) if values else None

def read(folder, case=None, arm=None):
    def check(ok,msg):
        require(ok,f"{folder.name}: {msg}")
    log=(folder/"player.log").read_text(encoding="utf-8-sig",errors="replace")
    matches=re.findall(r"^Goods (paused|live|closed) reuse=(True|False) hash=([0-9a-fA-F]{16})$",log,re.M)
    check(len(matches)==1 and "Earth initialisation ms:" in log and
          "CodeReloadManager destroyed" in log and not re.search(r"^\S*Exception:",log,re.M),"setup/completion")
    mode,reuse,digest=matches[0]
    rows=[]
    for r in records(folder/"goods.csv"):
        check(r["stepping"] in ("True","False"),"bad step")
        x=Row(float(r["ms"]),int(r["frame"]),r["event"],int(r["day"]),int(r["orders"]),int(r["hits"]),r["stepping"]=="True")
        check(math.isfinite(x.ms) and x.ms>=0 and (not rows or
              (x.ms>=rows[-1].ms and x.frame>=rows[-1].frame and x.hits>=rows[-1].hits)),"clock/counters")
        rows.append(x)
    check(rows and rows[0].event=="begin-"+mode and rows[-1].event=="done","incomplete")
    month=any(x.event=="month-end" for x in rows)
    actual=("month-closed" if mode=="closed" else "month") if month else mode
    check((not case or case==actual) and (not arm or arm.startswith("on")== (reuse=="True")),"wrong case/arm")
    frames=[x for x in rows if x.event=="frame"]
    gaps=[(b.ms,b.ms-a.ms) for a,b in zip(frames,frames[1:])]
    check(gaps and all(b.frame==a.frame+1 for a,b in zip(frames,frames[1:])),"missing frames")
    events=[x for x in rows if x.event!="frame"]
    start=21 if month else 0
    stride=0 if mode=="paused" else 7
    todo=[] if mode=="closed" else actions
    i=0
    def take(tag,day,order):
        nonlocal i
        check(i<len(events) and (events[i].event,events[i].day,events[i].orders)==(tag,day,order),
              f"expected {tag}/{day}/{order}, saw {events[i:i+1]}")
        i+=1
        return events[i-1]
    origin=take("begin-"+mode,0,0)
    check(origin.hits==0,"nonzero initial hits")
    if month: origin=take("month-end",21,0)
    results=[]
    windows=[]
    for p in range(2):
        day=start+stride*p
        for tag in todo:
            first=take(tag,day if tag=="open" else day+stride,p)
            check(first.stepping==(mode=="live" and tag=="open"),"unexpected step phase")
            good="potatoes" if tag in ("picker","back") else "grain"
            marks={}
            while i<len(events) and events[i].event in ("feedback","returned","mounted","visible-"+good):
                mark=events[i]
                key=mark.event.split("-")[0]
                check(key not in marks,"duplicate "+key)
                marks[key]=mark.ms-first.ms
                i+=1
            end=take("settled-"+good,day+stride,p)
            check("visible" in marks and (("returned" in marks)==("mounted" in marks)),"missing visibility or partial read")
            local=[gap for t,gap in gaps if first.ms<=t<=end.ms]
            results.append(dict(order=p,action=tag,day=first.day,hits=end.hits-first.hits,
                settled=end.ms-first.ms,misses=sum(v>16.67 for v in local),max_gap=max(local,default=None),
                **{k:marks.get(k) for k in ("feedback","visible","returned","mounted")}))
        finish=take("build" if p==0 else "done",day+stride,p)
        windows.append(finish.ms-origin.ms)
        if not p: origin=take("ordered",day+stride,1)
    check(i==len(events) and not finish.stepping,"unexpected tail")
    check((reuse=="True" and todo) or finish.hits==0,"unexpected cache hits")
    return dict(case=actual,reuse=reuse=="True",hash=digest,hits=finish.hits,actions=results,
        gaps=dist([v for _,v in gaps]),misses=sum(v>16.67 for _,v in gaps),
        windows_ms=windows,closed_weeks_per_s=2000/sum(windows) if not todo else None)

def main(root):
    if root.name.startswith("pilot") and (root/"goods.csv").exists():
        return {"pilot_only":read(root)}
    runs={}
    aggregates={}
    for case in cases:
        for arm in arms:
            name=case+"-"+arm
            runs[name]=read(root/name,case,arm)
        require(len({runs[case+"-"+a]["hash"] for a in arms})==1,case+" hash mismatch")
        for state in ("off","on"):
            groups=defaultdict(list)
            for n in ("1","2"):
                run=runs[case+"-"+state+n]
                groups["misses"].append(run["misses"])
                groups["max_gap"].append(run["gaps"]["worst"])
                for j,v in enumerate(run["windows_ms"]):groups[f"window{j}"].append(v)
                for action in run["actions"]:
                    for k in ("feedback","visible","returned","mounted","settled","max_gap"):
                        if action[k] is not None:groups[f"{action['order']}.{action['action']}.{k}"].append(action[k])
            aggregates[case+"-"+state]={k:dist(v) for k,v in groups.items()}
    for opened,closed in (("live","closed"),("month","month-closed")):
        require(runs[opened+"-off1"]["hash"]==runs[closed+"-off1"]["hash"],opened+" control hash mismatch")
    return dict(note="Descriptive milliseconds. Order 0 before build, 1 after. First visible can precede a refresh. Null means no marker. Frame gaps include warmup. Closed windows exclude build and warmup.",summary=aggregates,runs=runs)
print(json.dumps(main(Path(sys.argv[1])),indent=2,allow_nan=False))
