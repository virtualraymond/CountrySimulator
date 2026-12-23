"""Offline reader. Run python report.py RUN [--compare REFERENCE]."""
import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from math import isfinite
from pathlib import Path
from statistics import median


def rows(folder, table):
    with (folder / (table + ".csv")).open(encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream, strict=True):
            if None in row or None in row.values():
                raise ValueError(f"Malformed {table} row at {row}")
            yield {k: v if k in ("path", "metric") else int(v) for k, v in row.items()}


def ratio(value, divisor):
    return value / divisor if divisor else None


def percentile(hist, p):
    target = (sum(hist.values()) * p + 99) // 100
    for upper, count in sorted(hist.items()):
        target -= count
        if target <= 0:
            return upper


def week_kind(week):
    if not week:
        return "all"
    if week % 52 == 0:
        return "year-end"
    return "month-end" if week % 13 in (4, 8, 0) else "ordinary"


# The weekly root itself, not the local functions or lambdas nested inside it.
WEEKLY_ROOT = re.compile(r"WeeklySchedule\.Run(\([^()]*\))?$")


def week_groups(weeks):
    """Year-end weeks also run the month-end work."""
    return dict(ordinary=[w for w in weeks if week_kind(w) == "ordinary"],
                month_end=[w for w in weeks if week_kind(w) != "ordinary"])


def unattributed_share(methods, totals, groups):
    roots = [i for i, m in methods.items() if WEEKLY_ROOT.search(m["key"])]
    if not roots:
        return dict(method=None, note="Unattributed share unavailable. No WeeklySchedule.Run method in the manifest.")
    result = dict(method=", ".join(methods[i]["key"] for i in roots))
    for name, periods in (("all", [0]), *groups.items()):
        sums = {k: sum(totals.get((w, i), {}).get(k, 0) for w in periods for i in roots)
                for k in ("self_ns", "total_ns")}
        result[name] = dict(sums, share=ratio(sums["self_ns"], sums["total_ns"]))
    return result


def stage_split(stages, groups):
    spent = defaultdict(Counter)
    for s in stages:
        # Player captures mark each day separately. Sum them as one stage.
        spent["day" if re.fullmatch(r"day\d+", s["stage"]) else s["stage"]][s["week"]] += s["elapsed_ms"]
    return [dict(stage=name, **{f"{kind}_ms": median(by_week[w] for w in weeks) if weeks else None
                                for kind, weeks in groups.items()})
            for name, by_week in spent.items()]


def method_split(totals, groups, limit=10):
    ids = sorted((i for w, i in totals if not w), key=lambda i: (-totals[0, i]["self_ns"], i))[:limit]
    return [dict(id=i, **{f"{kind}_self_ns": median(totals.get((w, i), {}).get("self_ns", 0) for w in weeks)
                          if weeks else None for kind, weeks in groups.items()}) for i in ids]


def counter_split(counts, groups):
    by_week = defaultdict(Counter)
    for (w, i, metric), count in counts.items():
        by_week[metric][w] += count
    result = []
    for metric, seen in sorted(by_week.items()):
        row = dict(metric=metric, total=sum(seen.values()))
        for kind, weeks in groups.items():
            values = [seen[w] for w in weeks if w in seen]
            row[kind] = median(values) if values else None
        result.append(row)
    return result


# Old stage names, so earlier captures compare with new ones.
RENAMED_STAGES = {"routes": "pool"}


def stage_intervals(folder, expected, recorded):
    """Only expose intervals when every recorded week maps to exactly one block."""
    path = folder / "stages.txt"
    if not path.is_file():
        return [], None
    if not expected or recorded != expected:
        return [], False
    result, pending = [], []
    week = 1
    with path.open(encoding="utf-8-sig") as stream:
        for line in stream:
            fields = line.split()
            if not fields:
                continue
            if fields[0] == "pair":
                if not pending:
                    return [], False
                continue
            try:
                if fields[0] == "heap":
                    if len(fields) != 2 or int(fields[1]) < 0 or not pending or week not in recorded:
                        return [], False
                    result.extend(pending)
                    pending = []
                    week += 1
                    continue
                label, ms, delta, count = fields
                elapsed, net, gc0 = float(ms.replace(",", ".")), float(delta.replace(",", ".")), int(count)
                if (not isfinite(elapsed) or elapsed < 0 or not isfinite(net)
                        or (label == "opening") != (not pending)):
                    return [], False
                pending.append(dict(stage=RENAMED_STAGES.get(label, label), week=week, kind=week_kind(week), elapsed_ms=elapsed,
                                    net_heap_mb=net, gc0=gc0 if gc0 >= 0 else None))
            except ValueError:
                return [], False
    if pending or week != len(expected) + 1:
        return [], False
    return result, True


def probe_bias(paths, shortest, weeks):
    """Each path contributes once to its last edge, including recursive calls."""
    dropped = {w["week"]: w["dropped_paths"] for w in weeks}
    dropped[0] = sum(dropped.values())
    result = []
    for week, group in paths.items():
        children = defaultdict(dict)
        for path, row in group.items():
            if ">" not in path:
                continue
            parent = int(path.rsplit(">", 2)[-2])
            edges = children[parent]
            child = row["id"]
            if child not in edges:
                edges[child] = [0, 0]
            edge = edges[child]
            edge[0] += row["calls"]
            edge[1] += row["total_ns"]
        for parent, edges in children.items():
            child = min(edges, key=lambda i: (-edges[i][0], i))
            calls, ns = edges[child]
            upper, count = shortest.get((week, child), (None, None))
            result.append(dict(week=week, id=parent, direct_child_calls=sum(x[0] for x in edges.values()),
                               busiest_child_id=child, edge_calls=calls, edge_mean_ns=ratio(ns, calls),
                               child_first_upper_ns=upper, child_first_count=count,
                               period_dropped_paths=dropped[week]))
    return sorted(result, key=lambda r: (r["week"], -r["direct_child_calls"], r["id"]))


