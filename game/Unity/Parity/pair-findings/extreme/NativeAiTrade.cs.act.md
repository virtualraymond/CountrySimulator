# NativeAiTrade.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeAiTrade.cs`
- JavaScript reference: `core/ai/trade.js`
- Model: claude-opus-5-5 (high effort); 16880 tokens in, 30497 out, about $0.68
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All estimates are unmeasured.

1. **Per-building output-good cache.** *Caching / data layout.* `tables.Find("buildings",type)` → `["output"]` → `goods.IndexOf` used to run for every building on every call. It is now cached per building type in `HostIndex` (`OutputGood`). The method-based path (`methods[m].outputs[0].good` → `IndexOf`) is cached per method id (`MethodGood`). The recipes path is unchanged. Expected 2–4x on the building loop, which is the largest per-call loop.
2. **Archetype-weight cache.** *Caching / hot path.* The weight test (`weights[type] ?? weights[alias] ?? 1 > 1`) is cached per (arch, type) in `HostIndex.Heavy`. It is still evaluated only when `profit<0`, as before, and the alias `switch` now runs only on a cache miss. Expected 1.3–2x on the building loop for loss-making buildings.
3. **JToken lookups hoisted out of per-good and per-state loops.** *Hot path.* This covers `ReviewCost`, review `levels` (four `nat[...]` fields, `a.tw.loss`/`a.tw.floor`, and `Scalar.Integer(s["week"])` evaluated once), the watch states loop (`a.gw.low/ok`, `hhFill`, `politics.unrest`, the last previously looked up twice per state), and the `famine`, `relations` and `output` loops. Tokens that could throw on malformed state are fetched lazily, at exactly the point the original first fetched them, so exception order is unchanged. Expected 1.2–2x on those loops.
4. **LINQ, closures and throwaway containers removed.** *Allocations.* Affected: the exceptions `Where/Select/ToHashSet` (no set or empty `JArray` is allocated when there are no exceptions), the `Enumerable.Range(...).Select(...)` builders for `output`, `relations` and `blocked`, and `food.Contains(1)`, which is now `Array.IndexOf`. Expected 1.1–1.3x on the review branch.
5. **Result write-back.** *Hot path.* `w.Column<short>(a["gw"]["low"/"ok"])` and the `a["gw"]` lookups were evaluated twice per result row. The column is now fetched once, lazily on the first row, in the same evaluation order. Expected small gain (about 1.1x on watch post-processing).
6. **`Blocked` local function.** *Hot path.* The bloc `market_unification` test is now evaluated lazily once rather than per nation, and `tables["nations"]` is hoisted. Membership is still checked per nation with the original short-circuiting `Values<int>().Contains`. Expected minor gain.

## Risks

