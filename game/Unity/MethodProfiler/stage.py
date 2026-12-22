"""Stage a disposable copy. Never opens Unity or starts the player."""
import argparse
import hashlib
import json
import re
import os
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
UNITY = HERE.parent


def destination(path, source_unity=UNITY):
    temp = Path(os.environ["TEMP"]).resolve(strict=True)
    thread = os.environ["CODEX_THREAD_ID"]
    root = (temp / thread).resolve()
    path = path.resolve()
    if (not thread or root.parent != temp or root.name != thread or root not in path.parents
            or UNITY in path.parents or source_unity.resolve() in path.parents or path.exists()):
        raise ValueError("Use a new directory under TEMP/CODEX_THREAD_ID")
    return path


def source_fingerprint(project):
    settings = project / "ProjectSettings/ProjectSettings.asset"
    source = settings.read_text(encoding="utf-8-sig")
    blocks = re.findall(r"^  scriptingBackend:[ \t]*\n((?:    .*(?:\n|$))*)", source, re.M)
    if len(blocks) != 1 or re.findall(r"^    Standalone:[ \t]*(.*)$", blocks[0], re.M) != ["1"]:
        raise ValueError(f"Expected IL2CPP (Standalone: 1) in {settings}")
    digest = hashlib.sha256()
    for item in [settings, *sorted((project / "Assets").rglob("*.cs"))]:
        digest.update(item.relative_to(project).as_posix().encode("utf8") + b"\0")
        digest.update(hashlib.sha256(item.read_bytes()).digest())
    return digest.hexdigest()


def driver(path, mode):
    source = path.read_text(encoding="utf8")

    def replace(anchor, value):
        nonlocal source
        if source.count(anchor) != 1:
            raise ValueError(f"Expected one {anchor} in {path}")
        source = source.replace(anchor, value)

    start = begin = end = ""
    if mode != "clean":
        start = f'LedgerProfiling.Probe.Start(folder, {str(mode == "deep").lower()});'
        begin = 'LedgerProfiling.Probe.BeginWeek(w+1);'
        end = 'LedgerProfiling.Probe.EndWeek();'
    replace('for(int w=0;w<int.Parse(Environment.GetEnvironmentVariable("CHECK_WEEKS"));w++){', '''
                    int requestedWeeks = int.Parse(Environment.GetEnvironmentVariable("CHECK_WEEKS"));
                    if (requestedWeeks <= 0 || !fresh || setup.Map != "earth1836" || nation != "usa" ||
                        seed != "1" || level != 1 || session.Clock.Next.Week != 0)
                        throw new Exception("Expected fresh Earth 1836 USA standard seed 1");
                    System.IO.Directory.CreateDirectory(folder);
                    foreach (var item in System.IO.Directory.EnumerateFileSystemEntries(folder))
                        if (System.IO.Path.GetFileName(item) != "slots" && System.IO.Path.GetFileName(item) != "player.log")
                            throw new Exception("Use a fresh CHECK_PLAY folder");
                    var bundle = System.IO.Path.Combine(Application.streamingAssetsPath, "MethodProfiler");
                    var record = Newtonsoft.Json.Linq.JObject.Parse(System.IO.File.ReadAllText(
                        System.IO.Path.Combine(bundle, "run.json")));
                    var recordPath = System.IO.Path.Combine(folder, "run.json");
                    record["weeks"] = requestedWeeks;
                    System.IO.File.Copy(System.IO.Path.Combine(bundle, "manifest.json"),
                        System.IO.Path.Combine(folder, "manifest.json"));
                    System.IO.File.WriteAllText(recordPath, record.ToString());
                    double measuredMs = 0;
                    ''' + start + '''
                    for(int w=0;w<requestedWeeks;w++){
                        ''' + begin)
    wait = 'Step(true);\n                        while(busy)await Task.Yield();'
    replace(wait, '''Step(true);
                        while(busy)await Task.Yield();
                        watch.Stop();
                        ''' + end + '''
                        measuredMs += watch.Elapsed.TotalMilliseconds;''')
    replace('Debug.Log("CHECK done");', '''record["world_hash"] = Ledger.Simulation.GameTables.HashText(session.Snapshot().Serialize());
                    record["elapsed_ms"] = measuredMs;
                    record["complete"] = true;
                    System.IO.File.WriteAllText(recordPath, record.ToString());
                    Debug.Log("CHECK done");''')
    path.write_text(source, encoding="utf8")


def checkout_info(root, paths):
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    changes = subprocess.check_output(["git", "--no-optional-locks", "status", "--porcelain", "--", *paths],
                                      cwd=root)
    return revision, bool(changes)


