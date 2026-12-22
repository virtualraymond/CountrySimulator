"""Instrument a fresh campaign-preview project for full player profiling."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

import stage
import workloads

HERE = Path(__file__).resolve().parent
UNITY = HERE.parent

CONNECT = """            if(Environment.GetEnvironmentVariable("QUEUE_RUN") is string mode)
            {
                Application.runInBackground=true;
                try {
                    Debug.Log($"QP setup {mode} {setup.Map} {nation} {seed} {level} {Screen.width}x{Screen.height}");
                    experiment=mode;
                    if(!profileStarted){
                        LedgerProfiling.Probe.Start(Environment.GetEnvironmentVariable("CHECK_PLAY"),false);
                        LedgerProfiling.Probe.BeginWeek(++profileWeek);
                        profileStarted=true;
                    }
                    tracedWeek=session.Clock.Next.Week;
                    if(mode!="manual"){
                        if(!isolatedEarthSlots || !fresh || setup.Map!="earth1836" || nation!="usa" || seed!="1" || level!=1)throw new Exception("bad setup");
                        for(int i=0;i<15;i++)await Task.Yield();
                        if(mode=="tour" || mode=="panel")Open("construction");
                        while(busy || NeedsReport())await Task.Yield();
                        if((mode=="tour" || mode=="panel") && openPanel!="construction")throw new Exception("missing panel");
                        speed=double.PositiveInfinity;
                    }
                    probeOn=true;
                    Mark("running");
                    Refresh();
                }catch(Exception ex){Debug.LogException(ex);Application.Quit(1);}
                return;
            }
"""

DRIVER = """        bool probeOn;
        static bool profileStarted;
        static int profileWeek;
        int tracedWeek;
        string experiment;
        double lastUpdate,nextClick;
        int sent,visit,seenOrders;
        readonly string[] tour={"buildings","trade","markets","construction"};
        readonly string[] buildKinds={"construction","timbercamp","ironmine","toolworks","farm","construction"};
        static readonly System.Diagnostics.Stopwatch qp=System.Diagnostics.Stopwatch.StartNew();
        void Mark(string label){
            if(session==null)return;
            global::ExperienceCapture.Event(label,qp.Elapsed.TotalMilliseconds);
            Debug.Log($"QP {qp.Elapsed.TotalMilliseconds:F3} {label} {session.DisplayDay.Index} {openPanel}");
        }
        void LiveOrders(){
            double now=qp.Elapsed.TotalMilliseconds;
            if(lastUpdate>0 && now-lastUpdate>=50)Mark("gap-"+(now-lastUpdate).ToString("F1"));
            lastUpdate=now;
            if(experiment=="manual")return;
            if(speed==0){Mark("paused");Application.Quit(2);return;}
            if(seenOrders!=session.OrderVersion){
                seenOrders=session.OrderVersion;
                Mark("orders-"+seenOrders);
            }
            if(experiment=="empty")return;
            if(experiment=="orders" && sent==0){
                for(;sent<12;sent++)DirectBuild(buildKinds[sent%6]);
                return;
            }
            if(sent<12 && now>=nextClick){
                string kind=buildKinds[sent++%buildKinds.Length];
                Mark("issue-"+kind);
                DirectBuild(kind);
                nextClick=now+350;
            }
        }
"""

STEP = """            if(probeOn){
                if(experiment!="manual" && session.DisplayDay.Index>=84){
                    LedgerProfiling.Probe.EndWeek();
                    Mark("done-"+session.OrderVersion);
                    Debug.Log("QP hash "+Ledger.Simulation.GameTables.HashText(session.Snapshot().Serialize()));
                    probeOn=false;
                    Application.Quit(0);return;
                }
                Mark("start");
            }
            Step(false, days);
            if(probeOn && experiment=="tour" && visit<4 && session.DisplayDay.Index>=35+visit*14 && sent==12){
                string route=tour[visit++];
                Mark("click-"+route);
                Open(route);
            }"""


def replace(source, anchor, value):
    if source.count(anchor) != 1:
        raise ValueError(f"Expected unique player anchor {anchor!r}")
    return source.replace(anchor, value)


def driver(source):
    if 'global::ExperienceCapture.Event(' in source:
        raise ValueError('Campaign driver already applied')
    for anchor, prefix in [
        ("            // A load from the isolated", CONNECT),
        ("        void Update()", DRIVER),
        ("                activeStep = active.StartStep(", """                if(probeOn && tracedWeek!=openingWeek){
                    LedgerProfiling.Probe.EndWeek();
                    LedgerProfiling.Probe.BeginWeek(++profileWeek);
                    tracedWeek=openingWeek;
                }
