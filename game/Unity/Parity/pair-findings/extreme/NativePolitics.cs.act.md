# NativePolitics.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePolitics.cs`
- JavaScript reference: `core/stages/politics.js`
- Model: claude-opus-5-5 (high effort); 11986 tokens in, 7503 out, about $0.20
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Largest expected gain first. All estimates are unmeasured.

1. **Expiry pass at month end (allocations).** The `string[]` literal is now a `static readonly` field, and LINQ `Where` plus its closure is replaced by an indexed loop that `Add`s into a new `JArray`. `Add` follows the same parent-check-and-clone path as `new JArray(IEnumerable)`, so contents, item identity semantics and order are unchanged. Expected: about 1.2–1.5x on that loop. The deep cloning of kept items still dominates, and it is deliberately kept (see Risks).
2. **`ApplyLawEffects`, which runs twice a month (allocations and hot-path restructuring).**
   - The `params double[]` arrays allocated on every call (7 per call) are now `static readonly` tables.
   - The per-element `lg<0` test is hoisted, so there are two tight loops with a strided index instead of `n*21+lg`.
   - `Scalar.Integer(state["week"])` is hoisted out of the mods loop.
   - The `emigMult` column lookup is now done once instead of once per matching mod.
   - `mods` is walked by index when it is a `JArray`; any other token type falls back to `foreach`, which behaves the same.

   Expected: about 1.5–3x for this function.
3. **Week-output copy in `Run` (hot-path restructuring).** `pin["weekOutput"]` is fetched once instead of once per nation. Expected: about 1.5–2x on that loop.
4. **Law-mirror sync in `Run` (hoisting and allocations).**
   - `w.State["nations"]` is hoisted out of the loop.
   - The `defaults` array is now `static readonly`.
   - The "no marker" case is split into its own loop, so there is no per-element `values==null` test.

   Expected: about 1.2–1.5x on that loop.

Nothing here changes the algorithm. Most of the stage's cost is in the callees (`Clout`, `Groups`, `NativeMovements.*` and the rest), which live in other files.

## 2. Risks

- **None for the applied changes.** Evaluation order, exception behaviour and the clone-on-add semantics of `JArray`/`JObject` are all preserved.
  - Hoisting `week` and the `emigMult` column lookup is safe because both lookups have no side effects.
  - `Run` already reads `week` before calling `ApplyLawEffects`, so no new exception paths appear.
