# NativeBudgetDesk.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeBudgetDesk.cs`
- JavaScript reference: `core/ai/treasury.js`
- Model: claude-opus-5-5 (high effort); 22513 tokens in, 11647 out, about $0.32
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## 1. Changes

Ranked largest to smallest expected gain. All speedups are estimates and **unmeasured**.

1. **`Orders`: build the nine constant `JArray`s once and deep-clone them per call** (allocations / hot path). Applies to commands, stance with its five nested rows, minimum, aiMin, maximum, taxIds, lineIds, levels, tariffs and the default clout. Each call no longer builds `params object[]` arrays, boxes each value or runs type detection for about 75 `JValue`s. `DeepClone` keeps the same boxed CLR value types, so the tokens are the same int/double values. Expect about 1.5–2× on payload construction in `Orders`, but only a few percent of the whole call, because `BudgetDesk.Run` probably dominates.
2. **`Subsidies`: remove per-iteration allocations and redundant work** (allocations / hot path):
   - drops the `new[]{true,false}` array allocated for every good;
   - drops the `field+"Wk"` string concatenation done twice per good;
   - fetches `w.Data["goods"]["rows"]` lazily once instead of three dictionary lookups per row;
   - replaces the per-`m` index multiply with an incremental stride.
   The summation order is unchanged. Expect about 1.2–1.5× on `Subsidies` apart from the `Get` calls themselves.
3. **`Lookup("adopt")`: hoist `Scalar.Integer(w.State["dims"]["nStates"])` and `w.State["states"]` out of the loop** (hoisting invariants). The loop condition was re-parsing them on every iteration. That is 3 JSON lookups plus a conversion per state; expect about 1.3–2× on this observation.
4. **`Lookup("licences")` and `EnsureLevies`: replace LINQ `Where`/`Select` with plain loops** (allocations). This removes iterator and delegate allocations, while evaluation order and the clone-on-add behaviour stay the same. Expect about 1.2–1.5× on these paths.
5. **`Lookup("duties")`: static goods-id array, and the goods index hoisted out of the loop** (allocations / hoisting). This saves one array and 12 JSON lookups per call; small gain.
6. **`Track`: hoist `r["base"]`, `r["ok"]` and `p["total"]` out of their loops** (hoisting). Replace `Enumerable.Repeat(...).ToArray()` with a fill loop (allocations, init path only). Small gain; this runs at month end only.
7. **`Open` / `Knows`: look up `w.Data["techs"]` once instead of twice** (hoisting). `Knows(string)` keeps its signature. Small gain.
8. **`Lookup`: allocate `rows` only in the cases that use it** (allocations). Small gain.

## 2. Risks

- **None for this file's behaviour.** All values, the order of operations, the floating-point summation order, the `JObject` property order and the exception points are unchanged:
  - the lazy fetch of goods rows still throws only when the first row is added;
  - the hoisted goods index is first read at the same point as before.
- **Larger gain not taken (needs other files):**
  - `Subsidies` calls `Get(book,"year",…)` O(goods·2·count) times. `Lookup("adopt")` calls `Get` once per state. Each of these presumably re-resolves a string-keyed column.
  - A typed column accessor from the `Get`/`w.Column` helpers would let these loops index a `double[]` directly, which could be about 5–20× on those loops. The helpers' signatures and element types are not visible here, so I left that out.
  - Likewise, `BudgetDesk.Run` takes a `JObject`. Passing a typed struct would remove the JSON round-trip entirely, but that needs `BudgetDesk` to change.