def summarize(folder, *, coverage_only=False):
    def read(name):
        return json.loads((folder / name).read_text(encoding="utf-8-sig"))

    run = read("run.json")
    if run["schema"] != 1:
        raise ValueError("Unsupported capture schema")
    if run["mode"] not in ("standard", "deep"):
        raise ValueError("Use --baseline for clean runs")
    manifest = read("manifest.json")
    methods = {int(m["id"]): m for m in manifest if m["included"]}
    if len(methods) != sum(bool(m["included"]) for m in manifest):
        raise ValueError("Duplicate included method id")
    weeks = list(rows(folder, "weeks"))
    for week in weeks:
        week["kind"] = week_kind(week["week"])
        for k in ("allocated_bytes", "gc0", "gc1", "gc2"):
            if week[k] < 0:
                week[k] = None
    walls = {r["week"]: r["wall_ns"] for r in weeks}
    walls[0] = sum(walls.values())
    recorded = {w["week"] for w in weeks}
    expected = set(range(1, run["weeks"] + 1))
    if len(recorded) != len(weeks) or recorded - expected:
        raise ValueError("Duplicate or out-of-range weeks")
    warnings = []
    if any(w["deep"] != int(run["mode"] == "deep") for w in weeks):
        warnings.append("Week mode differs from run settings.")
    if not run["complete"] or not recorded or recorded != expected:
        warnings.append("Incomplete capture. Results cover recorded weeks only.")

    def capture(table):
        for r in rows(folder, table):
            if r["week"] in recorded:
                yield r
            elif "Unfinished week rows ignored." not in warnings:
                warnings.append("Unfinished week rows ignored.")

    totals = defaultdict(Counter)
    hist = defaultdict(Counter)
    workers = defaultdict(Counter)
    observed = defaultdict(set)

    for r in capture("methods"):
        w, i, t = r["week"], r["id"], r["thread"]
        if i not in methods:
            raise ValueError(f"Unknown method {i}")
        observed[i].add(w)
        for period in (0, w):
            a = totals[period, i]
            for k in ("calls", "total_ns", "self_ns", "suspensions"):
                a[k] += r[k]
            a["max_ns"] = max(a["max_ns"], r["max_ns"])
            b = r["allocated_bytes"]
            a["allocated_bytes"] = -1 if min(b, a["allocated_bytes"]) < 0 else b + a["allocated_bytes"]
            workers[period, i][t] += r["self_ns"]
    if recorded - {w for w, i in totals}:
        warnings.append("Missing method data for one or more recorded weeks.")

    for r in capture("histogram"):
        for period in (0, r["week"]):
            hist[period, r["id"]][r["upper_ns"]] += r["count"]
    if run["mode"] == "deep" and any(sum(hist[k].values()) != a["calls"] for k, a in totals.items()):
        warnings.append("Incomplete deep histogram coverage.")
    if coverage_only:
        return {"warnings": warnings}
    hot, threads, trends = [], [], []
    shortest = {}
    for (w, i), a in totals.items():
        h = hist.get((w, i), {})
        first_bucket = min((ns for ns, n in h.items() if n > 0), default=None)
        if first_bucket is not None:
            shortest[w, i] = first_bucket, h[first_bucket]
        if not w:
            by_kind = defaultdict(list)
            for week in observed[i]:
                by_kind[week_kind(week)].append(week)
            for kind, seen in sorted(by_kind.items()):
                first, last = min(seen), max(seen)
                begin, end = totals[first, i], totals[last, i]
                trends.append(dict(id=i, kind=kind, first_week=first, last_week=last, weeks_seen=len(seen),
                                   first_self_ns=begin["self_ns"], last_self_ns=end["self_ns"],
                                   change_ns=end["self_ns"] - begin["self_ns"] if first != last else None,
                                   first_calls=begin["calls"], last_calls=end["calls"]))
        loads = workers[w, i]
        if a["allocated_bytes"] < 0:
            a["allocated_bytes"] = None
        hot.append(dict(week=w, kind=week_kind(w), id=i, **a, weeks_seen=1 if w else len(observed[i]),
                        mean_ns=ratio(a["total_ns"], a["calls"]), sampled=sum(h.values()),
                        p50_upper_ns=percentile(h, 50), p95_upper_ns=percentile(h, 95),
                        p99_upper_ns=percentile(h, 99), threads=len(loads),
                        peak_to_mean=ratio(max(loads.values()) * len(loads), sum(loads.values()))))
        threads.extend(dict(week=w, id=i, thread=t, self_ns=n, self_wall_pct=ratio(100 * n, walls[w]))
                       for t, n in loads.items())
    work = []
    counts = Counter()
    for r in capture("metrics"):
        counts[r["week"], r["id"], r["metric"]] += r["count"]
    paired = defaultdict(Counter)
    for (w, i, metric), count in counts.items():
        method = totals.get((w, i))
        if not method:
            continue
        for period in (0, w):
            pair = paired[period, i, metric]
            pair["count"] += count
            pair["calls"] += method["calls"]
            pair["self_ns"] += method["self_ns"]
            pair["weeks_seen"] += 1
    for (w, i, metric), pair in paired.items():
        work.append(dict(week=w, id=i, metric=metric, count=pair["count"], weeks_seen=pair["weeks_seen"],
                         units_per_call=ratio(pair["count"], pair["calls"]),
                         self_ns_per_unit=ratio(pair["self_ns"], pair["count"])))
    groups = week_groups(sorted(recorded))
    unattributed = unattributed_share(methods, totals, groups)
    top_methods = method_split(totals, groups)
    counters = counter_split(counts, groups)
    # Reuse the same path string and leaf id across weeks. Keep one row per
    # route and period instead of a second dictionary of unmerged counters.
    del totals, workers, observed, hist, paired, counts
    paths = defaultdict(dict)
    for r in capture("paths"):
        p = r["path"]
        if p not in paths[0]:
            paths[0][p] = dict(week=0, path=p, id=int(p.rsplit(">", 1)[-1]), calls=0, total_ns=0)
        root = paths[0][p]
        week_paths = paths[r["week"]]
        if p not in week_paths:
            week_paths[root["path"]] = dict(root, week=r["week"], calls=0, total_ns=0)
        for row in (root, week_paths[p]):
            row["calls"] += r["calls"]
            row["total_ns"] += r["total_ns"]
    tree = [row for w in sorted(paths) for row in paths[w].values()]
    bias = probe_bias(paths, shortest, weeks)
    del paths, shortest
    stages, stages_complete = stage_intervals(folder, expected, recorded)
    slow = list(capture("slow"))
    budget = sorted((dict(key=m["key"], **m["budget"]) for m in manifest if m.get("reason") == "budget"),
                    key=lambda m: (-m["calls_per_week"], m["key"]))
    extra = {"budget_exclusions": budget} if budget else {}
    return dict(**extra, run=run, manifest=manifest, weeks=weeks, warnings=warnings,
                missing_weeks=sorted(expected - recorded), overhead_pct=None,
                hotspots=sorted(hot, key=lambda a: (a["week"], -a["self_ns"])),
                stages=stages, stages_complete=stages_complete, bias=bias,
                unattributed=unattributed, stage_split=stage_split(stages, groups),
                method_split=top_methods, counters=counters,
                workers=threads, growth=trends, work=work, paths=tree, slow=slow)