- **Not applied: filter the expiry arrays in place, or detach items before re-adding them.** This would avoid the deep clone of every surviving memory, mod and similar entry, likely a 3–10x gain on that pass. It is left out because it changes object identity: any code that holds a reference to the old array or its items would see different state. It needs an audit of the other `NativePolitics`, `NativeMovements` and `NativeDiplomacy` files first.
- **Not applied: `scratch["politicsBread"]=scratch["bread"]`.** This also deep-clones the token because it already has a parent. It is kept as-is for the same identity reason.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        static readonly double[] FxPrivateInvest={1,1,1,0};
        static readonly double[] FxStateBuild={.75,.25,.5,.9};
        static readonly double[] FxPrivatize={0,1,0,0};
        static readonly double[] FxSmokeWorks={1.03,1,.96};
        static readonly double[] FxConfSpeed={.75,.75,1,1.25};
        static readonly double[] FxLoanRate={1,.75,1,1};
        static readonly double[] FxNone=new double[0];
        static readonly int[] MirrorDefaults={1,0,2,2};
        static readonly string[] ExpireKeys={"memory","stanceMods","orgMods","orgMult","mods","unrestAdds","priceCap","cool","strikes"};

        static void ApplyLawEffects(NativeWorld w)
        {
            var state=w.State;var p=state["politics"];int count=Scalar.Integer(state["dims"]["nNations"]);
            if(!(state["lawFx"] is JObject))state["lawFx"]=new JObject();
            var fx=state["lawFx"];var laws=w.Column<byte>(p["law"]);
            void Apply(string key,int lg,double[] factors)
            {
                if(!(fx[key] is JObject)||w.Column(fx[key]).Length!=count)fx[key]=w.AddColumn(new double[count]);
                var values=w.Column<double>(fx[key]);
                if(lg<0)
                {
                    for(int n=0;n<count;n++)values[n]=1;
                }
                else
                {
                    for(int n=0,i=lg;n<count;n++,i+=21)values[n]=factors[laws[i]];
                }
            }
            Apply("privateInvest",0,FxPrivateInvest);
            Apply("stateBuild",0,FxStateBuild);
            Apply("privatize",0,FxPrivatize);
            Apply("smokeWorks",12,FxSmokeWorks);
            Apply("confSpeed",10,FxConfSpeed);
            Apply("loanRate",0,FxLoanRate);
            Apply("emigMult",-1,FxNone);
            var emig=w.Column<double>(fx["emigMult"]);
            int week=Scalar.Integer(state["week"]);
            var modsToken=p["mods"];
            if(modsToken is JArray mods)
            {
                for(int i=0,c=mods.Count;i<c;i++)
                {
                    var m=mods[i];
                    if(Scalar.Text(m["field"])=="emigMult"&&Scalar.Integer(m["until"])>week)
                        emig[Scalar.Integer(m["nation"])]*=Scalar.Real(m["mult"]);
                }
            }
            else
            {
                foreach(var m in modsToken)
                    if(Scalar.Text(m["field"])=="emigMult"&&Scalar.Integer(m["until"])>week)
                        emig[Scalar.Integer(m["nation"])]*=Scalar.Real(m["mult"]);
            }
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["politics"] is JObject p))return;
            int week=Scalar.Integer(w.State["week"]),count=Scalar.Integer(w.State["dims"]["nNations"]);
            int month=new GameDate(week).Month,weeks=month%3==2?5:4;
            var pin=w.LiveAccounts?new GroupContext(w).Inputs(true):Gather(w);
            scratch["politicsPin"]=pin;
            var output=w.Column<double>(p["weekOutput"]);
            var pinOutput=pin["weekOutput"];
            for(int n=0;n<count;n++)output[n]=Scalar.Real(pinOutput[n]);
            NativeDiplomacy.Run(w,reasons,scratch,weeks);
            NativeDiplomacy.BlocMonth(w,reasons,scratch,weeks);
            NativeDiplomacy.UpdateRanks(w);
            var laws=w.Column<byte>(p["law"]);
            var nations=w.State["nations"];
            for(int lg=0;lg<4;lg++)
            {
                var marker=nations[MirrorFields[lg]];
                int def=MirrorDefaults[lg];
                if(marker is JObject)
                {
                    var values=w.Column(marker);
                    for(int n=0,i=lg;n<count;n++,i+=21)
                    {
                        int value=NativeWorld.IntegerAt(values, n);
                        laws[i]=(byte)(value<0?def:value);
                    }
                }
                else
                {
                    byte b=(byte)def;
                    for(int n=0,i=lg;n<count;n++,i+=21)laws[i]=b;
                }
            }
            p["syncWeek"]=week;
            Clout(w,reasons,scratch);
            if((Scalar.OptionalInteger(p["lawPM"])??0)==0)
            {
                ApplyMethods(w,reasons,scratch,0,count);
                p["lawPM"]=1;
            }
            NativeBlocs.PrincipleMethods(w,reasons,scratch);
            if(month==11)
            {
                Yearly(w,reasons,scratch);
                Leaders(w,reasons,scratch,false);
                RefreshGovernment(w);
            }
            NativeMovements.Bread(w,reasons,scratch);
            scratch["politicsBread"]=scratch["bread"];
            Windows(w,reasons,scratch);
            Groups(w,reasons,scratch);
            NativeMovements.Run(w,reasons,scratch);
            ApplyLawEffects(w);
            NativeMovements.Unrest(w,reasons,scratch);
            Events(w,reasons,scratch);
            if((Scalar.OptionalInteger(p["eventsOff"])??1)!=1)NativeMovements.Revolutions(w,reasons,scratch);
            Campaigns(w,reasons,scratch);
            ApplyLawEffects(w);
            NativeMovements.ComposeOut(w);
            for(int k=0;k<ExpireKeys.Length;k++)
            {
                string key=ExpireKeys[k];
                var src=p[key] as JArray;
                var kept=new JArray();
                if(src!=null)
                {
                    for(int i=0,c=src.Count;i<c;i++)
                    {
                        var x=src[i];
                        if(Scalar.OptionalInteger(x["until"])>week)kept.Add(x);
                    }
                }
                p[key]=kept;
            }
            History(w,reasons,scratch);
        }
    }
}
```