from pathlib import Path
import json
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
DLL = HERE / "bin/Debug/net8.0/Weaver.dll"
SOURCE = """
using System;
using System.Collections.Generic;
using System.Threading.Tasks;
class ProfileAttribute : Attribute { public ProfileAttribute(bool deepOnly=false) { DeepOnly=deepOnly; } public bool DeepOnly {get; set;} }
class NoProfileAttribute : Attribute {}
class Demo {
    int X => 3;
    public static int Small(int x) => x+1;
    public static int Small(string x) => x.Length;
    [Profile] static int Forced() => 4;
    [Profile(DeepOnly=true)] static int Deep() => 6;
    [Profile(true)] static int Positional() => 7;
    static int Workflow() => Small(2);
    [NoProfile] static void Off(){ throw new Exception(); }
    static IEnumerable<int> Sequence(){ yield return Forced(); yield return Deep(); }
    [Profile] static void Throws() => throw new Exception();
    [NoProfile] static void Main(){
        try { Throws(); } catch(Exception) {}
        using(var it=Sequence().GetEnumerator()){
            if(!it.MoveNext() || it.Current!=4 || LedgerProfiling.Probe.Depth!=0) throw new Exception();
        }
        if(LedgerProfiling.Probe.Depth!=0) throw new Exception();
        Parallel.For(0,5,i=>{if(LedgerProfiling.Probe.Depth!=1) throw new Exception();});
    }
}
"""
PROBE = """
namespace LedgerProfiling {
public static class Probe {
    [System.ThreadStatic] public static int Depth;
    public static Scope Enter(int id) { Depth++; return default; }
    public struct Scope : System.IDisposable {
        public void Pause(){Depth--;}
        public void Resume(){Depth++;}
        public void Dispose(){Depth--;}
    }
}
}
"""

def verify():
    subprocess.run(["dotnet","build","-v:q"],cwd=HERE,check=True)
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        (root/"Fixture.csproj").write_text("""<Project Sdk="Microsoft.NET.Sdk">
<PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType>
<NuGetAudit>false</NuGetAudit></PropertyGroup></Project>""")
        stage = root/"stage"
        stage.mkdir()
        source = stage/"Demo.cs"
        (stage/"LedgerProfiling.cs").write_text(PROBE)
        (stage/"SpeedTrace.cs").write_text("class Legacy { public void Trace(){ Demo.Small(0); } }")
        manifest = root/"manifest.json"
        command = ["dotnet",DLL,stage,manifest]
        for mode in ("standard","deep"):
            manifest.unlink(missing_ok=True)
            source.write_text(SOURCE)
            subprocess.run(command+[mode],cwd=HERE,check=True)
            rows = json.loads(manifest.read_text())
            keys = [r["key"] for r in rows if r["included"]]
            assert len(keys)==len(set(keys))
            assert [r["id"] for r in rows if r["included"]]==list(range(len(keys)))
            assert "Demo.Forced()" in keys and "Demo.Off()" not in keys
            assert "Demo.X.get" not in keys and "Demo.Sequence()" in keys
            assert "Demo.Workflow()" in keys and not any(k.startswith("Legacy.") for k in keys)
            for key in ("Demo.Positional()", "Demo.Small(int)","Demo.Small(string)","Demo.Deep()"):
                assert (key in keys)==(mode=="deep")
            subprocess.run(["dotnet","run","--project",root],cwd=HERE,check=True)
        manifest.unlink()
        budget = root/"exclude.json"
        budget.write_text(json.dumps(dict(source="earlier", rule=dict(max_mean_ns=2000), methods=[
            dict(key=key, calls_per_week=30000, mean_ns=50)
            for key in ("Demo.Workflow()", "Demo.Forced()", "Demo.Gone()")])))
        source.write_text(SOURCE)
        subprocess.run(command+["standard", f"--exclude={budget}"],cwd=HERE,check=True)
        rows = {r["key"]: r for r in json.loads(manifest.read_text())}
        assert rows["Demo.Workflow()"]["reason"]=="budget" and not rows["Demo.Workflow()"]["included"]
        assert rows["Demo.Workflow()"]["budget"]==dict(calls_per_week=30000, mean_ns=50, source="earlier")
        assert rows["Demo.Forced()"]["reason"]=="forced" and rows["Demo.Forced()"]["included"]
        ids = [r["id"] for r in rows.values() if r["included"]]
        assert ids==list(range(len(ids)))
        record = json.loads((root/"manifest.budget.json").read_text())
        assert record["matched"]==1 and record["unmatched"]==["Demo.Gone()"]
        assert record["rule"]==dict(max_mean_ns=2000) and Path(record["list"])==budget.resolve()
        subprocess.run(["dotnet","run","--project",root],cwd=HERE,check=True)
        manifest.unlink()
        for replacement, message in [
            ("[Profile,NoProfile]", b"Conflicting attributes"),
            ("[Profile(false,DeepOnly=true)]", b"Unsupported profile arguments"),
            ("[Profile] async", b"Unsupported forced probe"),
            ("[NoProfile(true)]", b"Unsupported profile arguments"),
        ]:
            source.write_text(SOURCE.replace("[Profile]", replacement))
            bad = subprocess.run(command+["deep"],cwd=HERE,capture_output=True)
            assert bad.returncode and message in bad.stderr, bad.stderr
            assert not manifest.exists()
        (stage/".git").mkdir()
        bad = subprocess.run(command+["deep"],cwd=HERE,capture_output=True)
        assert bad.returncode and b"Not a disposable stage" in bad.stderr

if __name__=="__main__":
    verify()