def compare(current, reference):
    for field in ("backend", "configuration", "scenario", "seed", "weeks", "mode"):
        if current["run"][field] != reference["run"][field]:
            raise ValueError(f"Cannot compare different {field}")
    if current["warnings"] or reference["warnings"]:
        raise ValueError("Comparison requires complete captures")
    hashes = [s["run"].get("world_hash") for s in (current, reference)]
    if not all(hashes) or hashes[0] != hashes[1]:
        raise ValueError("World hashes missing or different")

    def indexed(s):
        names = {m["id"]: m["key"] for m in s["manifest"] if m["included"]}
        if len(set(names.values())) != len(names):
            raise ValueError("Ambiguous comparison keys")
        return {(r["week"], names[r["id"]]): r for r in s["hotspots"]}

    now, before = indexed(current), indexed(reference)
    changes = []
    for w, key in sorted(now.keys() | before.keys()):
        a, b = now.get((w, key), {}), before.get((w, key), {})
        delta = dict(week=w, kind=week_kind(w), key=key)
        for k in ("self_ns", "total_ns", "calls", "allocated_bytes", "weeks_seen"):
            delta[k] = a.get(k)
            delta["ref_" + k] = b.get(k)
            delta["delta_" + k] = a[k] - b[k] if None not in (a.get(k), b.get(k)) else None
        changes.append(delta)
    current.update(comparison=changes, reference=reference["run"])


