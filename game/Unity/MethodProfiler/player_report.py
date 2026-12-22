"""Build a player timeline alongside the optional weekly method report."""
import argparse
import bisect
import csv
import json
import math
import re
import shutil
import tempfile
from collections import defaultdict
from html import escape
from pathlib import Path
from statistics import mean

import report


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def records(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f, strict=True):
            require(None not in row and None not in row.values(), f"Malformed {path.name}")
            yield row


def stats(samples):
    values = sorted(samples)
    if not values:
        return {}
    return dict(count=len(values), total=sum(values), mean=mean(values),
                p50=values[math.ceil(len(values)*.50)-1], p95=values[math.ceil(len(values)*.95)-1],
                p99=values[math.ceil(len(values)*.99)-1], peak=values[-1])


def frames(folder):
    rows = []
    for row in records(folder / "frames.csv"):
        r = {k: float(v) for k, v in row.items()}
        require(all(math.isfinite(v) for v in r.values()), "Nonfinite frame data")
        if rows:
            prev = rows[-1]
            require(prev["end_ms"] and r["frame"] == prev["frame"]+1 and
                    abs(r["update_ms"] - prev["update_ms"] - r["gap_ms"]) < .01,
                    "Frame sequence broken")
        require(not r["end_ms"] or r["end_ms"] >= r["update_ms"], "Invalid frame end")
        rows.append(r)
    if rows and not rows[-1]["end_ms"]:
        rows.pop()
    require(len(rows) >= 2, "No complete frame intervals")
    return rows


def frame_summary(rows):
    # The gap ending at Update N belongs to the previous frame.
    gaps = [r["gap_ms"] for r in rows[1:]]
    slow = []
    for i in sorted(range(len(gaps)), key=gaps.__getitem__, reverse=True)[:20]:
        r = rows[i]
        slow.append(dict(frame=int(r["frame"]), start=r["update_ms"], gap=gaps[i],
                         update_to_end=r["end_ms"]-r["update_ms"], mount=r["mount_ms"],
                         directory=r["directory_ms"], painting=r["painting_ms"],
                         decode=r["decode_ms"], atlas=r["atlas_ms"], refresh=r["refresh_ms"],
                         gc_delta=r["gc0"]-rows[i-1]["gc0"] if i else None))
    counters = {}
    for name in ("cpu", "gpu", "main", "render", "wait"):
        counters[name] = stats(r[name+"_ms"] for r in rows if r[name+"_ms"] > 0)
        counters[name].pop("total", None)
    spans = {name: stats(r[name+"_ms"] for r in rows if r[name+"_ms"] > 0)
             for name in ("mount", "directory", "painting", "decode", "open", "atlas", "refresh")}
    heap = [r["managed_bytes"]/1e6 for r in rows]
    return dict(frames=len(rows), gap=stats(gaps), slow=slow,
                above_50=sum(g >= 50 for g in gaps), above_100=sum(g >= 100 for g in gaps),
                counters=counters, spans=spans, heap_mb=[heap[0], max(heap), heap[-1]],
                collections=[int(rows[-1][k]-rows[0][k]) if rows[0][k]>=0 else None
                             for k in ("gc0", "gc1", "gc2")])


def events(folder, rows):
    actions = list(records(folder / "actions.csv"))
    require(actions and actions[0]["label"] == "boot" and actions[-1]["label"] == "quit",
            "Missing player lifecycle markers")
    ends = [r["end_ms"] for r in rows]
    grouped = defaultdict(list)
    markers, qp, delayed, routes = [], [], [], []
    active = {}
    last = -1
    for a in actions:
        t, label = float(a["clock_ms"]), a["label"]
        require(math.isfinite(t) and t >= last, "Unordered actions")
        last = t
        if float(a["qp_ms"]) >= 0:
            qp.append((label, t))
            continue
        if label.startswith(("mount-end-", "early-")):
            routes.append((label,t))
        if label.startswith("input-"):
            i = bisect.bisect_left(ends, t)
            if i < len(ends):
                grouped[label].append(ends[i]-t)
            else:
                delayed.append(label)
        elif label in ("boot", "document", "map-start", "map-ready", "session-ready", "quit"):
            markers.append((label, t))
        else:
            for prefix in ("report", "mount", "early", "step"):
                if label.startswith(prefix+"-start"):
                    active[prefix] = (t, label[len(prefix+"-start-"):])
                    break
                if label.startswith((prefix+"-end", prefix+"-return", prefix+"-clear")):
                    if prefix in active:
                        begin, source = active.pop(prefix)
                        grouped[(prefix+" "+source).strip()].append(t-begin)
                    break
    require(rows[-1]["end_ms"] <= last and rows[0]["update_ms"] >= float(actions[0]["clock_ms"])
            and 0 <= float(actions[-1]["frame"])-rows[-1]["frame"] <= 2,
            "Frame coverage does not match player lifecycle")
    return dict(markers=markers, events={k:stats(v) for k,v in grouped.items()},
                unfinished=list(active), inputs_without_end=len(delayed)), qp, routes


