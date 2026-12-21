#if SHUTDOWN_CHECK
using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Ledger.Player;
using Ledger.Simulation;

// check.mjs supplies CampaignDesk.OnDestroy verbatim in the other partial.
partial class ShutdownDesk
{
    CampaignSession session;
    Task activeStep;
    readonly ManualResetEventSlim paused = new();
    readonly Log Debug = new();
    bool flushed, closed;
    sealed class Log
    {
        internal Exception error;
        internal void LogException(Exception e) => error = e;
    }
    void Pause() => paused.Set();
    void FlushArt()
    {
        Require(activeStep.IsCompleted && session != null, "cleanup before worker finished");
        flushed = true;
    }
    void CloseAtlas() => closed = flushed;
    static void Require(bool ok,string message)
    {
        if(!ok) throw new InvalidDataException(message);
    }

    internal static void Run(string root,string content,CampaignSetup setup,SaveSlots slots,
        SaveEnvelope daySix,Action<string,SaveEnvelope> output)
    {
        slots.SaveManual(20,daySix,setup.Map);
        var manual=slots.Export("manual-20");
        foreach(bool fail in new[]{false,true})
        {
            using var run=new CampaignSession(content,root,slots,setup,slots.Load("manual-20",null),false);
            run.AutosaveEnabled=true;
            using var entered=new ManualResetEventSlim();
            using var release=new ManualResetEventSlim();
            var desk=new ShutdownDesk{session=run};
            using var paused=desk.paused;
            var fault=new InvalidOperationException("injected settlement failure");
            run.Observe=(_,_)=>{
                entered.Set();
                if(!release.Wait(TimeSpan.FromSeconds(30))) throw new TimeoutException("release settlement");
                if(fail) throw fault;
            };
            desk.activeStep=run.StartStep(false,1,()=>false);
            if(!entered.Wait(TimeSpan.FromMinutes(3))){
                release.Set();
                desk.activeStep.GetAwaiter().GetResult();
                throw new TimeoutException("enter settlement");
            }
            Exception destroyError=null;
            var destroy=new Thread(()=>{
                try { desk.OnDestroy(); }
                catch(Exception e){destroyError=e;}
            }){IsBackground=true};
            destroy.Start();
            bool blocked;
            try {
                blocked=paused.Wait(TimeSpan.FromSeconds(10)) &&
                    SpinWait.SpinUntil(()=>!destroy.IsAlive ||
                        (destroy.ThreadState & ThreadState.WaitSleepJoin)!=0,10000) &&
                    destroy.IsAlive && !desk.activeStep.IsCompleted && !desk.flushed &&
                    desk.session==run;
            }
            finally { release.Set(); }
            Require(destroy.Join(TimeSpan.FromMinutes(2)),"shutdown did not finish");
            if(destroyError!=null) throw destroyError;
            Require(blocked && desk.closed && desk.session==null,"shutdown sequence");
            Require(desk.Debug.error==(fail?fault:null),"worker exception handling");
            try { run.Snapshot(); throw new InvalidDataException("session still usable"); }
            catch(ObjectDisposedException) { }
            Require(manual.SequenceEqual(slots.Export("manual-20")),"manual changed");
            Require(slots.List().Count(s=>s.Automatic)==1,"unexpected autosave count");
            var saved=slots.Load("auto-1",null);
            if(!fail) output("shutdown",saved);
            else Require(saved.Serialize()==File.ReadAllText(Path.Combine(root,"actual-shutdown.json")),
                "failed step changed previous autosave");
            using var resumed=new CampaignSession(content,root,slots,setup,saved,false);
            Require(resumed.Clock.Next.Index==13*7,"shutdown autosave cursor");
        }
    }
}
#endif