PAGE = r"""<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Weekly simulation profile</title>
<style>
*{box-sizing:border-box}body{margin:3vw;background:#101820;color:#e7edf2;font:15px system-ui}
h1{font:600 clamp(24px,3vw,42px) Georgia;margin:.3em 0}small,label{color:#8bdac4;letter-spacing:.06em}
p,pre{color:#b0c3d0;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
#scope,#probeRisk,#alert,#loss,#detailLoss{color:#ffbd72}nav,section{display:flex;flex-wrap:wrap;gap:6px;margin:15px 0;align-items:center}
button,input,select{background:#1e2e3d;color:inherit;border:1px solid #394d60;padding:8px;border-radius:5px;font:inherit}
select{max-width:27vw}button{cursor:pointer}button:hover,button.active{background:#87ddc7;color:#10252b}
#trend{display:flex;gap:2px;height:82px;align-items:end;overflow-x:auto}
#trend button{flex:1;min-width:4px;padding:0;background:#5396ba;border:0;border-radius:2px}
#trend button.active,#trend button:hover{background:#87ddc7}
#grid{overflow:auto;max-height:62vh}table{border-spacing:0;width:100%;font:13px ui-monospace,monospace}
td,th{text-align:right;padding:10px;border-bottom:1px solid #263748;white-space:nowrap}
th{position:sticky;top:0;background:#1e2e3d;cursor:pointer;color:#8bdac4}
td:first-child,th:first-child{text-align:left}
#grid{isolation:isolate;scrollbar-gutter:stable}
#grid th{z-index:2}
#grid tr>*:first-child{position:sticky;left:0;box-shadow:1px 0 #394d60}
#grid th:first-child{z-index:3}
#grid td:first-child{background:#101820;z-index:1}
#grid tr:hover td:first-child{background:#1a2936}
#grid.methods tr>*:first-child{min-width:clamp(260px,32vw,520px);max-width:clamp(260px,32vw,520px)}
#grid.methods td:first-child{white-space:pre-wrap;overflow-wrap:anywhere}
#grid .path{min-width:320px;max-width:580px;white-space:normal;overflow-wrap:anywhere;text-align:left}
section label{display:flex;align-items:center;gap:6px}
section input,section select,section button{height:39px;min-width:0}
@media(max-width:540px){#grid.methods tr>*:first-child{min-width:45vw;max-width:45vw}}
dialog{border:1px solid #446072;border-radius:12px;width:min(1100px,92vw);background:#101820;color:inherit}
dialog::backdrop{background:#060f18cf}
dialog h2{font-size:18px;overflow-wrap:anywhere;margin:0}
#routes{max-height:36vh;overflow:auto}
#routes td:last-child{text-align:left;white-space:normal;overflow-wrap:anywhere;min-width:220px}
#routes th{cursor:default}
#spark{display:flex;height:88px;gap:2px;align-items:end;overflow-x:auto}
#spark button{flex:1;min-width:4px;padding:0;border:0;border-radius:2px;background:#87ddc7}
#spark button:disabled{background:#536272;cursor:default}
#spark button.active,#spark button:hover{background:#ffbd72}
.lead{overflow:auto;max-height:40vh}.lead th{cursor:default}
tr.inspect{cursor:pointer}
tr.inspect td:first-child{color:#87ddc7;text-decoration:underline;text-underline-offset:3px}
tr:hover{background:#1a2936}summary{cursor:pointer}
</style>
<small>LEDGER OF NATIONS &nbsp; / &nbsp; SIMULATION</small><h1>Weekly profile</h1>
<p id="meta"></p><p id="alert"></p><p id="scope"></p>
<details><summary>Capture settings and counter definitions</summary><pre id="settings"></pre></details>
<h2>Stage timers</h2><p>Median per week. Stage times come from the profiled player.</p><div id="stagesplit" class="lead"></div>
<h2>Workload counts</h2><p>Counts per week. A dash means the counter was not recorded in that kind of week.</p><div id="counters" class="lead"></div>
<h2>Unattributed time in the weekly root</h2><p id="unattributed"></p><div id="rootsplit" class="lead"></div>
<h2>Methods</h2><p>Method times include probe cost.</p><div id="methodsplit" class="lead"></div>
<p id="caption"></p><div id="trend"></div>
<nav id="tabs"></nav>
<section><label>Week <select id="week"><option value="0">All</option></select></label>
<label>Week kind <select id="kind"><option value="">All</option><option>ordinary</option>
<option>month-end</option><option>year-end</option></select></label>
<label>Stage or source <select id="stage"><option value="">All</option></select></label>
<input type="search" id="search" aria-label="Search" placeholder="Method, path or metric">
<button id="prev">Previous</button><span id="count"></span><button id="next">Next</button></section>
<p id="hint"></p><p id="loss"></p><div id="grid"></div>
<p>Times in ms unless marked ns. Self excludes measured children. Inclusive times and allocations overlap.
Concurrent threads can exceed wall time. A dash means unavailable. Week 0 in exports aggregates recorded weeks.</p>
<dialog id="detail" aria-labelledby="subject">
<section><button id="back">← Back to hotspots</button><button id="allWeeks">Reset to all weeks</button></section>
<h2 id="subject"></h2><p id="summary"></p><div id="spark"></div>
<p id="readout"></p>
<section><label>Path <select id="relation"><option>Both</option><option>Callers</option><option>Callees</option></select></label>
<button id="earlier">Previous</button><span id="range"></span><button id="later">Next</button></section>
<p id="probeRisk"></p><p id="detailLoss"></p><div id="routes"></div>
<p>Deep paths show captured calls only. Caller rows measure the selected method. Callee rows measure direct children. Their inclusive times overlap.</p>
</dialog>
__DATA__
<script>
"use strict";
const el=id=>document.getElementById(id), d={}, routeNames=[];
for(const part of document.querySelectorAll('script[data-block]')){
 const [key,rows]=JSON.parse(part.textContent);
 part.remove();
 if(key==='meta')Object.assign(d,rows);
 else if(key==='routeNames')routeNames.push(...rows);
 else if(key==='paths'){
   for(let i=0;i<rows.length;i+=4){
     const [path,id]=routeNames[rows[i+1]];
     d.paths.push({week:rows[i],path,id,calls:rows[i+2],total_ns:rows[i+3]})
   }
 }else d[key].push(...rows)
}
routeNames.length=0;
const run=d.run;
const names=new Map(d.manifest.filter(m=>m.included).map(m=>[m.id,m]));
const fmt=n=>n==null?'—':typeof n==='number'?n.toLocaleString('en-US',{maximumFractionDigits:6}):String(n);
const name=i=>names.get(+i)?.key??('#'+i);
const stage=m=>m.stage||m.file?.replace(/\.cs$/,'')||m.key.split('(')[0].split('.').slice(0,-1).join('.')||m.key;
const set=(id,value)=>el(id).textContent=value;
const meta=[run.scenario,run.backend,run.configuration,run.mode,run.revision,d.weeks.length+'/'+run.weeks+' weeks'];
if(run.purpose==='correctness only')meta.push('Correctness only');
else{
 if(run.elapsed_ms!=null)meta.push('Elapsed '+fmt(run.elapsed_ms)+' ms');
 meta.push(d.overhead_pct==null?'Overhead unavailable':'Overhead '+fmt(d.overhead_pct)+'% (profile vs clean medians)')
}
const budgeted=d.budget_exclusions?.length||0;
if(budgeted)meta.push(fmt(budgeted)+' methods left unprobed by budget');
set('meta',meta.join('   ·   '));
set('settings',JSON.stringify({run,timing_ms:d.timing_ms,reference:d.reference},null,2));
set('alert',d.warnings.join(' ')+(d.missing_weeks.length?' Missing weeks '+d.missing_weeks.join(', '):''));
const scope=[];
for(const [field,label] of [['allocated_bytes','Allocation bytes'],['gc0','GC0'],['gc1','GC1'],['gc2','GC2']]){
 const missing=d.weeks.filter(r=>r[field]==null).length;
 if(missing)scope.push(label+' unavailable in '+missing+'/'+d.weeks.length+' recorded weeks.')
}
if(d.stages_complete===false)scope.push('Stage cadence unsupported or incomplete. Stage intervals withheld.');
if(d.stages.length)scope.push('Stage totals show net managed heap changes only.');
set('scope',scope.join(' '));
function lead(id,headers,rows,empty){
 if(!rows.length){set(id,empty);return}
 const table=document.createElement('table'),head=table.createTHead().insertRow();
 for(const label of headers){const th=document.createElement('th');th.textContent=label;head.append(th)}
 const body=table.createTBody();
 for(const values of rows){
   const row=body.insertRow();
   for(const v of values)row.insertCell().textContent=fmt(v)
 }
 el(id).replaceChildren(table)
}
const inMs=v=>v==null?null:v/1e6;
lead('stagesplit',['Stage','Ordinary week ms','Month-end week ms'],
 d.stage_split.map(r=>[r.stage,r.ordinary_ms,r.month_end_ms]),'Stage timers unavailable for this capture.');
lead('counters',['Counter','Total','Ordinary week','Month-end week'],
 d.counters.map(r=>[r.metric,r.total,r.ordinary,r.month_end]),'No workload counters recorded.');
const root=d.unattributed, percent=r=>r.share==null?null:100*r.share;
set('unattributed',root.method?fmt(percent(root.all))+'% of '+root.method+' is its own time, outside every measured child. Includes probe cost.':root.note);
if(root.method)lead('rootsplit',['Weeks','Self ms','Inclusive ms','Self share %'],
 [['All','all'],['Ordinary','ordinary'],['Month-end','month_end']].map(([label,k])=>
   [label,inMs(root[k].self_ns),inMs(root[k].total_ns),percent(root[k])]),'');
lead('methodsplit',['Method','Ordinary week self ms','Month-end week self ms'],
 d.method_split.map(r=>[name(r.id),inMs(r.ordinary_self_ns),inMs(r.month_end_self_ns)]),'No method records.');
const weeks=new Map(d.weeks.map(w=>[w.week,w]));
function lossNotice(period,kind,slow=false){
 const selected=d.weeks.filter(r=>(!period||r.week===period)&&(!kind||r.kind===kind));
 const key=slow?'dropped_slow':'dropped_paths';
 const lost=selected.reduce((a,r)=>a+r[key],0);
 if(run.mode!=='deep')return 'Standard profiles do not record call paths or slow examples.';
 if(!lost)return '';
 if(slow)return fmt(lost)+' calls outside sample. Only the 16 longest per thread per week are retained. Full method totals are independent of this limit.';
 const worst=selected.reduce((a,r)=>a[key]>r[key]?a:r);
 return 'Incomplete call tree · '+fmt(lost)+' call observations lacked a path'+
   (selected.length>1?' (peak '+fmt(worst[key])+' in week '+worst.week+')':'')+
   '. Method totals still include these calls. Slow examples are separate.';
}
const peak=Math.max(1,...d.weeks.map(w=>w.wall_ns));
set('caption','Wall time by week   /   Peak '+fmt(peak/1e6)+' ms   /   Select a bar to inspect');
for(let i=1;i<=run.weeks;i++){
 const w=weeks.get(i), bar=document.createElement('button');
 el('week').add(new Option(i+(w?' '+w.kind:' missing'),i));
 bar.title='Week '+i+' '+(w?.kind||'')+' · '+(w?fmt(w.wall_ns/1e6)+' ms':'missing');
 bar.setAttribute('aria-label',bar.title);
 bar.style.height=w?Math.max(2,100*w.wall_ns/peak)+'%':'2px';
 if(!w)bar.style.background='#ffbd72';
 bar.onclick=()=>{el('kind').value='';el('week').value=i;if(el('week').disabled)select('hotspots');else reset()};
 el('trend').append(bar);
}
for(const s of [...new Set(d.manifest.map(stage))].sort())el('stage').add(new Option(s,s));
d.exclusions=d.manifest.filter(m=>!m.included).map(m=>{
 if(!budgeted)return m;
 const {budget,...row}=m;
 return {...row,calls_per_week:budget?.calls_per_week,mean_ns:budget?.mean_ns,source:budget?.source}
});
d.coverage=d.manifest.filter(m=>m.included);
const tabs={
 hotspots:['Hotspots','self_ns','Select a row for weekly self time and call paths. Percentiles show histogram upper bounds.'],
 bias:['Probe risk','direct_child_calls','Observed direct child calls, ranked by caller. Frequent short calls can inflate caller self time. The first occupied histogram bucket covers the busiest child across all callers. No correction applied.'],
 stages:['Stages','elapsed_ms','Legacy stage intervals. Net managed heap change in decimal MB includes reclamation. GC0 counts collections during the interval.'],
 growth:['Growth','change_ns','Last minus first observed week per method and week kind. Endpoints may have different workloads.'],
 weeks:['Weeks','week','Whole simulation. Allocation totals cover measured roots. Dropped events limit deep detail.'],
 paths:['Call tree','path','Deep paths across threads, grouped by ancestor. Search includes ancestors.'],
 work:['Work','count','Self ns per unit uses only weeks with both counter and method records. Ratios do not attribute time to separate activities.'],
 workers:['Threads','self_ns','Self wall % divides method self time on one thread by wall time across selected weeks. Threads overlap. Never add percentages to infer elapsed time. Peak to mean uses observed threads.'],
 slow:['Slow calls','total_ns','Up to 16 longest calls per thread each week. A lone method can indicate a missing path. These examples do not measure frequency.'],
 coverage:['Included','key','Instrumentation inventory, independent of recorded calls.'],
 exclusions:['Excluded','key','Excluded code may contribute to the self time of an instrumented caller.']
};
if(d.comparison)tabs.comparison=['Changes','delta_self_ns','Current minus '+d.reference.revision+' by method key. Missing rows have no delta.'];
let tab,sort,sign,page;
const byKey=new Map(d.manifest.map(m=>[m.key,m]));
function reset(){page=0;render()}
function select(k){
 tab=k;sort=tabs[k][1];sign=['key','path','week'].includes(sort)?1:-1;
 for(const b of el('tabs').children)b.classList.toggle('active',b.textContent===tabs[k][0]);
 reset()
}
for(const [k,[title]] of Object.entries(tabs)){
 const b=document.createElement('button');b.textContent=title;b.onclick=()=>select(k);el('tabs').append(b)
}
function render(){
 const kind=el('kind').value,w=+el('week').value,s=el('stage').value,q=el('search').value.toLowerCase();
 const inventory=['coverage','exclusions','growth'].includes(tab);
 el('kind').disabled=['coverage','exclusions'].includes(tab);
 el('week').disabled=inventory;el('stage').disabled=['weeks','stages'].includes(tab);el('search').disabled=tab==='weeks';
 Array.from(el('trend').children).forEach((b,i)=>b.classList.toggle('active',i+1===w));
 set('loss',['paths','slow','bias'].includes(tab)?lossNotice(w,kind,tab==='slow'):'');
 set('hint',tabs[tab][2]+(kind&&!inventory?' Showing individual weeks.':''));
 const list=d[tab].filter(r=>{
   if(kind&&!el('kind').disabled&&(r.kind||weeks.get(r.week)?.kind)!==kind)return false;
   if(!inventory && !(kind&&!w) && r.week!==w && !(w===0&&['weeks','slow','stages'].includes(tab)))return false;
   const m=r.key?(byKey.get(r.key)||r):names.get(r.id);
   if(s&&!el('stage').disabled&&(!m||stage(m)!==s))return false;
   return tab==='weeks'||!q||[r.key||m?.key,r.metric,r.reason,r.file,r.stage,r.busiest_child_id!=null?name(r.busiest_child_id):null,r.path?.split('>').map(name).join(' ')].join(' ').toLowerCase().includes(q)
 });
 const val=(r,k)=>k==='method'?r.key||name(r.id):k==='busiest_child_id'?name(r[k]):r[k];
 list.sort((a,b)=>{
   const x=val(a,sort),y=val(b,sort);
   return x==null?(y==null?0:1):y==null?-1:sign*(x<y?-1:x>y?1:0)
 });
 const start=page*100;
 set('count',list.length?(start+1)+'–'+Math.min(start+100,list.length)+' of '+list.length:'No records');
 el('prev').disabled=!page;el('next').disabled=start+100>=list.length;
 const grid=el('grid');grid.classList.toggle('methods',!['weeks','stages'].includes(tab));grid.replaceChildren();
 if(!list.length){grid.textContent='No records for this selection.';return}
 const table=document.createElement('table'),head=table.createTHead().insertRow();
 const keys=Object.keys(list[0]).filter(k=>!['id','key','included'].includes(k));
 if(!['weeks','stages'].includes(tab))keys.unshift('method');
 const ms=k=>tab!=='bias'&&tab!=='exclusions'&&k.endsWith('_ns');
 const labels={dropped_slow:'outside sample',busiest_child_id:'busiest child',net_heap_mb:'net heap MB'};
 for(const k of keys){
   const th=document.createElement('th');
   th.textContent=(labels[k]||(ms(k)?k.replace(/_ns$/,'_ms'):k).replaceAll('_',' '))+(sort===k?(sign>0?' ↑':' ↓'):'');
   th.tabIndex=0;th.onclick=()=>{sign=k===sort?-sign:typeof val(list[0],k)==='string'?1:-1;sort=k;reset()};
   th.onkeydown=e=>{if(e.key==='Enter')th.click()};head.append(th)
 }
 const body=table.createTBody();
 for(const r of list.slice(start,start+100)){
   const row=body.insertRow();
   if(tab==='hotspots'||tab==='bias'){
     row.className='inspect';row.tabIndex=0;row.onclick=()=>inspect(r);
     row.onkeydown=e=>{if(e.key==='Enter')row.click()}
   }
   for(const k of keys){
     const td=row.insertCell(),v=val(r,k);
     td.textContent=fmt(ms(k)&&v!=null?v/1e6:v);
     if(k==='method'&&tab==='paths')td.textContent='  '.repeat(r.path.split('>').length-1)+'↳ '+v;
     if(k==='method'&&names.has(r.id))td.title=names.get(r.id).file+' · '+names.get(r.id).line;
     if(k==='busiest_child_id'||k==='source')td.className='path';
     if(k==='path'){td.className='path';td.textContent=v.split('>').map(name).join(' › ')}
     if(k==='self_ns')td.style.color='#8bdac4'
   }
 }
 grid.append(table)
}
function inspect(selected){
 const id=selected.id, points=new Map(), spark=el('spark');
 set('back',tab==='bias'?'← Back to probe risk':'← Back to hotspots');
 const risk=new Map(d.bias.filter(r=>r.id===id).map(r=>[r.week,r]));
 for(const r of d.hotspots)if(r.id===id&&r.week)points.set(r.week,r);
 const top=Math.max(...Array.from(points.values(),r=>r.self_ns));
 set('subject',name(id));
 set('summary','Weekly self time · '+points.size+' observed weeks · Peak '+fmt(top/1e6)+' ms · Gray marks missing data');
 const describe=r=>'Week '+r.week+' · '+r.kind+' · '+fmt(r.self_ns/1e6)+' ms self · '+fmt(r.total_ns/1e6)+' ms inclusive · '+fmt(r.calls)+' calls';
 const routes=new Map();
 for(const r of d.paths){
   const cut=r.path.lastIndexOf('>');
   const parent=cut<0?null:r.path.slice(r.path.lastIndexOf('>',cut-1)+1,cut);
   if(r.id!==id&&parent!==String(id))continue;
   if(!routes.has(r.week))routes.set(r.week,[]);
   routes.get(r.week).push(r)
 }
 let period=selected.week,offset=0,matching=[];
 const relation=el('relation');
 relation.value='Both';
 function pageRoutes(){
   const end=Math.min(offset+40,matching.length);
   set('range',matching.length?(offset+1)+'–'+end+' of '+matching.length:'No captured paths');
   el('earlier').disabled=!offset;el('later').disabled=end===matching.length;
   const table=document.createElement('table'),header=table.createTHead().insertRow();
   for(const label of ['Relation','Calls','Inclusive ms','Captured path']){
     const th=document.createElement('th');th.textContent=label;header.append(th)
   }
   const body=table.createTBody();
   for(const r of matching.slice(offset,end)){
     const row=body.insertRow(),parts=r.path.split('>');
     const role=r.id!==id?'Callee':parts.length===1?'Root':parts.at(-2)===String(id)?'Recursive':'Caller';
     for(const text of [role,fmt(r.calls),fmt(r.total_ns/1e6),parts.map(name).join(' › ')]){
       row.insertCell().textContent=text
     }
   }
   el('routes').replaceChildren(table);el('routes').scrollTop=0
 }
 function refresh(){
   const b=risk.get(period);
   const bucket=b?.child_first_upper_ns==null?'':' Across all callers, '+fmt(b.child_first_count)+
      ' calls fell in its shortest occupied bucket (≤ '+fmt(b.child_first_upper_ns)+' ns).';
   set('probeRisk',b?'Probe risk · '+fmt(b.direct_child_calls)+' observed direct child calls. Busiest child '+
      name(b.busiest_child_id)+' · '+fmt(b.edge_calls)+' calls averaging '+fmt(b.edge_mean_ns)+' ns.'+bucket+
      ' Probe work around frequent short calls can inflate caller self time. No correction applied.':'');
   set('detailLoss',lossNotice(period,''));
   offset=0;matching=[];
   for(const r of routes.get(period)||[]){
     if(relation.value==='Callers'&&(r.id!==id||!r.path.includes('>')))continue;
     if(relation.value==='Callees'&&r.path.split('>').at(-2)!==String(id))continue;
     matching.push(r)
   }
   matching.sort((a,b)=>b.total_ns-a.total_ns);
   set('readout',period?describe(points.get(period)):'All observed weeks · Select a bar to isolate one week');
   Array.from(spark.children).forEach((b,i)=>b.classList.toggle('active',i+1===period));
   pageRoutes()
 }
 spark.replaceChildren();
 for(let i=1;i<=run.weeks;i++){
   const r=points.get(i),b=document.createElement('button');
   b.title=r?describe(r):'Week '+i+' · No record';b.disabled=!r;
   b.setAttribute('aria-label',b.title);
   b.style.height=r?Math.max(3,100*r.self_ns/(top||1))+'%':'2px';
   b.onclick=()=>{period=i;refresh()};spark.append(b)
 }
 el('earlier').onclick=()=>{offset-=40;pageRoutes()};
 el('later').onclick=()=>{offset+=40;pageRoutes()};
 el('allWeeks').onclick=()=>{period=0;relation.value='Both';refresh()};
 relation.onchange=refresh;
 el('back').onclick=()=>el('detail').close();
 refresh();el('detail').showModal()
}
el('prev').onclick=()=>{page--;render()};el('next').onclick=()=>{page++;render()};
el('kind').onchange=()=>{el('week').value='0';reset()};
el('week').onchange=()=>{el('kind').value='';reset()};
el('stage').onchange=el('search').oninput=reset;
select('hotspots');
</script></html>"""