"""),
        ("            DrawAtlas();\n            if (session == null) return;",
         "            if(probeOn && session!=null)LiveOrders();\n"),
        ("                if (active.Clock.Next.Week != openingWeek)", '                if(probeOn)Mark("accepted");\n'),
        ("                activeStep = Task.CompletedTask;", '                if(probeOn)Mark("refreshed");\n'),
        ("                    var reportTask=Task.Run", '                    if(probeOn)Mark("read");\n'),
    ]:
        source = replace(source, anchor, prefix + anchor)
    for anchor, event in [('view=await reportTask;', 'returned'), ('Mount(show,view,null);', 'mounted')]:
        source = replace(source, anchor, anchor + f'\n                    if(probeOn)Mark("{event}");')
    return replace(source, "            Step(false, days);", STEP)


def patch(path, edits):
    text = path.read_text(encoding="utf-8-sig")
    for anchor, value in edits:
        text = replace(text, anchor, value)
    path.write_text(text, encoding="utf8")


def prepare(project):
    project = project.resolve(strict=True)
    stage.destination(project / "player.json")
    if (project / "Temp/UnityLockfile").exists() or (project / "manifest.json").exists():
        raise ValueError("Use a fresh, closed campaign preview")
    assets = project / "Assets"
    simulation = assets / "Simulation"
    desk = assets / "Player/CampaignDesk.cs"
    campaign = driver(desk.read_text(encoding="utf-8-sig"))
    revision, dirty = stage.checkout_info(UNITY, ["Assets", "Packages", "ProjectSettings", "Tools"])
    profiler, tools_dirty = stage.checkout_info(UNITY, ["Parity/earth_trace.py", "MethodProfiler"])
    info = dict(schema=1, revision=revision, source_dirty=dirty, profiler_revision=profiler,
                profiler_dirty=tools_dirty, source_sha256=stage.source_fingerprint(project),
                backend="IL2CPP", configuration="Release", mode="standard")
    patch(assets / "Player/CampaignScreen.cs", [
        ('Path.Combine(Application.persistentDataPath, "CampaignPreview")',
         'Path.Combine(Environment.GetEnvironmentVariable("CHECK_PLAY"), "slots")')])
    metrics = workloads.inject(simulation)
    # earth_trace installs its automated Earth loop. Keep its stage meters,
    # replacing only that loop with the live campaign driver.
    subprocess.run([sys.executable, "-B", UNITY / "Parity/earth_trace.py", project,
                    "trace", "Release"], check=True)
    desk.write_text(campaign, encoding="utf8")
    patch(assets / "Player/CampaignSession.cs", [
        ("SpeedTrace.Start(); int before",
         'SpeedTrace.Start(); SpeedTrace.Mark("day"+Clock.Next.Index); int before')])
    patch(assets / "Interface/ConstructionPicker.cs", [
        ("if(QueueAction(()=>DirectBuild(type,state,size,front,true,receipt,done)))return;",
         'if(QueueAction(()=>DirectBuild(type,state,size,front,true,receipt,done)))return;\n            if(probeOn)Mark("begin-"+type);'),
        ('pending=$"Added {title}', 'if(probeOn)Mark("issued-"+type+"-"+best.id);\n                pending=$"Added {title}')])
    anchor = "desktop?.PendingConstruction(sites,queue,nation);"
    patch(assets / "Player/ConstructionScreen.cs", [
        (anchor, anchor+'\n            UnityEngine.Debug.Log($"QP projects {sites.Count} queue {queue.Count}");')])
    weaver = HERE / "Weaver/bin/Release/net8.0/Weaver.dll"
    if not weaver.exists():
        subprocess.run(["dotnet", "build", "-c", "Release"], cwd=HERE / "Weaver", check=True)
    temp = str(Path(os.environ["TEMP"]).resolve())
    subprocess.run(["dotnet", weaver, simulation, project / "manifest.json", "standard"],
                   check=True, env=dict(os.environ, TEMP=temp, TMP=temp, LEDGER_WEAVER_DOTNET="0"))
    for path in simulation.rglob("*.cs"):
        source = path.read_text(encoding="utf-8-sig")
        if "LedgerProfiling" in source:
            path.write_text("#define LEDGER_PROFILE\n" + source, encoding="utf8")
    import player_capture
    player_capture.apply(project)
    for name, data in [("metrics", metrics), ("player", info)]:
        (project / f"{name}.json").write_text(json.dumps(data, indent=2), encoding="utf8")
    print("Build with LEDGER_PREVIEW_SLOT=Stages")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    prepare(parser.parse_args().project)