## 3. Optimised file

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeTreasury
    {
        // Immutable templates; deep-cloned per use so BudgetDesk.Run can never mutate a shared instance.
        static readonly string[] BandKeys = { "S", "hi", "cash", "st" };
        static readonly string[] DutyGoodIds = { "sugar", "tea", "coffee", "tobacco", "liquor", "wine" };
        static readonly JArray CommandsT = new JArray("set_tax","set_tax_on","set_duty","set_spending","repay_now",
            "nudge","setTariff","startCampaign","setTariffLevel");
        static readonly JArray CloutDefaultT = new JArray(Enumerable.Repeat(.125,8));
        static readonly JArray StanceT = new JArray(new JArray(0,1,0,-1,-2,-1,0,0),new JArray(1,1,0,1,-2,1,0,0),
            new JArray(0,0,0,-1,-1,0,0,0),new JArray(-2,0,0,1,0,1,0,0),new JArray(-1,-1,0,2,0,1,0,0));
        static readonly JArray MinimumT = new JArray(0,0,0,0,0);
        static readonly JArray AiMinT = new JArray(.6,.55,0,0,0);
        static readonly JArray MaximumT = new JArray(1.5,1,.5,.2,0);
        static readonly JArray TaxIdsT = new JArray("head","land","duty","profit","income");
        static readonly JArray LineIdsT = new JArray("admin","education","health","police","subsidies","infra","state_works",
            "relief","works","interest","repay","food_guarantee","export_subsidy","politics","buyout",
            "bank_rescue","licences","embassies");
        static readonly JArray LevelsT = new JArray(0,.5,.5);
        static readonly JArray TariffsT = new JArray("tariff.free_trade_0","tariff.moderate_10","tariff.protectionist_25");

        const string TariffExp = "tariffExp", TariffImp = "tariffImp";
        const string TariffExpWk = "tariffExpWk", TariffImpWk = "tariffImpWk";

        static int[] FilledInts(int length, int value)
        {
            var arr = new int[length];
            for (int i = 0; i < arr.Length; i++) arr[i] = value;
            return arr;
        }

        JObject TaxInputs() => new JObject {
            ["week"]=week, ["on"]=Row(f,"on",5), ["rate"]=Row(f,"rate",5),
            ["upper"]=Get(f,"band",3*n+2), ["total"]=Row(f,"revTotal",6),
            ["base"]=Row(a,"taxBaseE",5), ["ok"]=Row(a,"taxBaseOk",5),
            ["other"]=Get(a,"otherE"), ["otherOk"]=Get(a,"otherOk") };

        void Track()
        {
            if(a["taxBaseE"] is not JObject basis || w.Column(basis).Length!=count*5)
            {
                a["taxBaseE"]=w.AddColumn(new double[count*5]);
                a["taxBaseOk"]=w.AddColumn(new byte[count*5]);
                a["otherE"]=w.AddColumn(new double[count]);
                a["otherOk"]=w.AddColumn(new byte[count]);
                a["taxSeen"]=w.AddColumn(new double[count*6]);
                a["taxSeenWeek"]=w.AddColumn(FilledInts(count,-1));
            }
            if(!date.MonthEnd) return;
            var p=TaxInputs();
            p["track"]=true;
            p["last"]=Get(a,"taxSeenWeek");
            p["seen"]=Row(a,"taxSeen",6);
            var r=BudgetDesk.Run(p);
            var rBase=r["base"];
            var rOk=r["ok"];
            int b5=5*n;
            for(int i=0;i<5;i++)
            {
                Set("taxBaseE",Scalar.Real(rBase[i]),b5+i);
                Set("taxBaseOk",Scalar.Integer(rOk[i]),b5+i);
            }
            Set("otherE",Scalar.Real(r["other"]));
            Set("otherOk",Scalar.Integer(r["otherOk"]));
            var total=p["total"];
            int b6=6*n;
            for(int i=0;i<6;i++) Set("taxSeen",Scalar.Real(total[i]),b6+i);
            Set("taxSeenWeek",week);
        }

        void Orders(JObject band)
        {
            var p=TaxInputs();
            for(int i=0;i<BandKeys.Length;i++) { string k=BandKeys[i]; p[k]=band[k]; }
            p["lag"]=d["lag"];
            p["commands"]=CommandsT.DeepClone();
            p["debt"]=Get(nations,"debt");
            p["output"]=Get(nations,"outputYear");
            p["revenue"]=Get(nations,"revenueYear");
            p["clout"]=politics?["clout"]!=null?Row(politics,"clout",8):CloutDefaultT.DeepClone();
            p["stance"]=StanceT.DeepClone();
            p["minimum"]=MinimumT.DeepClone();
            p["aiMin"]=AiMinT.DeepClone();
            p["maximum"]=MaximumT.DeepClone();
            p["upperMin"]=.05; p["upperMax"]=.2; p["dutyMin"]=0;
            p["taxIds"]=TaxIdsT.DeepClone();
            p["lastQ"]=Row(f,"lastQ",5);
            var next=new GameDate(week+1,Scalar.Integer(w.State["startYear"]));
            p["quarter"]=4*next.Year+next.Month/3;
            p["lastStep"]=Get(a,"lastStep"); p["lastTax"]=Get(a,"lastTax");
            p["lastNote"]=Get(a,"lastGuaranteeNote");
            p["surplus"]=Get(a,"surplusWeeks"); p["short"]=Get(a,"shortWeeks");
            p["campaign"]=At(politics?["campaign"],n) is JObject;
            p["cap"]=cap; p["forced"]=Flag(f,"forced");
            p["lineIds"]=LineIdsT.DeepClone();
            p["level"]=Row(f,"level",18);
            p["need"]=Row(f,"need",18);
            p["direct"]=mode=="unclaimed" || politics?["law"]==null;
            p["noTariff"]=mode=="auto";
            int leader=(int)Get(w.State["diplo"],"union",n,-1);
            p["member"]=leader>=0 && leader!=n;
            p["tariff"]=Get(nations,"tariffLevel");
            p["law"]=Get(politics,"law",21*n+1);
            p["lawGroup"]="tariff";
            p["levels"]=LevelsT.DeepClone();
            p["tariffs"]=TariffsT.DeepClone();
            while(true)
            {
                var r=BudgetDesk.Run(p);
                if(r["need"]!=null)
                {
                    string key=Scalar.Text(r["need"]);
                    p[key]=Lookup(key);
                    continue;
                }
                foreach(var e in r["effects"])
                {
                    if(Scalar.Text(e["cmd"]) is string cmd) Issue(cmd,(JObject)e["args"]);
                    if(Scalar.OptionalFlag(e["tax"])==true) Set("lastTax",week);
                    if(Scalar.OptionalFlag(e["note"])==true) Set("lastGuaranteeNote",week);
                    if(Scalar.Text(e["act"]) is string act) Reason(act,(JObject)e);
                    if(Scalar.OptionalFlag(e["step"])==true) Set("lastStep",week);
                    if(Scalar.OptionalFlag(e["reset"])==true) Set("surplusWeeks",0);
                }
                return;
            }
        }

        bool Knows(string id) => Knows(w.Data["techs"],id);

        bool Knows(JToken techs,string id)
        {
            int index=Scalar.OptionalInteger(techs?["index"]?[id])??-1;
            return index>=0 && Get(nations,"tech",n*((JArray)techs["rows"]).Count+index)==1;
        }

        bool Open(int tax)
        {
            var techs=w.Data["techs"];
            return techs!=null
                ? Knows(techs,tax==2?"T-28":tax==3?"T-36":"T-42")
                : Get(f,"testTech",n*5+tax,tax==2?1:0)==1;
        }

        JToken Lookup(string key)
        {
            switch(key)
            {
                case "bureau": return Bureau();
                case "duties":
                {
                    var rows=new JArray();
                    if(Get(f,"on",n*5+2)!=0 && Open(2))
                    {
                        var goodsIndex=w.Data["goods"]["index"];
                        int baseIdx=n*goods;
                        for(int i=0;i<DutyGoodIds.Length;i++)
                        {
                            string id=DutyGoodIds[i];
                            if(Scalar.OptionalInteger(goodsIndex[id]) is int g)
                                rows.Add(new JObject { ["id"]=id,["g"]=g,["rate"]=Get(f,"duty",baseIdx+g) });
                        }
                    }
                    return rows;
                }
                case "adopt":
                {
                    var rows=new JArray();
                    int nStates=Scalar.Integer(w.State["dims"]["nStates"]);
                    var states=w.State["states"];
                    for(int s=0;s<nStates;s++)
                        if(Get(states,"nation",s)==n) rows.Add(Get(f,"collect",s));
                    return new JObject { ["collect"]=rows,["profit"]=Open(3),["income"]=Open(4) };
                }
                case "licences":
                {
                    EnsureLevies();
                    var res=new JArray();
                    foreach(var x in f["nudges"])
                        if(Scalar.Integer(x["nation"])==n && Scalar.Text(x["kind"])=="licence")
                            res.Add(x["id"]);
                    return res;
                }
                case "campaignGate":
                    int step=(int)Get(politics,"law",21*n+1)-1;
                    return step>=0 && NativePolitics.RetryWeek(w,n,1,step)<=week+1 &&
                        NativePolitics.CampaignOpen(w,n,1,step)==null;
                case "subsidies": return Subsidies();
                default: throw new InvalidOperationException("Unknown budget observation "+key);
            }
        }

        void EnsureLevies()
        {
            bool Missing(JToken obj,string key,int size) => obj[key] is not JObject marker || w.Column(marker).Length!=size;
            if(Missing(f,"stamp",2*count))
            {
                var stamp=new double[2*count];
                for(int j=0;j<count;j++) stamp[2*j]=.01;
                f["stamp"]=w.AddColumn(stamp);
            }
            if(Missing(f,"stampQ",2*count)) f["stampQ"]=w.AddColumn(FilledInts(2*count,-1));
            if(Missing(f,"levyTotal",3*count)) f["levyTotal"]=w.AddColumn(new double[count*3]);
            if(Missing(f,"subsidyTotal",count)) f["subsidyTotal"]=w.AddColumn(new double[count]);
            f["nudges"]??=new JArray();
            f["nudgeId"]??=1;
            if(f.Remove("invited"))
            {
                var kept=new JArray();
                foreach(var x in f["nudges"])
                    if(Scalar.Text(x["kind"])!="invite") kept.Add(x);
                f["nudges"]=kept;
                if(politics?["mods"] is JArray mods)
                {
                    var keptMods=new JArray();
                    foreach(var m in mods)
                        if(Scalar.Text(m["code"])!="invite") keptMods.Add(m);
                    politics["mods"]=keptMods;
                }
            }
            if(Missing(w.State["flows"],"levyWeek",count)) w.State["flows"]["levyWeek"]=w.AddColumn(new double[count]);
        }

        JArray Subsidies()
        {
            var rows=new JArray();
            int law=(int)Get(nations,"tariffLevel");
            var book=(w.State["trade"] as JObject)?["book"];
            double par=Get(nations,"par");
            JToken goodsRows=null;
            int stride=count*goods;
            for(int g=0;g<goods;g++)
            {
                int index=n*goods+g;
                for(int pass=0;pass<2;pass++)
                {
                    bool export=pass==0;
                    string field=export?TariffExp:TariffImp;
                    double level=Get(nations,field,index);
                    if(level>=0) continue;
                    double change=Get(nations,export?TariffExpWk:TariffImpWk,index,-1000000);
                    if(change>-1000000 && week-change>1 && week-change<13) continue;
                    double part=(law==1 && !export?.2:.5)*(level==-1?.25:level==-2?.5:1);
                    double total=0;
                    if(export)
                    {
                        // ((m*count+n)*goods)+g
                        int idx=n*goods+g;
                        for(int m=0;m<count;m++,idx+=stride)
                            if(m!=n) total+=Get(book,"year",idx);
                    }
                    else
                    {
                        // ((n*count+m)*goods)+g
                        int idx=n*stride+g;
                        for(int m=0;m<count;m++,idx+=goods)
                            if(m!=n) total+=Get(book,"year",idx);
                    }
                    goodsRows??=w.Data["goods"]["rows"];
                    rows.Add(new JObject { ["good"]=goodsRows[g]["id"],
                        ["dir"]=export?"export":"import",["level"]=law==0?0:1,["part"]=part,
                        ["trade"]=total/(par==0?1:par) });
                }
            }
            return rows;
        }
    }
}
```