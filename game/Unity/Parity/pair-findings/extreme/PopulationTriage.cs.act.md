# PopulationTriage.cs (act)

- C# file: `Unity/Assets/Simulation/Native/PopulationTriage.cs`
- JavaScript reference: `worker/famine.js`
- Model: claude-opus-5-5 (high effort); 24181 tokens in, 44112 out, about $0.98
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All estimates are unmeasured.

1. **Cached column readers for `V()`** (data layout / caching).
   - Before: every `V(section,key,i)` did two string-keyed `JObject` lookups and then `w.Column(marker)` again. It runs about five times per (state, profession) in `Owner` and the per-profession loop of `State`.
   - After: each `(section,key)` resolves once to a `Func<int,double,double>` that holds the column. The hot columns (`heads`, `fE`, `foodFill`, `wp`, `startAges`, `nation`) also get dedicated fields, so there is no dictionary lookup at all.
   - Estimated 5–20× on the per-state scan, depending on what `Column` costs.
2. **Per-state building index and per-src / per-dst route indexes** (algorithmic complexity).
   - Before: `PerLevel`, `Farms`, the `sent` filter and the `into` filter scanned every building or route for each listed state, with a JToken conversion each time: O(states × B) and O(states × R).
   - After: the indexes are built lazily, in source order, so each state only visits its own bucket.
   - Estimated 10–100× on those paths in large worlds.
3. **`Package` constants cached** (hoisting / data layout).
   - These values were re-read and re-converted from JTokens on every call: `nN`, `packages[...]`, per-profession `PW` and `PART`, `HPS`, the `Bq·mult·gate·RU·12/52` product, and the pop-on/`pop.n` column check (which called `Column` twice per call).
   - They are now cached lazily, in the original order.
   - The product is cached with the same left-to-right association, so `tail*dc` is bit-identical.
   - Estimated 3–8× for `Package`.
4. **`Build` candidate cache per building type** (caching).
   - The original cached the plan but redid the investor dictionary, `IndexOf`, `BuildingViews.Room` and a three-key LINQ sort on every call. `Build` is called one to three times per listed state.
   - Now the candidates (row, index, room, investor return) are computed once per type.
   - The pick is a single stable max-scan with the same comparers (`bool` / `double` `CompareTo`, first wins on ties).
   - Estimated 3–10× per `Build` after the first call.
5. **`Output` / `PerLevel` without LINQ, and the default-recipe output cached per (type, index, service)** (allocations).
   - This removes a closure, an enumerator and a fresh `JObject` per call.
   - Estimated 2–4× on those calls.
6. **`Trade` and `Freight` cleanup** (allocations / hoisting).
   - `Fill(r)` is evaluated once per low route instead of three times.
   - The `Distinct`/`Concat`/`Select` chain is now a lazy loop with a `HashSet`, still stopping at the first hit.
   - `Freight`'s `OrderByDescending` is now a stable four-element insertion sort.
   - `sites`, `fiscal.queue` and `nations.storeOrders` are parsed once instead of on every call.
   - Estimated 1.5–3× on those branches.
7. **`Farms`, `Guarantee`, `out` sums and the final sort without LINQ** (allocations).
   - These are plain loops with the same summation order.
   - The final sort is an index sort with an index tiebreak, which gives exactly the order of a stable `OrderByDescending`.
   - Estimated 1.2–2× on those spots.
8. **`t["states"].Count` hoisted out of the `Read` loop condition** (hoisting). Small gain.

`Cmd`'s `JObject.FromObject` was left as it is. Hand-building those objects could differ if `JsonConvert.DefaultSettings` is customised, and `Cmd` only runs for the few rows that are actually listed.

## Risks

