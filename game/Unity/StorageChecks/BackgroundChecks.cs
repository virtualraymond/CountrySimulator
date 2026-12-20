using System;
using System.IO;
using Ledger.Simulation;

static class BackgroundChecks
{
    public static void Run(string root, string files)
    {
        const string map = "aurelith";
        long instant = 0;
        SaveEnvelope ReadEnvelope(int chapter) =>
            new SaveEnvelope(File.ReadAllText(Path.Combine(files, $"ch{chapter}.json")));
        void Require(bool ok, string message)
        {
            if (!ok) throw new InvalidDataException(message);
        }
        // Stall only the storage clock. Scheduling must return without a write,
        // and subsequent slot operations must observe the complete replacement.
        using var entered=new System.Threading.ManualResetEventSlim();
        using var release=new System.Threading.ManualResetEventSlim();
        var writes=new SaveSlots(root,()=>{
            entered.Set();
            if(!release.Wait(TimeSpan.FromSeconds(15)))throw new IOException("blocked storage");
            return ++instant;
        });
        var task=writes.QueueAutosave(ReadEnvelope(1),map);
        try{
            Require(entered.Wait(TimeSpan.FromSeconds(15))&&!task.IsCompleted,"autosave ran inline");
        }finally{release.Set();}
        var next=writes.QueueAutosave(ReadEnvelope(2),map);
        Require(writes.Load("auto-2",null).Serialize()==ReadEnvelope(2).Serialize(),"latest autosave");
        Require(writes.Load("auto-1",null).Serialize()==ReadEnvelope(1).Serialize(),"ordered snapshots");
        Require(task.Result==null&&next.Result==null,"background write failed");
        writes.Delete("auto-1");
        writes.Delete("auto-2");
        var broken=new SaveSlots(root,()=>throw new IOException("storage unavailable"));
        var failed=broken.QueueAutosave(ReadEnvelope(1),map);
        Require(broken.List().Count==0&&failed.Result=="Autosave failed. storage unavailable","autosave failure feedback");
    }
}