def overhead(summary, folder, baselines, repeats):
    run = summary["run"]
    samples = {"clean": [], "profile": []}
    seen = set()
    fields = ("schema", "revision", "source_sha256", "backend", "configuration", "scenario", "seed", "weeks", "world_hash")
    if summary["warnings"] or run.get("purpose") == "correctness only":
        return
    if not baselines and not repeats:
        elapsed = run.get("elapsed_ms")
        if elapsed and elapsed > 0:
            summary["timing_ms"] = {"profile": dict(samples=[elapsed], minimum=elapsed, median=elapsed, maximum=elapsed)}
        return
    for group, paths in (("profile", [folder, *repeats]), ("clean", baselines)):
        for path in paths:
            record = json.loads((path / "run.json").read_text(encoding="utf-8-sig"))
            expected = "clean" if group == "clean" else run["mode"]
            if (path.resolve() in seen or not record.get("complete") or record.get("mode") != expected
                    or record.get("purpose") == "correctness only" or not record.get("world_hash") or not record.get("revision")
                    or (record.get("elapsed_ms") or 0) <= 0
                    or any(record.get(k) != run.get(k) for k in fields)
                    or (group == "profile"
                        and (record.get("exclude") or {}).get("sha256") != (run.get("exclude") or {}).get("sha256"))):
                summary["warnings"].append(f"Overhead unavailable. Duplicate, incomplete or unmatched run {path.name}.")
                return
            if group == "profile" and path != folder:
                try:
                    partial = summarize(path, coverage_only=True)["warnings"]
                except (OSError, ValueError, KeyError, csv.Error):
                    partial = True
                if partial:
                    summary["warnings"].append(f"Overhead unavailable. Partial profile {path.name}.")
                    return
            seen.add(path.resolve())
            samples[group].append(record["elapsed_ms"])
    summary["timing_ms"] = {
        k: dict(samples=v, minimum=min(v), median=median(v), maximum=max(v))
        for k, v in samples.items() if v
    }
    if baselines:
        summary["overhead_pct"] = 100 * (median(samples["profile"]) / median(samples["clean"]) - 1)