- **Caching assumes nothing changes during `Read`.** Changes 1, 4 and 5 assume that `w.Column`, `BuildingViews.Room`, `BuildingViews.Plan` and `recipes.ForBuilding` are pure and that nothing mutates the world while `Read` runs. That matches the read-only contract; if it ever stops holding, results could differ.
- **Malformed data may throw a different exception.** Change 2 converts `state`/`src`/`dst` for all items at first use, in the same order as the original scans. Change 4 computes the room for every candidate up front. On malformed data, the exception that gets thrown may be a different one (or come from a different item) than before. Valid data gives identical results.
- **Existing C# differences from `famine.js` are kept unchanged.** This is an optimisation pass, so fixing them is out of scope. Examples:
  - the hunger threshold `fE<.4` versus the reference's `starvation()` level;
  - the B3 condition `qty>=0` versus `!open`;
  - `Build`'s pick order and its `levels` using `mod`;
  - `fedThen` always `null`;
  - the C# `Num` returns a string.

  Aligning these with the reference would need a separate behavioural change, and may need other files updated.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Read-only counterpart of the worker's weekly famine card. Keep the first
    // matching cause and the ordering of executable orders within each cause.
    public sealed class PopulationTriage
    {
        readonly NativeWorld w;
        readonly int me, g, P, G, staple, nS;
        readonly GameTables t;
        readonly Recipes recipes;
        readonly Dictionary<string,double[]> hh;
        readonly JObject world;
        readonly JToken lp,needs;
        readonly JToken lpPW,lpPART,lpHPS,lpRU,nNTok,pkgTok,bqTok,multTok,gateTok;
        readonly string good,food,type,typeName,nation;
        readonly JObject[] routes,overrides,buildings;
        readonly List<JObject> rows=new List<JObject>();
        int s;
        string sid,name;
        double levels;
        JObject row;

        // ---- caches (world is read-only for the whole Read)
        readonly Dictionary<(string,string),Func<int,double,double>> cols=new Dictionary<(string,string),Func<int,double,double>>();
        Func<int,double,double> colHeads,colFE,colFood,colWp,colStartAges,colNation;
        readonly Dictionary<(string,int,bool),double> defaults=new Dictionary<(string,int,bool),double>();
        readonly Dictionary<string,Cand[]> plans=new Dictionary<string,Cand[]>();
        Dictionary<int,List<int>> byState,bySrc,byDst;
        JObject[] sites,queue,storeOrders;
        static readonly List<int> None=new List<int>();
        static readonly string[] Service={"haulage","railfreight","shipping","port"};
        static readonly string[] Builds={"wagonyard","railway","port","port"};

        // Package caches
        int popMode; Func<int,double,double> popN;
        bool popOnKnown,popOnVal;
        double[] pwV,partV,tailV; bool[] pwHas,partHas,tailHas;
        bool hpsHas,countHas,pkgHas; double hpsV,pkgV; int countV;

        struct Cand { public JObject x; public int i; public double room,ret; }

        public static JArray Read(NativeWorld w,int n,Dictionary<string,double[]> purchases)
        {
            if(n<0 || !((w.State["households"] as JObject)?["heads"] is JObject)) return new JArray();
            var view=new PopulationTriage(w,n,purchases);
            if(view.g>=0 && view.staple>=0)
            {
                int count=view.nS;
                for(int i=0;i<count;i++)
                    if(view.Owner(i)==n) view.State(i);
            }
            return view.Sorted();
        }

        PopulationTriage(NativeWorld worldState,int n,Dictionary<string,double[]> purchases)
        {
            w=worldState; world=w.State; me=n;
            t=NativeData.Tables(w.Data); recipes=Recipes.Shared(t);
            lp=w.Data["labourParams"]; needs=lp["needs"];
            P=(int)lp["nP"]; G=t["goods"].Count; staple=(int)needs["staple"];
            lpPW=lp["PW"]; lpPART=lp["PART"]; lpHPS=lp["HPS"]; lpRU=lp["RU_GOOD"];
            nNTok=needs["nN"]; pkgTok=needs["packages"]; bqTok=needs["Bq"]; multTok=needs["mult"]; gateTok=needs["gate"];
            g=(int)w.Data["stapleGood"];
            if(g<0 || staple<0) return;
            nation=(string)t["nations"][me]["id"]; good=(string)t["goods"][g]["id"];
            food=Name(t["goods"][g]); type=(string)w.Data["stapleBuildings"][g];
            typeName=(string)t.Find("buildings",type)?["name"]??type;
            if(purchases!=null && purchases.TryGetValue("stapleShort",out var a) && a.Length==t["states"].Count) hh=purchases;
            routes=Objects(NativeWorld.RouteView((world["trade"] as JObject)?["routes"]));
            overrides=Objects((world["trade"] as JObject)?["overrides"]);
            buildings=Objects(world["buildings"]);
            nS=t["states"].Count;
        }

        JArray Sorted()
        {
            int n=rows.Count;
            var key=new double[n]; var idx=new int[n];
            for(int i=0;i<n;i++) { key[i]=(double)rows[i]["hungry"]; idx[i]=i; }
            Array.Sort(idx,(a,b)=>{ int c=key[b].CompareTo(key[a]); return c!=0?c:a.CompareTo(b); });
            var res=new JArray();
            for(int i=0;i<n;i++) res.Add(rows[idx[i]]);
            return res;
        }

        static JObject[] Objects(JToken a)=>(a as JArray)?.OfType<JObject>().ToArray()??Array.Empty<JObject>();
        static string Name(JToken r)=>(string)r["name"]??(string)r["id"];
        static bool Flag(JToken x)=>x!=null && x.Type!=JTokenType.Null && (x.Type==JTokenType.String?!string.IsNullOrEmpty((string)x):(bool)x);
        static double Round(double x)=>Math.Floor(x+.5);
        static string Number(double x)=>x.ToString("R",CultureInfo.InvariantCulture);
        static string Num(double x)=>Number(x>=100?Round(x):Round(x*10)/10);
        static string Pct(double x)=>Number(Round(100*x))+"%";
        static string Money(double x)=>Round(x).ToString("N0",CultureInfo.InvariantCulture);
        double At(JToken a,int i,double fallback=0)
        {
            if(a is JArray list) return InputFills.Read(list,i,fallback);
            if(!(a is JObject marker)) return fallback;
            var col=w.Column(marker);
            return i>=0 && i<col.Length?NativeWorld.NumberAt(col, i):fallback;
        }
        Func<int,double,double> Reader(JToken a)
        {
            if(a is JArray list) return (i,f)=>InputFills.Read(list,i,f);
            if(!(a is JObject marker)) return (i,f)=>f;
            var col=w.Column(marker);
            return (i,f)=>i>=0 && i<col.Length?NativeWorld.NumberAt(col,i):f;
        }
        Func<int,double,double> Col(string section,string key)
        {
            var k=(section,key);
            if(!cols.TryGetValue(k,out var f)) cols[k]=f=Reader((world[section] as JObject)?[key]);
            return f;
        }
        double V(string section,string key,int i,double fallback=0)=>Col(section,key)(i,fallback);
        int Owner(int state)=>(int)(colNation??=Col("states","nation"))(state,0);
        string Place(int state)=>Name(t["states"][state]);
        static double Cap(JObject b)=>Math.Max(0,(double)b["capacity"]);
        static double Idle(JObject b)=>Flag(b["mothballed"])?Cap(b):Math.Min(Cap(b),Math.Max(0,(double?)b["moth"]??0));
        static double Open(JObject b)=>Flag(b["closed"])?0:Cap(b)-Idle(b);
        double Output(JObject b,int index,bool service=false)
        {
            foreach(var o in recipes.ForBuilding(b).Outputs)
                if(o.IsService==service && o.Index==index) return (double?)o.PerCapacity??0;
            return 0;
        }
        double DefaultOutput(string id,int idx,bool service)
        {
            var k=(id,idx,service);
            if(!defaults.TryGetValue(k,out var v)) defaults[k]=v=Output(new JObject{["type"]=id},idx,service);
            return v;
        }

        static Dictionary<int,List<int>> Index(JObject[] items,string field)
        {
            var d=new Dictionary<int,List<int>>();
            for(int i=0;i<items.Length;i++)
            {
                int v=(int)items[i][field];
                if(!d.TryGetValue(v,out var l)) d[v]=l=new List<int>();
                l.Add(i);
            }
            return d;
        }
        List<int> InState(int state)=>(byState??=Index(buildings,"state")).TryGetValue(state,out var l)?l:None;
        List<int> BySrc(int state)=>(bySrc??=Index(routes,"src")).TryGetValue(state,out var l)?l:None;
        List<int> ByDst(int state)=>(byDst??=Index(routes,"dst")).TryGetValue(state,out var l)?l:None;

        double PerLevel(int state,string id,int idx,bool service=false)
        {
            double best=0;
            var list=InState(state);
            for(int n=0;n<list.Count;n++)
            {
                var b=buildings[list[n]];
                if((string)b["type"]==id && (service || !Flag(b["closed"])))
                    best=Math.Max(best,Output(b,idx,service));
            }
            if(best<=0 && id!=null) best=DefaultOutput(id,idx,service);
            return best;
        }

        bool PopOn()
        {
            if(!popOnKnown) { popOnVal=Flag((world["pop"] as JObject)?["on"]); popOnKnown=true; }
            return popOnVal;
        }
        double PW(int p)
        {
            pwV??=new double[P]; pwHas??=new bool[P];
            if(!pwHas[p]) { pwV[p]=(double)lpPW[p]; pwHas[p]=true; }
            return pwV[p];
        }
        double PART(int p)
        {
            partV??=new double[P]; partHas??=new bool[P];
            if(!partHas[p]) { partV[p]=(double)lpPART[p]; partHas[p]=true; }
            return partV[p];
        }
        double HPS()
        {
            if(!hpsHas) { hpsV=(double)lpHPS; hpsHas=true; }
            return hpsV;
        }
        double Tail(int p)
        {
            tailV??=new double[P]; tailHas??=new bool[P];
            if(!tailHas[p])
            {
                int j=p*countV+staple;
                tailV[p]=(double)bqTok[staple*4]*(double)multTok[j]*(double)gateTok[j]*(double)lpRU*(12.0/52);
                tailHas[p]=true;
            }
            return tailV[p];
        }

        double Package(int p,int k,double heads)
        {
            int age=3*k;
            double workers;
            if(popMode==0)
            {
                int mode=2;
                if(PopOn() && world["pop"]["n"] is JObject marker)
                {
                    var col=w.Column(marker);
                    if(col.Length==3*nS*P) { popN=(i,f)=>i>=0 && i<col.Length?NativeWorld.NumberAt(col,i):f; mode=1; }
                }
                popMode=mode;
            }
            if(popMode==1) workers=popN(age+1,0)*PW(p);
            else
            {
                var sa=colStartAges??=Col("households","startAges");
                if(sa(age,0)+sa(age+1,0)+sa(age+2,0)>0)
                    workers=heads*sa(age+1,0)*PW(p);
                else workers=heads*PART(p)/HPS();
            }
            double wf=Math.Min(heads,workers),dc=(wf+.5*(heads-wf))/heads;
            if(!countHas) { countV=(int)nNTok; countHas=true; }
            if(pkgTok is JArray pkg)
            {
                if(!pkgHas) { pkgV=(double)pkg[countV+staple]; pkgHas=true; }
                return pkgV*dc;
            }
            return Tail(p)*dc;
        }

        static JObject Cmd(string kind,object args)=>new JObject{["kind"]=kind,["args"]=JObject.FromObject(args)};
        JObject Lever(string kind,string label,JObject cmd,string side,string note=null,string cost="free",string time="next week",
            string state=null,string build=null,double? size=null)
        {
            var x=new JObject{["kind"]=kind,["label"]=label,["cmd"]=cmd,["state"]=state??sid,["good"]=good,
                ["cost"]=cost,["time"]=time,["side"]=side,["note"]=note};
            if(build!=null) x["type"]=build;
            if(size.HasValue) x["size"]=size.Value;
            return x;
        }
        JObject Guarantee(string why=null)
        {
            foreach(var o in overrides)
                if((string)o["kind"]=="guarantee" && (string)o["nation"]==nation && (string)o["state"]==sid && (string)o["good"]==good) return null;
            return Lever("guarantee",$"Guarantee {food} supply in {name}",Cmd("override",new{kind="guarantee",state=sid,good,weeks=26}),
                $"draws {food} from your other states that have a surplus, so it can starve them",why,
                "the treasury pays the gap between the cost of landed grain and the price here (Food guarantee line)","a few weeks: the route steps up a quarter a week");
        }

        Cand[] Candidates(string id)
        {
            if(plans.TryGetValue(id,out var cached)) return cached;
            var plan=BuildingViews.Plan(w,me,id,1);
            var inv=Objects((plan["investors"] as JObject)?["states"]).ToDictionary(x=>(string)x["state"],x=>(double?)x["ret"]??double.NegativeInfinity);
            var list=new List<Cand>();
            foreach(var x in Objects(plan["states"]))
            {
                if((string)x["reason"]!=null) continue;
                int i=t["states"].IndexOf((string)x["state"]);
                double room=Math.Floor(BuildingViews.Room(w,i,id)+1e-9);
                if(room>=1) list.Add(new Cand{x=x,i=i,room=room});
            }
            var arr=list.ToArray();
            for(int k=0;k<arr.Length;k++)
                arr[k].ret=inv.TryGetValue((string)arr[k].x["state"],out var r)?r:double.NegativeInfinity;
            plans[id]=arr;
            return arr;
        }
        bool Better(in Cand a,in Cand b)
        {
            int c=(a.i==s).CompareTo(b.i==s);
            if(c!=0) return c>0;
            c=a.ret.CompareTo(b.ret);
            if(c!=0) return c>0;
            return a.room.CompareTo(b.room)>0;
        }
        JObject Build(string why=null,string alternative=null)
        {
            string id=alternative??type;
            if(id==null) return null;
            string label=(string)t.Find("buildings",id)?["name"]??id;
            var cands=Candidates(id);
            int bi=-1;
            for(int k=0;k<cands.Length;k++)
                if(bi<0 || Better(cands[k],cands[bi])) bi=k;
            if(bi<0) return null;
            var pick=cands[bi];
            string where=Place(pick.i),state=(string)pick.x["state"];
            double goal=alternative==null?levels:1,size=Math.Max(1,Math.Min(goal,pick.room));
            string note=string.Join("; ",new[]{pick.i==s?null:$"{name} has no room: build in {where}",why,size<goal?$"{goal-size} more levels would be needed":null}.Where(x=>x!=null));
            return Lever("build",$"Build {size} {label} in {where}",Cmd("state_build",new{type=id,state,size}),
                "the new levels need workers and inputs, and run costs a week",note.Length==0?null:note,
                $"£{Money(((double?)pick.x["cost"]??0)*size)} from the Government Construction budget",$"about {(string)pick.x["weeks"]??"?"} weeks to build",state,id,size);
        }
        void Finish(string cause,string code,string text,JObject[] actions,params string[] notes)
        {
            var valid=actions.Where(a=>a!=null).ToArray();
            row["cause"]=cause; row["code"]=code; row["text"]=text; row["notes"]=new JArray(notes.Where(x=>x!=null));
            row["best"]=valid.FirstOrDefault(); row["also"]=new JArray(valid.Skip(1).Take(2)); rows.Add(row);
        }

        void State(int state)
        {
            s=state; sid=(string)t["states"][s]["id"]; name=Place(s);
            double heads=0,hungry=0,fam=0,severe=0,filled=0,missing=0,need=0,plotNeed=0,plotShort=0,worstShort=0;
            int worst=-1;
            double[] shortG=null;
            for(int p=0;p<P;p++)
            {
                int k=s*P+p; double h=(colHeads??=Col("households","heads"))(k,0);
                if(!(h>0)) continue;
                heads+=h;
                double f=(colFE??=Col("households","fE"))(k,1),fill=(colFood??=Col("households","foodFill"))(k,0);
                if(f<.4) fam+=h;
                if(f<.2) severe+=h;
                filled+=h*fill;
                double miss=h*(1-fill),q=Package(p,k,h),sh;
                if(hh!=null) sh=(shortG??=hh["stapleShortG"])[k];
                else sh=miss*q;
                need+=h*q;
                bool wage=(colWp??=Col("labour","wp"))(p,0)!=0;
                if(!wage) plotNeed+=h*q;
                if(miss>0) hungry+=miss;
                if(!(sh>0)) continue;
                missing+=sh;
                if(!wage) plotShort+=sh;
                if(sh>worstShort) { worstShort=sh; worst=p; }
            }
            if(heads<=0) return;
            double share=fam/heads,fed=filled/heads;
            bool famine=PopOn() && V("pop","famState",s)>0;
            if(!famine && share<.05 && fed>=.8) return;
            if(hh!=null) { missing=hh["stapleShort"][s]; need=hh["stapleNeed"][s]; }
            int i=s*G+g;
            double Market(string key,double fallback=0)=>V("markets",key,i,fallback);
            double price=Market("lastPrice",Market("price")),basis=Market("base",(double?)t["goods"][g]["basePrice"]??1);
            double ratio=basis>0?price/basis:1,fillH=Market("hhFill"),fillM=Market("fill"),mod=V("mods","output",i,1);
            levels=Math.Max(1,Math.Ceiling(missing/Math.Max(1e-9,PerLevel(s,type,g)*(mod>0?mod:1))-1e-9));
            double eat=hh?["plotEat"][s]??0;
            var srcList=BySrc(s);
            var sentList=new List<JObject>(srcList.Count);
            for(int n=0;n<srcList.Count;n++)
            {
                var r=routes[srcList[n]];
                if((int)r["good"]==g && (double?)r["flow"]>0 && !Flag(r["blocked"])) sentList.Add(r);
            }
            var sent=sentList.ToArray();
            double outFlow=0;
            for(int n=0;n<sent.Length;n++) outFlow+=(double)sent[n]["flow"];
            row=new JObject {["state"]=sid,["name"]=name,["hungry"]=hungry,["short"]=missing,["need"]=need,
                ["got"]=Math.Max(0,need-missing),["plot"]=eat,["out"]=outFlow,["priceX"]=ratio,
                ["fed"]=fed,["fedThen"]=null,["share"]=share,["severe"]=severe/heads,["famine"]=famine,["good"]=good,["goodName"]=food};
            string gap=Num(missing);
            if(hh!=null && need>0 && hh["stapleOrd"][s]<.8*need && hh["stapleGot"][s]>=.9*Math.Max(1e-9,hh["stapleOrd"][s]-eat)
                && !(ratio>=1.5 && Market("supply")<Market("demand")*.98))
            {
                string who=worst<0?"wage earners":t.Has("professions")?Name(t["professions"][worst]):"households";
                double jobless=V("households","jobless",s)/Math.Max(1e-9,V("households","labour",s));
                var works=V("fiscal","works",me)>0 || jobless<=.07?null:Lever("works","Start the works programme",Cmd("set_works",new{on=true}),
                    $"the treasury pays {Pct(jobless)} of workers' wages",$"{Pct(jobless)} of workers have no job",
                    "wages for the jobless come from the Works line of the budget","up to a month: the programme is switched at month end");
                double rate=V("fiscal","rate",me*5),to=Round(rate*50)/100;
                var tax=V("fiscal","on",me*5)==0 || rate<=0?null:Lever("tax",$"Halve the head tax ({Number(rate)} to {Number(to)})",
                    Cmd("set_tax",new{tax="head",rate=to}),"the head tax is paid by every family in the nation: the state budget loses it",
                    "a nation-wide tax: every state gains and the treasury loses","treasury revenue falls by half the head tax","next week (one change a quarter)");
                Finish("afford","P",$"{who}' money covers {Pct(Math.Max(0,hh["stapleOrd"][s])/need)} of their {food} (price {Num(ratio)}× base); {gap} {food} a week short",
                    new[]{works,tax,Build("more employers: build where workers are idle")},"more jobs raise the money; the price is not too high on its own: it is the purse");
                return;
            }
            storeOrders??=Objects(world["nations"]["storeOrders"]);
            JObject so=null;
            foreach(var o in storeOrders)
                if((string)o["nation"]==nation && (string)o["state"]==sid && (string)o["good"]==good) { so=o; break; }
            double qty=(double?)so?["qtyWeek"]??0;
            double held=V("stocks","store",i),threshold=.25*Math.Max(1,missing);
            if(fillH<.95 && qty>=threshold)
            {
                Finish("stores","B2",$"your stores take {Num(qty)} {food} a week here; households get {Pct(fillH)} of what they ordered",
                    new[]{Lever("store",$"Stop the {food} store order in {name} ({Num(qty)} a week)",Cmd("set_store_order",new{state=sid,good,qtyWeek=0}),
                    "the crown stores stop filling: a bad harvest later is not cushioned"),Guarantee()});
                return;
            }
            if(fillH<.95 && qty>=0 && held>=threshold)
            {
                double rel=Math.Min(held,Math.Max(1,missing));
                Finish("granary","B3",$"your stores hold {Num(held)} {food} here while households get {Pct(fillH)} of what they ordered",
                    new[]{Lever("store",$"Open the granary in {name}: release {Num(rel)} {food} a week",Cmd("set_store_order",new{state=sid,good,qtyWeek=-rel}),
                    $"the store empties in about {Num(Math.Ceiling(held/rel))} weeks: a later bad harvest is not cushioned","sold at the going price; the treasury gets the money"),Guarantee()});
                return;
            }
            if(fillH<.95 && Market("band")==1 && fillM-fillH>=.1)
            {
                int econ=(int)V("nations","econ",me,-1);
                string law=econ switch {0=>"Traditional order",1=>"Market economy",2=>"Mixed economy",3=>"Planned economy",_=>"the economic system"};
                Finish("outbid","B1",$"{law} rations {food} at the price ceiling: households got {Pct(fillH)} of their order while buyers overall got {Pct(fillM)}",
                    new[]{econ==3?null:Lever("laws","Open Laws (economic system)",null,"changes who gets the staple in every state of the nation",null,"-","months: a law change needs a campaign"),Guarantee()},
                    "a plan order (Planned economy) is not available yet","mothballing a works that uses the staple is on the building page, not offered here");
                return;
            }
            if(fillH>=.95 && plotShort>=.5*missing)
            {
                Finish("plots","C",$"own plots feed families {Num(eat)} of the {Num(plotNeed)} {food} a week they eat; {gap} a week short",
                    new[]{Guarantee(),Build()},"lower land dues (the land law) leave more of the plot to the family");
                return;
            }
            if(!Trade(sent,missing,gap)) Farms(gap,mod,need,Market("supply"));
        }

        int Cancel(Func<JObject,bool> match)=>Array.FindIndex(overrides,o=>(string)o["nation"]==nation && match(o));
        bool Trade(JObject[] sent,double missing,string gap)
        {
            double foreign=0,own=0,pulled=0;
            string abroad=null,guaranteed=null;
            int dst=-1; JObject route=null;
            foreach(var r in sent)
            {
                int d=(int)r["dst"]; double flow=(double)r["flow"];
                if(d<0 || Owner(d)!=me)
                {
                    foreign+=flow;
                    abroad??=d<0?"an overseas region":(string)t["nations"][Owner(d)]["name"]??Place(d);
                }
                else if((int?)r["guaranteed"]>=0) { pulled+=flow; guaranteed??=Place(d); dst=d; }
                else { own+=flow; if(route==null || flow>(double)route["flow"]) route=r; }
            }
            double big=Math.Max(foreign,Math.Max(pulled,own)),threshold=Math.Max(1,.25*missing);
            if(big>=threshold)
            {
                if(foreign==big)
                    Finish("supply","A2",$"{Num(foreign)} {food} a week leaves {name} for {abroad}; {gap} a week short",
                        new[]{Lever("export_ban",$"Ban {food} export from {name} ({Num(foreign)} a week leaves)",Cmd("override",new{kind="export_ban",state=sid,good,weeks=26}),
                        $"{food} farm income in {name} falls",size:foreign),Guarantee(),Build()});
                else if(pulled==big)
                {
                    string ds=(string)t["states"][dst]["id"];
                    int ix=Cancel(o=>(string)o["kind"]=="guarantee" && (string)o["state"]==ds && (string)o["good"]==good);
                    Finish("supply","A2",$"your Guarantee on {guaranteed} takes {Num(pulled)} {food} a week out of {name}; {gap} a week short",
                        new[]{ix<0?null:Lever("cancel",$"Cancel the {food} Guarantee on {guaranteed}",Cmd("override",new{cancel=ix}),
                        $"{guaranteed} loses the extra supply the Guarantee brought",state:ds),Build()});
                }
                else
                {
                    string to=Place((int)route["dst"]);
                    int l=(int)At(route["legs"],0,-1);
                    string leg=l>=0 && t.Has("legs") && l<t["legs"].Count?(string)t["legs"][l]["id"]:null;
                    Finish("supply","A2",$"{Num(own)} {food} a week goes from {name} to your state {to}; {gap} a week short. Usually leave it: {to} would starve instead",
                        new[]{Build(),leg==null?null:Lever("close_leg",$"Close the leg to {to} (last resort)",Cmd("override",new{kind="close_leg",leg,weeks=26}),
                        $"{to} loses this {food} and may starve instead"),Guarantee()});
                }
                return true;
            }
            var dstList=ByDst(s);
            var intoList=new List<JObject>(dstList.Count);
            for(int n=0;n<dstList.Count;n++)
            {
                var r=routes[dstList[n]];
                if((int)r["good"]==g && (int?)r["nation"]==me) intoList.Add(r);
            }
            var into=intoList.ToArray();
            double Fill(JObject r)
            {
                var a=r["fill"];
                if(a is JArray list) return list.Values<double>().DefaultIfEmpty(1).Min();
                return a is JObject?w.Column(a).Cast<object>().Select(Convert.ToDouble).DefaultIfEmpty(1).Min():1;
            }
            var low=new List<JObject>(); var lowFill=new List<double>();
            foreach(var r in into)
            {
                if(!((double?)r["flow"]>0)) continue;
                double f=Fill(r);
                if(f<.9) { low.Add(r); lowFill.Add(f); }
            }
            if(low.Count>0)
            {
                (JObject action,string amount)? lever=Freight(s);
                if(lever==null)
                {
                    var seen=new HashSet<int>{s};
                    foreach(var r in low)
                    {
                        int src=(int)r["src"];
                        if(src<0 || !seen.Add(src)) continue;
                        lever=Freight(src);
                        if(lever!=null) break;
                    }
                }
                double turned=0;
                for(int n=0;n<low.Count;n++)
                {
                    double f=lowFill[n];
                    turned+=(double)low[n]["flow"]*(1-f)/Math.Max(.05,f);
                }
                Finish("supply","A3b",$"freight is full: about {(lever==null?Num(turned):lever.Value.amount)} goods a week are turned away on the way to {name}; {gap} {food} a week short",
                    new[]{lever?.action,Guarantee(),Build()},lever==null?"the freight levels needed are already being built or have no room":null);
                return true;
            }
            if(into.Length>0 && V("trade","noCash",me)>0)
            {
                Finish("supply","A3c",$"imports are cut for lack of trade cash; {gap} {food} a week short",new[]{Build()},"no trade-cash lever exists yet");
                return true;
            }
            var codes=into.Where(r=>Flag(r["blocked"])).Select(r=>(string)r["blocked"]).Distinct().ToArray();
            if(codes.Length>0)
            {
                int ix=Cancel(o=>(string)o["kind"] is "embargo" or "close_leg");
                Finish("supply","A3d",$"{food} routes to {name} are blocked ({string.Join(", ",codes)}); {gap} a week short",
                    new[]{ix<0?null:Lever("cancel","Cancel your own embargo or closed leg",Cmd("override",new{cancel=ix}),
                    "relations with the other nation, and traffic on that leg, resume"),Build()},
                    ix>=0?null:"the block is the other nation's: tariffs or diplomacy (Trade, Diplomacy) can lift it");
                return true;
            }
            double ramp=0;
            foreach(var r in into)
                if((double?)r["target"]>0 && (double?)r["flow"]<.8*(double)r["target"]) ramp+=(double)r["target"]-(double)r["flow"];
            if(ramp<threshold) return false;
            Finish("supply","A3e",$"imports are still rising: {Num(into.Sum(r=>(double)r["flow"]))} {food} a week arrive, {Num(into.Sum(r=>(double)r["target"]))} wanted; full in about 9 weeks",
                new[]{Build(),Guarantee()},"wait: the routes step up a quarter a week");
            return true;
        }

        (JObject action,string amount)? Freight(int state)
        {
            if(Owner(state)!=me) return null;
            var heldCol=Col("legs","held");
            var held=new double[4]; var order=new int[4];
            for(int j=0;j<4;j++) { held[j]=heldCol(state*4+j,0); order[j]=j; }
            for(int a=1;a<4;a++)
            {
                int x=order[a],b=a-1;
                while(b>=0 && held[x].CompareTo(held[order[b]])>0) { order[b+1]=order[b]; b--; }
                order[b+1]=x;
            }
            for(int o=0;o<4;o++)
            {
                int j=order[o];
                double goods=held[j];
                if(goods<.5) continue;
                string build=Builds[j];
                double per=j==3?0:PerLevel(state,build,recipes.ServiceIndex(Service[j]),true);
                double want=per>0?Math.Max(1,Math.Ceiling(V("legs","shortPts",state*3+j)/per)):1;
                sites??=Objects(world["sites"]);
                double coming=0;
                foreach(var x in sites)
                    if(!Flag(x["done"]) && !Flag(x["abandoned"]) && !Flag(x["retool"]) &&
                        (int)x["state"]==state && (string)x["type"]==build) coming+=(double?)x["size"]??0;
                queue??=Objects((world["fiscal"] as JObject)?["queue"]);
                foreach(var q in queue)
                    if((int)q["state"]==state && (string)q["type"]==build) coming+=(double?)q["size"]??0;
                double room=Math.Floor(NativeConstruction.LimitRoom(w,state,build)-NativeInvestment.QueuedLevels(w,state,build)+1e-9);
                double size=Math.Min(want-coming,room);
                if(size<=0) continue;
                string label=(string)t.Find("buildings",build)?["name"]??build,id=(string)t["states"][state]["id"];
                return (Lever("build",$"Build {size} {label} in {Place(state)}",Cmd("state_build",new{type=build,state=id,size}),
                    "the carriers need workers; the leg stays crowded until it opens",$"freight turns {Num(goods)} goods a week away",
                    "Government Construction budget","months to build",id,build,size),Num(goods));
            }
            return null;
        }

        void Farms(string gap,double mod,double need,double supply)
        {
            var inState=InState(s);
            var farmList=new List<JObject>(inState.Count);
            for(int n=0;n<inState.Count;n++)
            {
                var b=buildings[inState[n]];
                if(!Flag(b["plot"]) && Output(b,g)>0) farmList.Add(b);
            }
            var farms=farmList.ToArray();
            double total=0; foreach(var b in farms) total+=Cap(b);
            double open=0; foreach(var b in farms) open+=Open(b);
            double lost=0; foreach(var b in farms) lost+=Flag(b["closed"])?Cap(b):Idle(b);
            double staff=1;
            if(open>0)
            {
                double acc=0;
                foreach(var b in farms) acc+=Open(b)*(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1);
                staff=acc/open;
            }
            double inputs=1;
            if(open>0)
            {
                double acc=0;
                foreach(var b in farms) acc+=Open(b)*Math.Min(1,BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                inputs=acc/open;
            }
            double made=0;
            foreach(var b in farms) made+=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Made)??0;
            if(made==0) made=supply;
            double[] loss={1-mod,total>0?lost/total:0,1-staff,1-inputs};
            double x=loss.Max(),count=Math.Max(1,Round(total));
            if(x<.15 || farms.Length==0)
            {
                var build=Build();
                string text=farms.Length==0?$"{name} has no {typeName??"null"}; people need {Num(need)} {food} a week":
                    $"{count} {typeName} level{(count==1?"":"s")} here make {Num(made)} {food} a week; people need {Num(need)}";
                Finish("supply","A1a",text,new[]{build,Guarantee("bridges the months until the new levels work")},build==null?"no state of yours has room for more farm levels":null);
                return;
            }
            switch(Array.IndexOf(loss,x))
            {
                case 0:
                    Finish("supply","A1e",$"the {food} harvest here is cut {Pct(x)}; {gap} a week short. It ends by itself",
                        new[]{Guarantee("bridges the cut harvest")},"granary release is not available yet");
                    break;
                case 1:
                    var held=farms.FirstOrDefault(b=>Flag(b["bankHeld"]) && !Flag(b["closed"]));
                    var idle=farms.FirstOrDefault(b=>Idle(b)>0 && !Flag(b["closed"]) && ((int?)b["ownerType"]==4 || Flag(t.Find("buildings",type)?["public"])));
                    string cost=held==null?null:Money(NativeFirms.HeldPrice(w,Array.IndexOf(buildings,held)));
                    Finish("supply","A1d",$"{Round(lost)} of {count} {typeName} levels here stand closed or idle{(held!=null?"; one is held by the bank":"")}; {gap} {food} a week short",
                        new[]{held==null?null:Lever("buy_held",$"Buy the bank-held {typeName} (£{cost})",Cmd("buy_held",new{building=held["id"]}),
                            "the treasury owns the farm: its losses are yours",cost:$"£{cost} from the treasury"),
                            idle==null?null:Lever("open",$"Reopen the idle {typeName} levels",Cmd("set_idle",new{building=idle["id"],op="open"}),"they need workers again"),
                            Guarantee(),Build()},held!=null || idle!=null?null:"the owners idled or scrapped them: they reopen on their own when farming pays");
                    break;
                case 2:
                    var paid=((world["fiscal"] as JObject)?["fullSubsidy"] as JArray)?[me] as JArray;
                    bool sub=type!=null && !(paid?.Values<string>().Contains(type)??(type is "wagonyard" or "railway" or "port"));
                    Finish("supply","A1b",$"{typeName} here is {Pct(staff)} staffed ({count} levels); {gap} {food} a week short",
                        new[]{sub?Lever("subsidy",$"Subsidise {typeName} in full",Cmd("nudge",new{kind="subsidy",type,on=true}),
                            "the Subsidies line grows while it runs; it applies to every state",cost:"the treasury covers every farm's losses each week (Subsidies line)"):null,Guarantee(),Build()});
                    break;
                default:
                    var miss=recipes.ForBuilding(farms[0]).Inputs.Select((input,i)=>(input,fill:farms.Min(b=>At(b["inFill"],i,1))))
                        .Where(o=>!o.input.IsService && o.fill<.9).OrderBy(o=>o.fill).Select(o=>o.input).FirstOrDefault();
                    string missing=miss==null?"an input":Name(t["goods"][miss.Index]);
                    string maker=miss==null?null:(string)w.Data["stapleBuildings"][miss.Index];
                    Finish("supply","A1c",$"the farms here run on {Pct(inputs)} of their inputs: short of {missing}; {gap} {food} a week short",
                        new[]{maker==null?null:Build($"to make the {missing}",maker),Guarantee()},"importing the input is not a button: set a Guarantee on it from the state page");
                    break;
            }
        }
    }
}
```