def exclusion(path, mode):
    """Resolve a probe budget list and the record kept with the capture."""
    if path is None:
        return None
    if mode not in ("standard", "deep"):
        raise ValueError("--exclude needs standard or deep")
    path = Path(path).resolve(strict=True)
    return dict(path=str(path), sha256=hashlib.sha256(path.read_bytes()).hexdigest())


def stage(path, mode, configuration, preflight=False, weaver=None, source_unity=UNITY, exclude=None):
    exclude = exclusion(exclude, mode)
    source_unity = source_unity.resolve(strict=True)
    project = destination(path, source_unity)
    revision, dirty = checkout_info(source_unity, ["Assets", "Packages", "ProjectSettings", "Tools"])
    profiler_revision, profiler_dirty = checkout_info(UNITY, ["Parity/earth_trace.py", "MethodProfiler",
                                                            "Assets/Simulation/LedgerProfiling.cs*"])
    project.mkdir(parents=True)
    assets = project / "Assets"
    if preflight:
        settings = Path("ProjectSettings/ProjectSettings.asset")
        (project / settings.parent).mkdir()
        shutil.copyfile(source_unity / settings, project / settings)
        for item in (source_unity / "Assets").rglob("*.cs"):
            target = project / item.relative_to(source_unity)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(item, target)
    else:
        for folder in ("Assets", "Packages", "ProjectSettings"):
            shutil.copytree(source_unity / folder, project / folder,
                            ignore=shutil.ignore_patterns("StreamingAssets"))
    source_sha256 = source_fingerprint(project)
    bundle = assets / "StreamingAssets/MethodProfiler"
    bundle.mkdir(parents=True)
    manifest = bundle / "manifest.json"
    metrics = {}
    if mode == "clean":
        manifest.write_text("[]", encoding="utf8")
    else:
        import workloads
        simulation = assets / "Simulation"
        for name in ("LedgerProfiling.cs", "LedgerProfiling.cs.meta"):
            if not (simulation / name).exists():
                shutil.copyfile(UNITY / "Assets/Simulation" / name, simulation / name)
        metrics = workloads.check(simulation)
    legacy = "clean" if mode == "clean" else "trace"
    subprocess.run([sys.executable, UNITY / "Parity/earth_trace.py", project, legacy, configuration],
                   check=True)
    driver(assets / "Player/CampaignDesk.cs", mode)
    if mode != "clean":
        if not weaver:
            subprocess.run(["dotnet", "build", "-c", "Release"], cwd=HERE / "Weaver", check=True)
            weaver = HERE / "Weaver/bin/Release/net8.0/Weaver.dll"
        temp = str(Path(os.environ["TEMP"]).resolve(strict=True))
        budget = [f"--exclude={exclude['path']}"] if exclude else []
        subprocess.run(["dotnet", weaver.resolve(), simulation, manifest, mode, *budget],
                       env=dict(os.environ, LEDGER_WEAVER_DOTNET="0", TEMP=temp, TMP=temp), check=True)
        # Conditional calls are compiled at their call sites, including in the simulation asmdef.
        for item in assets.rglob("*.cs"):
            source = item.read_text(encoding="utf-8-sig")
            if ("LedgerProfiling" in source or "LEDGER_PROFILE" in source) and not source.startswith("#define LEDGER_PROFILE\n"):
                item.write_text("#define LEDGER_PROFILE\n" + source, encoding="utf8")
    if not preflight:
        subprocess.run(["node", source_unity / "Tools/content.mjs", assets / "StreamingAssets/Ledger",
                        "--native-only"], check=True)
    record = dict(schema=1, revision=revision, mode=mode, backend="IL2CPP",
                  source_sha256=source_sha256, source_dirty=dirty,
                  profiler_revision=profiler_revision, profiler_dirty=profiler_dirty,
                  configuration=configuration, scenario="Earth 1836 USA standard",
                  seed=1, weeks=104, complete=False, world_hash=None, elapsed_ms=None, metrics=metrics)
    if exclude:
        record["exclude"] = exclude
    (bundle / "run.json").write_text(json.dumps(record, indent=2), encoding="utf8")
    print(project)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("path", type=Path)
    cli.add_argument("--source-unity", type=Path, default=UNITY, help="Read game inputs from another Unity checkout")
    cli.add_argument("--mode", required=True, choices=("clean", "standard", "deep"))
    cli.add_argument("--configuration", required=True, choices=("Release", "Master"))
    cli.add_argument("--weaver", type=Path, help="Use a previously built Weaver.dll")
    cli.add_argument("--exclude", type=Path, help="Probe budget list from probe_budget.py")
    cli.add_argument("--preflight", action="store_true", help="Stage C# and metadata only, no content")
    stage(**vars(cli.parse_args()))