def write_html(stream, summary):
    # Each inert block is parsed independently, avoiding a single giant JS
    # string. Route names may be long and recur in every weekly breakdown.
    def block(key, payload):
        text = json.dumps((key, payload), separators=(",", ":"), allow_nan=False)
        stream.write('<script type="application/json" data-block>')
        stream.write(text.replace("<", "\\u003c"))
        stream.write("</script>\n")

    prefix, suffix = PAGE.split("__DATA__")
    stream.write(prefix)
    block("meta", {k: [] if isinstance(v, list) else v for k, v in summary.items()})
    size = 2048
    for key, rows in summary.items():
        if not isinstance(rows, list):
            continue
        if key == "paths":
            indices = {}
            names = []
            for row in rows:
                if row["week"]:
                    break
                indices[row["path"]] = len(indices)
                names.append([row["path"], row["id"]])
                if len(names) == size:
                    block("routeNames", names)
                    names.clear()
            if names:
                block("routeNames", names)
        for start in range(0, len(rows), size):
            batch = rows[start:start + size]
            if key == "paths":
                batch = [n for r in batch for n in (r["week"], indices[r["path"]], r["calls"], r["total_ns"])]
            block(key, batch)
    stream.write(suffix)


def export(folder, reference=None, baselines=(), repeats=()):
    summary = summarize(folder)
    if reference:
        compare(summary, summarize(reference))
    overhead(summary, folder, baselines, repeats)
    with (folder / "report.json").open("w", encoding="utf-8") as stream:
        json.dump(summary, stream, separators=(",", ":"), allow_nan=False)
    with (folder / "report.html").open("w", encoding="utf-8") as stream:
        write_html(stream, summary)
    keys = {m["id"]: m["key"] for m in summary["manifest"] if m["included"]}
    with (folder / "bias.csv").open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.writer(stream)
        writer.writerow(["method", "busiest_child", "week", "id", "direct_child_calls", "busiest_child_id",
                         "edge_calls", "edge_mean_ns", "child_first_upper_ns", "child_first_count",
                         "period_dropped_paths"])
        for row in summary["bias"]:
            writer.writerow([keys.get(row["id"]), keys.get(row["busiest_child_id"]), *row.values()])
    for table in ("hotspots", "comparison"):
        if table not in summary:
            continue
        with (folder / (table + ".csv")).open("w", newline="", encoding="utf-8-sig") as stream:
            writer = csv.writer(stream)
            for index, row in enumerate(summary[table]):
                if not index:
                    writer.writerow(["method", *row] if table == "hotspots" else row.keys())
                key = row.get("key") or keys[row["id"]]
                writer.writerow([key, *row.values()] if table == "hotspots" else row.values())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--compare", type=Path)
    parser.add_argument("--baseline", type=Path, action="append", default=[])
    parser.add_argument("--repeat", type=Path, action="append", default=[])
    args = parser.parse_args()
    export(args.run, args.compare, args.baseline, args.repeat)
