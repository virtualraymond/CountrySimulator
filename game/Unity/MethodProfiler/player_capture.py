"""Add main-thread and frame probes to a staged campaign. No Unity launch."""
import os
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent


def apply(project):
    """Apply once, after driver injection. Validate all anchors before writing."""
    temp = Path(os.environ["TEMP"]).resolve(strict=True)
    thread = os.environ["CODEX_THREAD_ID"]
    root = (temp / thread).resolve()
    project = Path(project).resolve(strict=True)
    if (not thread or root.parent != temp or root.name != thread or root not in project.parents
            or HERE.parent in project.parents or (project / "Temp/UnityLockfile").exists()):
        raise ValueError("Use an idle staged campaign under TEMP/CODEX_THREAD_ID")
    target = project / "Assets/Player/ExperienceCapture.cs"
    if target.exists() or target.is_symlink() or target.parent.resolve() != target.parent:
        raise ValueError("Use a fresh staged campaign")

    changes = {}

    def patch(name, pattern, replacement):
        path = project / name
        if path.resolve(strict=True) != path:
            raise ValueError(f"Indirect staging path {path}")
        if path not in changes:
            changes[path] = path.read_text(encoding="utf-8-sig")
        source, count = re.subn(pattern, replacement, changes[path], flags=re.M)
        if count != 1:
            raise ValueError(f"Expected one {pattern} in {path}, found {count}")
        changes[path] = source

    patch("ProjectSettings/ProjectSettings.asset", r"^( *enableFrameTimingStats: )[01]$", r"\g<1>1")
    desk = "Assets/Player/CampaignDesk.cs"
    screen = "Assets/Player/CampaignScreen.cs"
    timers = [
        ("Assets/Interface/BuildingDirectory.cs", "void BuildingDirectory"),
        ("Assets/Interface/Presentation.cs", "static Texture2D Painting"),
        ("Assets/RealEarth/EarthImages.cs", "internal static byte[] Decode"),
        (desk, "void Open"),
        None,  # slot 4 times all mount callbacks below
        ("Assets/Player/CampaignAtlas.cs", "void DrawAtlas"),
        (desk, "void Refresh"),
    ]
    for index, timer in enumerate(timers):
        if timer:
            name, signature = timer
            injection = f"\n            using var captureElapsed = global::ExperienceCapture.Measure({index});"
            if signature == "internal static byte[] Decode":
                injection += "\n            global::ExperienceCapture.DecodeEvent(path);"
            patch(name, r"^        " + re.escape(signature) + r"\([^\n]*\)\s*\{",
                  r"\g<0>" + injection)

    def mark(name, anchor, event, after=False):
        statement = f"global::ExperienceCapture.{event};"
        text = anchor + "\n" + statement if after else statement + "\n" + anchor
        patch(name, r"^( *)" + re.escape(anchor) + "$", lambda m: m[1] + text.replace("\n", "\n" + m[1]))

    mark(screen, "page = GetComponent<UIDocument>().rootVisualElement;", "Observe(page)", True)
    mark(screen, "int id = ++request;", 'Event("map-start")')
    mark(screen, "setup = loaded;", 'Event("map-ready")', True)
    mark(desk, "session = next;", 'Event("session-ready")', True)
    mark(desk, "activeStep = active.StartStep(week, automaticDays, () => stopPlayback);", 'Event("step-start")')
    mark(desk, "activeStep = Task.CompletedTask;", 'Event("step-end")')
    mark(desk, "var reportTask=Task.Run(()=>{", 'Route("report-start-",source)')
    mark(desk, "view=await reportTask;", 'Route("report-return-",source)', True)
    mark(desk, "session.earlyRequest=request;", 'Route("early-start-",source)')
    mark(desk, "pending.owner.earlyRequest=null;", 'Route("early-clear-",pending.request.source)')
    for call, source in [("Mount(show,view,null);", "source"),
                         ("Mount(show,stored,Current()?(long?)null:kept.day);", "source"),
                         ("Mount(pending.show,report,null);", "pending.request.source")]:
        lines = []
        if source != "source":
            lines.append(f'global::ExperienceCapture.Route("early-return-",{source});')
        lines.extend([f'global::ExperienceCapture.Route("mount-start-",{source});',
                      "using(global::ExperienceCapture.Measure(4)) { " + call + " }",
                      f'global::ExperienceCapture.Route("mount-end-",{source});'])
        patch(desk, r"^( *)" + re.escape(call) + "$", lambda m: m[1] + ("\n" + m[1]).join(lines))

    recorder = (HERE / "player_capture.cs.txt").read_text(encoding="utf8")
    measure = "    public static SpanTimer Measure(int i)=>Thread.CurrentThread.ManagedThreadId==owner?new SpanTimer(i):default;"
    if recorder.count(measure) != 1:
        raise ValueError("Expected one recorder main-thread check")
    changes[target] = recorder.replace(measure, """    static bool MainThread=>Thread.CurrentThread.ManagedThreadId==owner;
    public static SpanTimer Measure(int i)=>MainThread?new SpanTimer(i):default;
    public static void DecodeEvent(string path){
        if(MainThread)Event("decode-"+Path.GetFileName(path));
    }""")
    for path, source in changes.items():
        path.write_text(source, encoding="utf8")