def group_days(raw):
    lines, day, opened, marked = [], 0, False, False
    for line in raw.splitlines():
        fields = line.split()
        if not fields:
            continue
        tag = fields[0]
        if tag == "opening":
            require(not opened, "Nested day")
            opened = True
            if day % 7:
                line = "resume"+line[7:]
        require(opened, "Missing day opening")
        if tag.startswith("day"):
            require(not marked and tag == f"day{day}", "Wrong day marker")
            marked = True
        if tag == "heap":
            require(marked and len(fields) == 2 and int(fields[1]) >= 0, "Invalid daily heap")
            opened = marked = False
            day += 1
            if day % 7:
                continue
        lines.append(line)
    require(day == 84 and not opened, "Expected 84 completed days")
    return "\n".join(lines)+"\n"


DESTINATIONS = {"buildings-directory":"buildings","construction-queue":"construction","market-panel":"markets", "trade-summary":"trade"}


def match_tabs(clicks, routes, ends, stop):
    # QP mounted records only ordinary refreshes. The generic mount hook also
    # observes early results delivered while the simulation step is in flight.
    for i, click in enumerate(clicks):
        limit = clicks[i+1]["start"] if i+1<len(clicks) else stop
        for label, t in routes:
            if not click["start"] <= t < limit or not label.startswith("mount-end-"):
                continue
            source = label.removeprefix("mount-end-")
            if DESTINATIONS.get(source,source) != click["destination"]:
                continue
            j = bisect.bisect_left(ends,t)
            require(j<len(ends), "Mount missing frame end")
            click.update(mounted=t-click["start"], frame_end=ends[j]-click["start"])
            break
        require("mounted" in click, "Destination did not mount before the next click")


def early_reads(routes, clicks, boundaries):
    active = {}
    for label, t in routes:
        if not label.startswith("early-"):
            continue
        _, event, source = label.split("-",2)
        if event=="start":
            active[source] = t
        elif event in ("return","clear") and source in active:
            # A successful early return is also followed by cleanup.
            begin = active.pop(source)
            dest = DESTINATIONS.get(source,source)
            request = next((c for c in reversed(clicks) if c["start"] <= begin), None)
            require(request and request["destination"]==dest, "Unexpected early read")
            week = bisect.bisect_right(boundaries,begin)-1
            require(0<=week<12, "Early read outside playback")
            yield week, dict(destination=dest,day=request["day"],start=begin,
                             elapsed=t-begin,early=True,completed=event=="return")
    require(not active,"Unfinished early read")


def export_frame(rows, done):
    for row in rows:
        if row["update_ms"] <= done <= row["end_ms"]:
            return dict(frame=int(row["frame"]), update=row["update_ms"], done=done,
                        end=row["end_ms"], update_to_end=row["end_ms"]-row["update_ms"],
                        after_done=row["end_ms"]-done)
    return None


