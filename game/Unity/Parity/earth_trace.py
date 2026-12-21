import sys
from pathlib import Path
import os,re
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
n=r/'Simulation/Native'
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


if (n/'SpeedTrace.cs').exists(): raise SystemExit('Use a fresh stage without tracing files')
put(r/'Editor/DesktopBuild.cs',[('            Prepare();',"""            Prepare();
            var target=UnityEditor.Build.NamedBuildTarget.Standalone;
            PlayerSettings.SetIl2CppCompilerConfiguration(target,Il2CppCompilerConfiguration.COMPILER);
            Debug.Log("Trial IL2CPP configuration "+PlayerSettings.GetIl2CppCompilerConfiguration(target));""".replace("COMPILER",compiler))])
if mode=='clean': finish(); sys.exit(0)
pending[n/'SpeedTrace.cs']=r"""using System;
using System.IO;
using System.Diagnostics;
using System.Text;
namespace Ledger.Simulation {
public static class SpeedTrace {
 static long[] totals=new long[80], maximum=new long[80], calls=new long[80];
 static string[] names=new string[80];
 public static void Meter(int j,string name,long start){
 long d=Stopwatch.GetTimestamp()-start;totals[j]+=d;calls[j]++;if(d>maximum[j])maximum[j]=d;names[j]=name;
 }
 static Stopwatch clock=new Stopwatch();
 static long prev;
 static int gc;
 static string stage;
 static StringBuilder output=new StringBuilder();
 public static void Start() {
  Array.Clear(totals,0,80);Array.Clear(calls,0,80);Array.Clear(maximum,0,80);output.Clear();stage=null;Mark("opening");
 }
 public static void Mark(string next) {
  long ticks=clock.ElapsedTicks, total=GC.GetTotalMemory(false);
  int count=GC.CollectionCount(0);
  if(stage!=null)output.AppendLine($"{stage} {ticks*1000.0/Stopwatch.Frequency:F3} {(total-prev)/1e6:F3} {count-gc}");
  stage=next;prev=GC.GetTotalMemory(false);gc=count;clock.Restart();
 }
 public static void Finish(){
  Mark(null);
  for(int j=0;j<80;j++) if(calls[j]>0)output.AppendLine($"pair {names[j]} {totals[j]*1000.0/Stopwatch.Frequency:F5} {calls[j]} {maximum[j]*1000.0/Stopwatch.Frequency:F5}");
  File.AppendAllText(Path.Combine(Environment.GetEnvironmentVariable("CHECK_PLAY"),"stages.txt"),output.ToString()+"heap "+GC.GetTotalMemory(false)+"\n");
 }
}
}"""
put(r/'Player/CampaignSession.cs',[('int before = Clock.Next.Week;', 'SpeedTrace.Start(); int before = Clock.Next.Week;'),('if (AutosaveEnabled && before != Clock.Next.Week','SpeedTrace.Finish(); if (AutosaveEnabled && before != Clock.Next.Week'),('Action<string> boundary = null;','Action<string> boundary = phase => SpeedTrace.Mark(phase);'),('var w = transaction.Published;', 'SpeedTrace.Mark("publish"); var w = transaction.Published;')])
put(n/'Transactions.cs',[('working = Published.Fork(spareColumns,copy,retired);','SpeedTrace.Mark("clone"); working = Published.Fork(spareColumns,copy,retired); SpeedTrace.Mark("prepare");')])
put(n/'WeeklySchedule.cs',[('if (late != null)','boundary?.Invoke("ledger"); if (late != null)'),('NativeInvestment.Prepare(w','boundary?.Invoke("prepareInvestment"); NativeInvestment.Prepare(w')])
put(n/'NativeFreight.cs',[('NativeRoutes.Run(w','SpeedTrace.Mark("routes"); NativeRoutes.Run(w'),('var p = new Planner','SpeedTrace.Mark("shipping"); var p = new Planner')])
put(n/'NativeClearing.cs',[('var c = Get(w, scratch);','SpeedTrace.Mark("markets"); var c = Get(w, scratch);'),('yield return "goods";','yield return "goods"; SpeedTrace.Mark("settlement");')])
put(n/'NativeLabourDecisions.cs',[(s,'SpeedTrace.Mark("'+k+'"); '+s) for k,s in [('allocation','NativeAllocation.Separate(w'),('wages','NativeWages.Pay(w')]])



i=0
for file,keys in {
 'NativeClearing':'NativeHouseholds.SetBudgets NativePosting.PostSells NativeTraders.PostSells Stores NativePosting.PostBuys NativeHouseholds.Post NativeTraders.PostBuys PostSites book.ClearUniform observe SettleBook RecordSales grid.RecordMarket grid.UpdatePrice NativeServices.Run NativeFreight.Dispatch NativePosting.Settle NativeTraders.Settle',
 'NativeLabourDecisions':'PrepareNeeds Decide NativeAllocation.Separate NativeAllocation.Match NativeAllocation.Plots NativeAllocation.Groups NativeWages.Pay NativeWages.Update',
 'NativeFreight':'Land NativeRoutes.Run p.Prepare p.Book NativeServices.MonthEnd'
}.items():
 p=n/(file+'.cs');s=pending[p] if p in pending else p.read_text(encoding='utf-8-sig')
 for key in keys.split():
  # Unserved books take an early exit after updating the price. Count
  # both branches in one timer, keeping the older single call compatible.
  price=key=="grid.UpdatePrice"
  expected=2 if key=="Stores" or (price and "grid.TryRecordUnserved(" in s) else 1
  previous_slot=i
  def insert(m):
   global i
   i=previous_slot+1 if price else i+1
   k=key if key!='Stores' else ('Stores.buy' if 'true' in m[0] else 'Stores.sell')
   k={'NativeHouseholds.Post':'NativeHouseholds.PostBuys','PrepareNeeds':'Needs'}.get(k,k)
   if i>=70: raise ValueError("Timer slot collision")
   print(i,k)
   return '{long _tick=System.Diagnostics.Stopwatch.GetTimestamp(); '+m[0]+' SpeedTrace.Meter('+str(i)+',"'+k+'",_tick);}'
  s,found=re.subn(r'(?<![\w.])'+re.escape(key)+r'\((?:w,|book,|grid\.Base|s,|\))?[^\n;{}]*?\);',insert,s)
  if found!=expected:raise ValueError(f"Unexpected call count {file} {key} {found}")
 pending[p]=s


# Include early returns in the candidate scan, outside individual scoring loops.
p=n/'NativeInvestmentCandidates.cs'
s=pending[p] if p in pending else p.read_text(encoding='utf-8-sig')
start=s.index('{',unique(p,s,'static List<Bid> ScanCandidates('))+1
end=s.index('\n        }',start)
pending[p]=s[:start]+"""
            long scanStart=System.Diagnostics.Stopwatch.GetTimestamp();
            try {"""+s[start:end]+"""
            } finally { SpeedTrace.Meter(70,"candidates",scanStart); }"""+s[end:]
finish()
