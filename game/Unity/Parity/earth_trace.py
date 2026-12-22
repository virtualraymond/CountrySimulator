import sys
from pathlib import Path
import os
# earth_trace.py Unity trace [Master] --preflight verifies all edits in memory.
dry=sys.argv[-1]=='--preflight'
if dry: sys.argv.pop()
u=Path(sys.argv[1]).resolve()
root=(Path(os.environ['TEMP'])/os.environ['CODEX_THREAD_ID']).resolve()
if not dry and (root not in u.parents or (u/'Temp/UnityLockfile').exists()):
    raise SystemExit("Expected closed staging project in thread TEMP")
mode=sys.argv[2]
if mode not in ('trace','clean'): raise SystemExit("Choose trace or clean")
compiler = sys.argv[3] if len(sys.argv)>3 else ('Master' if mode=='clean' else 'Release')
if compiler not in ('Release','Master'):
    raise SystemExit('Use Release or Master')
r=u/'Assets'
pending={}
def finish():
 if dry:
  print(f"Verified {mode} {compiler}: {len(pending)} files, no writes")
 else:
  for file,source in pending.items():
   file.write_text(source,encoding='utf8')

def unique(file,s,a):
 count=s.count(a)
 if count!=1: raise ValueError(f"{file}: expected one {a!r}, found {count}")
 return s.index(a)

def put(file,edits):
 s=file.read_text(encoding="utf-8-sig")
 for a,b in edits:
  unique(file,s,a)
  s=s.replace(a,b,1)
 pending[file]=s
put(r/'Player/CampaignDesk.cs',[('            if(isolatedEarthSlots && (!fresh ||','''            if (Environment.GetEnvironmentVariable("CHECK_PLAY") is string folder)
            {
                try {
                    await Task.Delay(700);
                    if(session.AutosaveEnabled)throw new Exception("Expected autosave off");
                    Debug.Log("CHECK autosave=off compiler=DRIVER_COMPILER");
                    if(page.Q("earth-surface")==null || atlasCamera==null)throw new Exception("missing map");
                    for(int w=0;w<int.Parse(Environment.GetEnvironmentVariable("CHECK_WEEKS"));w++){
                        var watch=System.Diagnostics.Stopwatch.StartNew();
                        Step(true);
                        while(busy)await Task.Yield();
                        Debug.Log($"CHECK week={session.Clock.Next.Week} elapsed={watch.ElapsedMilliseconds}");
                        if(session.Clock.Next.Week!=w+1)throw new Exception("clock stalled");
                    }
                    Debug.Log("CHECK done");
                    Application.Quit(0);
                }catch(Exception error){Debug.LogException(error);Application.Quit(1);}
                return;
            }
            if(isolatedEarthSlots && (!fresh ||'''.replace('DRIVER_COMPILER',compiler))])


if 'CHECK autosave=off' in (r/'Player/CampaignDesk.cs').read_text(encoding='utf-8-sig'):
    raise SystemExit('Use a fresh stage without the driver')
put(r/'Editor/DesktopBuild.cs',[('            Prepare();',"""            Prepare();
            var target=UnityEditor.Build.NamedBuildTarget.Standalone;
            PlayerSettings.SetIl2CppCompilerConfiguration(target,Il2CppCompilerConfiguration.COMPILER);
            Debug.Log("Trial IL2CPP configuration "+PlayerSettings.GetIl2CppCompilerConfiguration(target));""".replace("COMPILER",compiler))])
if mode=='clean': finish(); sys.exit(0)

# The stage and counter markers are checked in. Compile them into the calling files.
if 'LedgerProfiling.Stage.Start()' not in (r/'Player/CampaignSession.cs').read_text(encoding='utf-8-sig'):
    raise SystemExit('This checkout has no checked-in profiling markers')
for file in sorted(r.rglob('*.cs')):
    source=pending[file] if file in pending else file.read_text(encoding='utf-8-sig')
    if 'LedgerProfiling' in source and not source.startswith('#define LEDGER_PROFILE\n'):
        pending[file]='#define LEDGER_PROFILE\n'+source
finish()