def playback(log, mode, qp, rows, routes=()):
    marks = [(k,int(n),route) for k,n,route in
             re.findall(r"^QP [\d.]+ (\S+) (\d+) (\S+)", log, re.M)]
    count = 0 if mode == "empty" else 12
    require(f"QP setup {mode} earth1836 usa 1 1 3840x2160" in log and marks and
            marks[0][:2] == ("running",0) and marks[-1][:2] == (f"done-{count}",84) and
            "paused" not in [m[0] for m in marks], "Wrong setup or incomplete playback")
    hashes = re.findall(r"^QP hash (\w+)",log,re.M)
    require(len(hashes)==1 and [m[0] for m in marks]==[k for k,t in qp], "Log/action mismatch")
    events = [(k,day,route,t) for (k,day,route),(_,t) in zip(marks,qp)]
    boundaries = [(day,t) for k,day,route,t in events if k=="start" and day%7==0]
    boundaries.append((84,events[-1][-1]))
    require([n for n,t in boundaries]==list(range(0,85,7)), "Missing week boundaries")
    weeks = []
    for (day,a),(_,b) in zip(boundaries,boundaries[1:]):
        weeks.append(dict(week=day//7+1, elapsed=b-a, step=0., read=0.,
                          heap_mb=max((r["managed_bytes"]/1e6 for r in rows if a<=r["update_ms"]<b),default=None)))
    orders, reads, clicks, steps = [], [], [], []
    dest = marks[0][2]
    ends = [r["end_ms"] for r in rows]
    for k,day,route,t in events:
        if k.startswith("issue-"):
            orders.append(dict(type=k[6:], requested=t))
        elif k.startswith("begin-"):
            if mode=="orders" and all("began" in o for o in orders):
                orders.append(dict(type=k[6:], requested=None))
            o = next((o for o in orders if "began" not in o), None)
            require(o is not None, "Missing order request")
            require(o["type"]==k[6:], "Order begin mismatch")
            o["began"] = t
        elif k.startswith("issued-"):
            o = next((o for o in orders if "issued" not in o), None)
            require(o is not None and "began" in o, "Missing order handler")
            require(k.startswith("issued-"+o["type"]+"-"), "Order issue mismatch")
            o.update(issued=t, state=k.split("-",2)[2], handler=t-o["began"], elapsed=t-o["requested"] if o["requested"] is not None else None)
        elif k.startswith("click-"):
            dest = k[6:]
            clicks.append(dict(destination=dest, day=day, start=t))
        elif k=="read":
            reads.append(dict(destination=dest, day=day, start=t))
        elif k=="returned":
            require(reads, "Unexpected report return")
            r = reads[-1]
            require("elapsed" not in r, "Unexpected return")
            r["elapsed"] = t-r["start"]
            if r["day"]:
                weeks[(r["day"]-1)//7]["read"] += r["elapsed"]
        elif k=="start":
            steps.append(dict(day=day,start=t))
        elif k=="accepted":
            require(steps, "Unexpected step acceptance")
            step = steps[-1]
            require("elapsed" not in step, "Unexpected step")
            step["elapsed"] = t-step["start"]
            weeks[step["day"]//7]["step"] += step["elapsed"]
    match_tabs(clicks, routes, ends, events[-1][-1])
    for week, r in early_reads(routes, clicks, [t for day,t in boundaries]):
        weeks[week]["read"] += r["elapsed"]
        reads.append(r)
    reads.sort(key=lambda r:r["start"])
    sequence = ["construction","timbercamp","ironmine","toolworks","farm","construction"]*2
    require(len(orders)==count and all("issued" in o for o in orders) and
            [o["type"] for o in orders]==sequence[:count], "Incomplete or unexpected orders")
    require([c["destination"] for c in clicks] ==
            (["buildings","trade","markets","construction"] if mode=="tour" else [])
            and all("mounted" in c for c in clicks), "Incomplete tab tour")
    require(all("elapsed" in r for r in reads+steps), "Unmatched playback interval")
    require([r["day"] for r in clicks]==([35,49,63,77] if mode=="tour" else []),
            "Unexpected tab switch dates")
    return dict(export_frame=export_frame(rows,events[-1][-1]),world_hash=hashes[0], elapsed=events[-1][-1]-events[0][-1],
                entry=boundaries[0][1]-events[0][-1], orders=orders, reads=reads,
                clicks=clicks, weeks=weeks, steps=steps)

def weekly(folder, meta, play):
    path = folder/"days.txt"
    stages = folder/"stages.txt"
    daily = (path if path.exists() else stages).read_text(encoding="utf-8-sig")
    grouped = group_days(daily)
    if not path.exists():
        shutil.copyfile(stages, path)
    stages.write_text(grouped, encoding="utf8")
    run = dict(meta, schema=1, mode="standard", weeks=12, complete=True,
               scenario="USA Earth 1836 player "+meta["scenario"], seed=1,
               world_hash=play["world_hash"], metrics=read_json(folder/"metrics.json"))
    (folder/"run.json").write_text(json.dumps(run,indent=2),encoding="utf8")
    data = report.summarize(folder)
    require(not data["warnings"] and data["stages_complete"], f"Incomplete profile {data['warnings']}")
    report.export(folder)
    for w in data["weeks"]:
        play["weeks"][w["week"]-1]["probe"] = w["wall_ns"]/1e6
    methods = []
    for r in records(folder/"hotspots.csv"):
        if r["kind"]=="all":
            methods.append(dict(method=r["method"], calls=int(r["calls"]),
                                self_ms=int(r["self_ns"])/1e6, peak=int(r["max_ns"])/1e6))
    play["methods"] = sorted(methods,key=lambda r:r["self_ms"],reverse=True)[:15]


def manual_methods(folder):
    """Aggregate only intervals closed by EndWeek, including all threads."""
    if not any((folder/f"{name}.csv").exists() for name in ("weeks","methods")):
        return None
    periods = list(report.rows(folder, "weeks"))
    closed = [w["week"] for w in periods]
    require(closed==list(range(1,len(periods)+1)) and
            all(w["deep"]==0 and w["wall_ns"]>=0 for w in periods),
            "Invalid manual Standard intervals")
    manifest = [m for m in read_json(folder/"manifest.json") if m["included"]]
    keys = {int(m["id"]):m["key"] for m in manifest}
    require(len(keys)==len(manifest),"Duplicate method id")
    seen, totals, skipped = set(), {}, 0
    for row in report.rows(folder,"methods"):
        block, i = row["week"], row["id"]
        require(i in keys and 1<=block<=len(periods)+1 and row["calls"]>=0 and
                0<=row["self_ns"]<=row["total_ns"] and row["max_ns"]>=0,
                "Invalid manual method record")
        if block>len(periods):
            skipped += 1
            continue
        seen.add(block)
        m = totals.setdefault(i,dict(method=keys[i],calls=0,self_ms=0.,peak=0.))
        m["calls"] += row["calls"]
        m["self_ms"] += row["self_ns"]/1e6
        m["peak"] = max(m["peak"],row["max_ns"]/1e6)
    require(seen==set(closed),"Missing method rows for closed interval")
    return dict(closed_blocks=len(periods),wall_ms=sum(w["wall_ns"] for w in periods)/1e6,
                ignored_open_rows=skipped,
                methods=sorted(totals.values(),key=lambda m:m["self_ms"],reverse=True)[:15])


def render(d):
    def fmt(v):
        if v is None:
            return "—"
        if isinstance(v,float):
            return f"{v:,.2f}"
        return escape(str(v))

    def table(title, columns, data):
        values = list(data)
        if not values:
            return
        out.append(f"<h2>{title}</h2><div class=scroll><table><thead><tr>")
        out.extend(f"<th>{escape(c)}</th>" for c in columns.split("|"))
        out.append("</tr></thead><tbody>")
        for row in values:
            out.append("<tr>"+"".join(f"<td>{fmt(v)}</td>" for v in row)+"</tr>")
        out.append("</tbody></table></div>")

    def stat_table(title, groups, totals=True):
        keys = ("count","mean","p50","p95","p99","peak","total")
        if not totals:
            keys = keys[:-1]
        table(title, "Source|Count|Mean|Median|P95|P99|Peak"+("|Sum" if totals else ""),
              ([name]+[g.get(k) for k in keys] for name,g in groups.items()))

    meta = d["metadata"]
    out = [Path(__file__).with_name("player_template.html").read_text(encoding="utf8"),
           f'<header>LEDGER OF NATIONS &nbsp; / &nbsp; {fmt(meta["scenario"]).upper()}</header>',
           '<h1>Player performance</h1>',
           f'<p>Build {fmt(meta["revision"])} · {fmt(meta["configuration"])} · {fmt(meta["backend"])}. '
           'All durations are milliseconds. This instrumented session includes measurement overhead.</p>']
    cards = [("Complete frames",d["frames"]),("P95 update gap",d["gap"]["p95"]),
             ("Gaps ≥100 ms",d["above_100"]),("Peak managed MB",d["heap_mb"][1])]
    out.append('<section>'+"".join(f"<div>{k}<b>{fmt(v)}</b></div>" for k,v in cards)+"</section>")
    if "play" in d:
        p = d["play"]
        out.append(f'<p>Run to finish {fmt(p["elapsed"])} ms · Initial order window {fmt(p["entry"])} ms · '
                   f'Final hash {fmt(p["world_hash"])} · <a href="report.html">Open full method profile</a></p>')
        peaks = max(w["elapsed"] for w in p["weeks"])
        out.append('<h2>Elapsed time by week</h2><div class=chart>')
        for w in p["weeks"]:
            out.append(f'<div><b>{w["week"]}</b><i style="width:{80*w["elapsed"]/peaks:.2f}%"></i>{fmt(w["elapsed"])}</div>')
        out.append('</div><p>Weekly elapsed begins at the first step, after initial orders. The first probe window also covers initial report setup and order entry. Later windows rotate before the next week starts. Steps, reads and probe time can overlap.</p>')
        table("Playback", "Week|Elapsed|Step to acceptance|Read wait|Probe wall|Peak managed MB",
              ([w[k] for k in ("week","elapsed","step","read","probe","heap_mb")] for w in p["weeks"]))
        table("Tab changes", "Destination|Day|Request to mount|Request to frame end",
              ([r[k] for k in ("destination","day","mounted","frame_end")] for r in p["clicks"]))
        out.append("<p>Tab timing ends at the first matching mount, including an early result received during an active step. Early read waits overlap simulation work and enter the week in which the request started.</p>")
        final = p["export_frame"]
        if final:
            table("Capture finalization", "Frame|Update clock|Done clock|End clock|Update to end|After done",
                  [final.values()])
            out.append("<p>Gameplay ends at the done marker. The driver then serializes and hashes the world before quitting. The remaining frame time includes that work. It is excluded from weekly elapsed and request timing. Whole-session memory totals include finalization.</p>")
        reads = defaultdict(list)
        for r in p["reads"]:
            reads[r["destination"]].append(r["elapsed"])
        stat_table("Read waits by requested destination, including superseded reads",
                   {k:stats(v) for k,v in reads.items()})
        table("Orders", "Type|State|Wait to begin|Handler|Request to issue",
              ((r["type"],r["state"],r["began"]-r["requested"] if r["requested"] is not None else None,r["handler"],r["elapsed"]) for r in p["orders"]))
    else:
        out.append("<p>Manual session. The timeline covers recorded frames and actions. No weekly completeness claim applies.</p>")
    table("Lifecycle", "Marker|Clock from recorder start", d["markers"])
    stat_table("Update cadence", {"Gap":d["gap"]})
    table("Longest intervals between updates", "Frame|Start|Gap|Update to end|Mount|Directory|Painting|Decode|Atlas|Refresh|GC Δ",
          (r.values() for r in d["slow"]))
    out.append("<p>Each gap extends to the next Update. Timed sections on the main thread can nest. GC Δ counts collections since the prior frame end. Correlation alone cannot identify the cause of a stall.</p>")
    stat_table("Main thread work per active frame", d["spans"])
    out.append("<p>Unity frame timing values can arrive late or repeat. Only positive samples appear. A dash means no positive observation. A zero wait can indicate an idle counter. Use distributions to assess these counters.</p>")
    stat_table("Unity frame timing samples",d["counters"],totals=False)
    table("Managed memory", "Start MB|Peak MB|End MB|GC 0|GC 1|GC 2",[d["heap_mb"]+d["collections"]])
    out.append("<p>Managed heap samples use decimal MB. Heap changes include collections and cannot establish allocated bytes or a leak. Unity can share collection counts between generations.</p>")
    stat_table("UI and simulation intervals",d["events"])
    out.append(f'<p>Input rows measure UI dispatch to the next recorded frame end. Scripted requests start in the driver. Neither measures physical input, first visible change or monitor presentation. Inputs without a later frame end {d["inputs_without_end"]}. Open intervals at exit {fmt(", ".join(d["unfinished"]) or "none")}.</p>')
    if "load" in d:
        stat_table("System and process samples during playback", d["load"], totals=False)
        out.append("<p>System CPU and disk busy values are percentages. Free memory uses MB. Process working set and private memory use bytes. These samples cover the whole player process, including startup.</p>")
    manual = d.get("manual_profile")
    if manual is not None:
        out.append(f'<h2>Manual Standard intervals</h2><p>{manual["closed_blocks"]} closed intervals covered {fmt(manual["wall_ms"])} ms of probe wall time. Only closed intervals count. The final open interval is excluded, including {manual["ignored_open_rows"]} unclosed method rows. These intervals can include setup, pauses and partial weeks. They cannot establish weekly equivalence.</p>')
    if "play" in d or manual:
        table("Simulation methods by self time","Method|Calls|Self across threads|Peak call",
              (r.values() for r in d.get("play",manual)["methods"]))
        out.append("<p>Self time excludes instrumented child calls. Parallel workers overlap, so cumulative method time can exceed elapsed time. Use stage and frame intervals for wall time.</p>")
    return "".join(out)+"</main></html>"


def build(folder, project=None):
    require(not (folder/"rejected").exists(), "Rejected capture")
    meta = read_json(folder/"player.json")
    require(meta["schema"]==1 and meta["scenario"] in ("tour","panel","empty","orders","manual"),
            "Unsupported player metadata")
    log = (folder/"player.log").read_text(encoding="utf-8-sig")
    require("Exception:" not in log, "Exception in player log")
    rows = frames(folder)
    lifecycle, qp, routes = events(folder, rows)
    result = dict(metadata=meta, **frame_summary(rows), **lifecycle)
    if (folder/"load.jsonl").is_file():
        with (folder/"load.jsonl").open(encoding="utf-8-sig") as f:
            loads = [json.loads(line) for line in f if line.strip()]
        live = [r for r in loads if r["phase"]=="unity"]
        result["load"] = {k:stats(r[k] for r in live if k in r) for k in
                          ("cpu","diskBusy","freeMB","playerPeakWorkingSetBytes","playerPrivateBytes")}
    # Run the existing weekly exporter against a copy. Invalid input must
    # never convert raw daily stages in place or overwrite prior reports.
    with tempfile.TemporaryDirectory() as tmp:
        scratch = Path(tmp)
        outputs = ["summary.json","player.html"]
        if meta["scenario"]=="manual":
            result["manual_profile"] = manual_methods(folder)
        else:
            play = playback(log, meta["scenario"], qp, rows, routes)
            for name in ("metrics.json","manifest.json","stages.txt","weeks.csv","methods.csv",
                         "histogram.csv","metrics.csv","paths.csv","slow.csv"):
                source = folder/name
                if name.endswith(".json") and not source.exists() and project:
                    require(read_json(project/"player.json")["source_sha256"]==meta["source_sha256"],
                            "Staged project differs from capture")
                    source = project/name
                    outputs.append(name)
                shutil.copyfile(source,scratch/name)
            if (folder/"days.txt").exists():
                shutil.copyfile(folder/"days.txt",scratch/"days.txt")
            else:
                outputs.append("days.txt")
            weekly(scratch, meta, play)
            result["play"] = play
            outputs.extend(["stages.txt","run.json","report.html","report.json","bias.csv","hotspots.csv"])
        html = render(result)
        (scratch/"summary.json").write_text(json.dumps(result,allow_nan=False,indent=2),encoding="utf8")
        (scratch/"player.html").write_text(html,encoding="utf8")
        for name in outputs:
            shutil.copyfile(scratch/name,folder/name)
    return result


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture",type=Path)
    parser.add_argument("project",type=Path,nargs="?")
    args = parser.parse_args()
    result = build(args.capture,args.project)
    print(args.capture/"player.html",result["frames"],"frames",result["gap"])