- **Cache lifetime (changes 1–2):** these caches assume `w.Data` (tables and `aiTuning.weights`) does not change while the `scratch` annotation lives. `HostIndex` already relies on this for `Food`, `Services` and `Expensive`. A null building type or null arch bypasses the cache and is computed exactly as before.
- **Not done (needs other files):** two larger wins were left out.
  - Passing states and levels to `TradeDesk.Run` as typed arrays through `TradeDesk.Inputs` instead of nested `JArray`s.
  - Replacing `Value(w,token,i)` with direct typed column reads.

  Both require changing `TradeDesk` and knowing the semantics of `Value`/`Column`.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        static readonly string[] Counters={"ceil","below","floor","loss","banWeeks","banCool"};
        const int NoOutput=int.MinValue;

        // AI enqueues orders for a later opening. Host states and building
        // locations stay fixed for the duration of this schedule.
        internal sealed class HostIndex
        {
            internal readonly List<JObject>[] Firms;
            internal readonly List<int>[] States;
            internal readonly int[] Owner,Food,Services;
            internal readonly double[] Expensive;
            // Data-derived caches (tables / aiTuning are fixed for the schedule, like Food / Expensive above).
            internal readonly Dictionary<string,int> OutputGood=new Dictionary<string,int>();
            internal readonly Dictionary<int,int> MethodGood=new Dictionary<int,int>();
            internal readonly Dictionary<string,Dictionary<string,bool>> Heavy=new Dictionary<string,Dictionary<string,bool>>();
            double[] ports;
            internal double[] Ports(NativeWorld world) => ports??=NativeRoutes.Ports(world);
            internal Dictionary<string,bool> HeavyFor(string arch)
            {
                if(!Heavy.TryGetValue(arch,out var map)) { map=new Dictionary<string,bool>(); Heavy[arch]=map; }
                return map;
            }
            internal HostIndex(NativeWorld w,GameTables t)
            {
                Owner=w.Column<int>(w.State["states"]["nation"]);
                int count=t["nations"].Count, goods=t["goods"].Count;
                Firms=new List<JObject>[count]; States=new List<int>[count];
                for(int n=0;n<count;n++) { Firms[n]=new List<JObject>(); States[n]=new List<int>(); }
                for(int s=0;s<Owner.Length;s++) if((uint)Owner[s]<(uint)count) States[Owner[s]].Add(s);
                foreach(JObject b in w.State["buildings"])
                {
                    int n=Owner[BuildingMetrics.StateOf(b)];
                    if((uint)n<(uint)count) Firms[n].Add(b);
                }
                Food=new int[goods]; Services=new int[goods]; Expensive=new double[goods];
                for(int g=0;g<goods;g++)
                {
                    var row=t["goods"][g];
                    Food[g]=Scalar.Text(row["category"])=="staple" ? 1 : 0;
                    Services[g]=MarketOrder.ServiceSlot(t,g) ? 1 : 0;
                    Expensive[g]=1.3*(Scalar.OptionalReal(row["basePrice"]) ?? 1);
                }
            }
        }

        internal static HostIndex Hosts(NativeWorld w,JObject scratch)
        {
            var index=scratch.Annotation<HostIndex>();
            if(index==null)
            {
                index=new HostIndex(w,NativeData.Tables(w.Data));
                scratch.AddAnnotation(index);
            }
            return index;
        }

        static double WeightOf(JToken weights,string type)
        {
            string alias=type switch { "mill"=>"garment","plantation"=>"cottonp","ironworks"=>"steelworks","wagons"=>"wagonyard",_=>type };
            return Scalar.OptionalReal(weights?[type]) ?? Scalar.OptionalReal(weights?[alias]) ?? 1;
        }

        static int ReviewCost(NativeWorld w,int n,JObject d)
        {
            var s=w.State;
            var a=s["ai"];
            var nations=s["nations"];
            var goods=(JArray)w.Data["goods"]["rows"];
            string id=Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
            int count=0;
            HashSet<string> except=null;
            if(s["trade"]?["exceptions"] is JArray list)
                foreach(var e in list)
                    if(Scalar.Text(e["nation"])==id) (except??=new HashSet<string>()).Add(Scalar.Text(e["good"]));
            int ng=goods.Count;
            JToken impT=null,expT=null,lossT=null,floorT=null;
            bool lossSet=false,floorSet=false;
            for(int g=0;g<ng;g++)
            {
                int i=n*ng+g;
                if(g==0) impT=nations["tariffImp"];
                var imp=Value(w,impT,i);
                if(g==0) expT=nations["tariffExp"];
                var exp=Value(w,expT,i);
                if(imp>1 || imp<0 || exp>1 || exp<0) { count++; continue; }
                string gid=Scalar.Text(goods[g]["id"]);
                if(except!=null && except.Contains(gid)) { count++; continue; }
                if(!lossSet) { lossT=a["tw"]["loss"]; lossSet=true; }
                if(Value(w,lossT,i)>=13) { count++; continue; }
                if(!floorSet) { floorT=a["tw"]["floor"]; floorSet=true; }
                if(Value(w,floorT,i)>=8) count++;
            }
            return Math.Max(1,Math.Min(count,Scalar.Integer(d["K"])))+(s["diplo"] is JObject?Scalar.Integer(s["dims"]["nNations"]):0)+7;
        }

        static int Trade(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d,bool watch)
        {
            var tables=NativeData.Tables(w.Data);
            var s=w.State;
            var a=s["ai"];
            var nat=s["nations"];
            var dip=s["diplo"] as JObject;
            var markets=s["markets"];
            int ng=tables["goods"].Count, nn=tables["nations"].Count, ns=tables["states"].Count;
            string id=Scalar.Text(tables["nations"][n]["id"]);
            var p=new JObject { ["watch"]=watch, ["n"]=n, ["week"]=s["week"],
                ["cancels"]=scratch["aiCancels"] ?? new JArray(), ["overrides"]=new JArray(),
                ["override"]=true, ["tariff"]=true, ["truce"]=true };
            if(s["trade"]?["overrides"] is JArray overrides)
            {
                var pOverrides=(JArray)p["overrides"];
                for(int i=0;i<overrides.Count;i++) if(Scalar.Text(overrides[i]["nation"])==id)
                {
                    var o=(JObject)overrides[i].DeepClone();
                    o["index"]=i;
                    pOverrides.Add(o);
                }
            }
            var weightsRoot=w.Data["aiTuning"]["weights"];
            string arch=Scalar.Text(d["arch"]);
            var weights=weightsRoot[arch];
            var index=Hosts(w,scratch);
            var input=new TradeDesk.Inputs { Losses=new double[ng], Home=new bool[ng], Expensive=index.Expensive };
            p.AddAnnotation(input);
            var recipes=scratch.Annotation<Recipes>();
            if(recipes==null) { recipes=Recipes.Shared(tables); scratch.AddAnnotation(recipes); }
            Dictionary<string,bool> heavy=null;
            var firms=index.Firms[n];
            for(int f=0;f<firms.Count;f++)
            {
                var b=firms[f];
                string type=BuildingMetrics.KindOf(b);
                double profit=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit) ?? 0;
                bool weighted=false;
                if(profit<0)
                {
                    if(type!=null && arch!=null)
                    {
                        heavy??=index.HeavyFor(arch);
                        if(!heavy.TryGetValue(type,out weighted))
                        {
                            weighted=WeightOf(weights,type)>1;
                            heavy[type]=weighted;
                        }
                    }
                    else weighted=WeightOf(weights,type)>1;
                }
                bool closed=Scalar.OptionalFlag(b["closed"]) ?? false;
                if(!weighted && (watch || closed)) continue;
                int g=-1;
                int og;
                if(type==null || !index.OutputGood.TryGetValue(type,out og))
                {
                    string output=Scalar.Text(tables.Find("buildings",type)?["output"]);
                    og=output!=null ? tables["goods"].IndexOf(output) : NoOutput;
                    if(type!=null) index.OutputGood[type]=og;
                }
                if(og!=NoOutput) g=og;
                else if(b["method"]?.Type==JTokenType.Integer)
                {
                    int m=Scalar.Integer(b["method"]);
                    if(!index.MethodGood.TryGetValue(m,out g))
                    {
                        g=-1;
                        var outputs=tables["methods"][m]["outputs"] as JArray;
                        if(outputs?.Count>0 && outputs[0]["good"]!=null) g=tables["goods"].IndexOf(Scalar.Text(outputs[0]["good"]));
                        index.MethodGood[m]=g;
                    }
                }
                else
                {
                    var outputs=recipes.ForBuilding(b).Outputs;
                    if(outputs.Length>0 && !outputs[0].IsService) g=outputs[0].Index;
                }
                if(g>=0)
                {
                    if(weighted) input.Losses[g]+=-profit*52;
                    if(!closed) input.Home[g]=true;
                }
            }
            if(watch)
            {
                var food=index.Food;
                int staple=Scalar.OptionalInteger(s["households"]?["staple"]) ?? -1;
                if(Array.IndexOf(food,1)<0)
                {
                    int g=staple>=0?staple:tables["goods"].IndexOf("grain");
                    if(g>=0) food[g]=1;
                }
                if(staple<0) staple=Array.IndexOf(food,1);
                p["food"]=new JArray(food);
                p["services"]=new JArray(index.Services);
                p["lag"]=d["lag"];
                p["staple"]=staple;
                int cap=tables["states"].IndexOf(Scalar.Text(tables["nations"][n]["capital"]) ?? "");
                if(cap<0 || index.Owner[cap]!=n) cap=-1;
                var states=new JArray();
                JToken gwLow=null,gwOk=null,hhFill=null,unrest=null;
                bool first=true;
                foreach(int i in index.States[n])
                {
                    if(cap<0) cap=i;
                    if(first) gwLow=a["gw"]["low"];
                    var low=Value(w,gwLow,i);
                    if(first) gwOk=a["gw"]["ok"];
                    var ok=Value(w,gwOk,i);
                    if(first && staple>=0) hhFill=markets["hhFill"];
                    var fill=staple<0?0:Value(w,hhFill,i*ng+staple);
                    if(first) unrest=s["politics"]?["unrest"];
                    var u=unrest==null ? (double?)null : Value(w,unrest,i);
                    first=false;
                    states.Add(new JArray(i,low,ok,fill,u));
                }
                p["capital"]=cap;
                p["states"]=states;
                input.Bands=w.Column(markets["band"]);
                input.Price=w.Column<double>(markets["price"]);
                input.Counters=new int[Counters.Length][];
                int baseK=n*ng;
                for(int k=0;k<Counters.Length;k++)
                {
                    var column=w.Column<short>(a["tw"][Counters[k]]);
                    var dest=input.Counters[k]=new int[ng];
                    for(int g=0;g<ng;g++) dest[g]=column[baseK+g];
                }
            }
            else
            {
                p["limit"]=d["K"];
                p["reacts"]=Scalar.OptionalFlag(d["reacts"]) ?? false;
                int law=(int)Value(w,nat["tariffLevel"],n);
                p["law"]=law;
                p["imp"]=p["exp"]=law==0?0:1;
                var exceptions=new JArray();
                if(s["trade"]?["exceptions"] is JArray ex)
                    foreach(var e in ex) if(Scalar.Text(e["nation"])==id) exceptions.Add(e["good"]);
                p["exceptions"]=exceptions;
                p["aimed"]=a["aimed"];
                p["embargoes"]=a["embargoes"];
                var outYear=nat["outputYear"];
                var outputArr=new JArray();
                for(int i=0;i<nn;i++) outputArr.Add(Value(w,outYear,i));
                p["output"]=outputArr;
                p["isAI"]=Values(w,a["isAI"]);
                p["player"]=s["setup"]?["player"] ?? -1;
                p["hegemon"]=dip?["hegemon"] ?? -1;
                double par=Value(w,nat["par"],n);
                p["par"]=par==0?1:par;
                p["revenue"]=Value(w,nat["revenueYear"],n);
                p["subsidy"]=Value(w,nat["subsidyWeek"],n);
                p["band"]=Value(w,a["bandS"],n);
                if(s["trade"]?["book"]?["year"] is JObject marker)
                {
                    input.Year=w.Column<double>(marker);
                }
                var impLv=nat["tariffImp"];
                var expLv=nat["tariffExp"];
                var impWk=nat["tariffImpWk"];
                var expWk=nat["tariffExpWk"];
                int week=0; bool weekSet=false;
                double Level(JToken tok,int i)=>tok==null?(law==0?0:1):Value(w,tok,i);
                bool Locked(JToken tok,int i)
                {
                    if(tok==null) return false;
                    if(!weekSet) { week=Scalar.Integer(s["week"]); weekSet=true; }
                    int age=week-(int)Value(w,tok,i);
                    return age>1 && age<13;
                }
                var levels=new JArray();
                JToken twLoss=null,twFloor=null;
                for(int g=0;g<ng;g++)
                {
                    int i=n*ng+g;
                    double li=Level(impLv,i);
                    double le=Level(expLv,i);
                    bool ki=Locked(impWk,i);
                    bool ke=Locked(expWk,i);
                    if(g==0) twLoss=a["tw"]["loss"];
                    var vl=Value(w,twLoss,i);
                    if(g==0) twFloor=a["tw"]["floor"];
                    var vf=Value(w,twFloor,i);
                    levels.Add(new JArray(li,le,ki,ke,vl,vf));
                }
                p["levels"]=levels;
                if(dip!=null)
                {
                    var famine=new bool[nn];
                    if(Scalar.OptionalFlag(s["pop"]?["on"])==true)
                    {
                        var famState=s["pop"]["famState"];
                        for(int i=0;i<ns;i++)
                            if(Value(w,famState,i)>0) famine[index.Owner[i]]=true;
                    }
                    p["famine"]=new JArray(famine);
                    var rel=dip["rel"];
                    var relations=new JArray();
                    for(int m=0;m<nn;m++) relations.Add(Value(w,rel,n*nn+m));
                    p["relations"]=relations;
                    int leader=dip["union"]==null?-1:(int)Value(w,dip["union"],n);
                    var bloc=leader<0?null:dip["blocs"].FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
                    var nationRows=tables["nations"];
                    int unify=0; // 0 unknown, 1 unified, 2 not
                    bool Blocked(int m)
                    {
                        if(m==n || Scalar.OptionalFlag(nationRows[m]["playable"])==false ||
                            Scalar.Text(nationRows[m]["id"])=="unclaimed") return true;
                        if(unify==0) unify=Scalar.OptionalInteger(bloc?["principles"]?["market_unification"])>0 ? 1 : 2;
                        return unify==1 && bloc["members"].Values<int>().Contains(m);
                    }
                    var blocked=new JArray();
                    for(int m=0;m<nn;m++) blocked.Add(Blocked(m));
                    p["blocked"]=blocked;
                    p["wars"]=new JArray(dip["wars"].Where(x=>Scalar.Integer(x["a"])==n || Scalar.Integer(x["b"])==n));
                    p["points"]=new JArray(dip["warPts"].Where(x=>Scalar.Integer(x["importer"])==n || Scalar.Integer(x["exporter"])==n));
                }
            }
            var result=TradeDesk.Run(p,tables);
            if(watch)
            {
                int baseK=n*ng;
                for(int i=0;i<Counters.Length;i++)
                {
                    var column=w.Column<short>(a["tw"][Counters[i]]);
                    var src=input.Counters[i];
                    for(int g=0;g<ng;g++) column[baseK+g]=(short)src[g];
                }
                short[] lowCol=null, okCol=null;
                foreach(var row in result["states"])
                {
                    (lowCol??=w.Column<short>(a["gw"]["low"]))[Scalar.Integer(row[0])]=(short)row[1];
                    (okCol??=w.Column<short>(a["gw"]["ok"]))[Scalar.Integer(row[0])]=(short)row[2];
                }
            }
            else { a["aimed"]=result["aimed"]; a["embargoes"]=result["embargoes"]; }
            if(result["cancels"].HasValues) scratch["aiCancels"]=result["cancels"];
            foreach(var cmd in result["commands"])
                if(Issue(w,n,Scalar.Text(cmd["kind"]),(JObject)cmd["args"]) && Scalar.Text(cmd["act"])!=null)
                    Reason(w,reasons,n,"trade",Scalar.Text(cmd["act"]),(JObject)cmd["reason"]);
            return Scalar.Integer(result["units"]);
        }
    }
}
```