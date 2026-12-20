# LawViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/LawViews.cs`
- JavaScript reference: `ui/screens/laws.js`
- Model: claude-opus-5-5 (high effort); 35923 tokens in, 36716 out, about $0.88
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Constructor output and ownership loops (hot-path restructuring).** The `nStates × nGoods` loop used to look up `state["flows"]["made"]` and `state["markets"]["price"]` on every iteration, and the `mine` scan looked up `state["states"]["nation"]` per state. Those tokens are now fetched once. The first iteration still fetches them in the original order, so the exceptions raised are the same. Expected speedup about 3–5× on this loop, which is the largest loop in the file when `outputYear` is 0 (unmeasured).
2. **`JArray.FromObject` / `JObject.FromObject` replaced by direct `JObject` construction (allocations / data layout).** The reflection-based serializer was being started for every law step (`sides`) and every opponent. The tokens produced are the same: same property order and value types, with null strings written as JSON null. Expected speedup about 5–10× on that part of each `Step` (unmeasured).
3. **LINQ `Where`/`OrderBy`/`ThenBy`/`Select`/`Take`/`Sum` replaced by arrays and a stable insertion sort (allocations / hot path).** This covers Step sides, `Seats`, Government members and `Forecast`. Ordering matches LINQ exactly: same `Comparer<double>` semantics, so NaN sorts lowest, and equal keys keep their original order. Floating-point sums are taken in the same sorted order, and the `checked` int sum is kept. Step-side buffers are reused across steps. Expected speedup about 2–4× on these parts, with far less garbage (unmeasured).
4. **Government profession lookups cached (algorithmic).** `(string)prof["id"]`, `tables["professions"].IndexOf(id)` and `.Count` were recomputed for every interest group; they are now computed lazily once per profession. `p["lean"]` and `row["leanings"]` are now looked up once per group. This removes about (groups − 1) × professions `IndexOf` calls, which may be linear scans. Expected speedup about 2–9× on this section (unmeasured).
5. **`Blockers` LINQ chain replaced by a plain loop (allocations).** Calls run in the same per-element order: `Find`, then the tech check, then the name. No empty `JArray` is created when there are no needs. This is a small gain (unmeasured).
6. **Misc (allocations).**
   - The per-call `new[]{...}` key arrays are now static.
   - The `Enumerable.Range` select chains in the constructor and `Build` are now loops.
   - The `Concat` in the legitimacy-options loop is gone; its eager `ArgumentNullException` is kept.
   - The `Society` closure is now a method.
   - These give a minor gain (unmeasured).

Considered and left out: caching `Current(lg)` or `p["law"]`/`p["cabinet"]` across external calls (`Odds`, `StanceGains`, `Stance`, `SocietyViews`). Skipping it means nothing relies on those calls not mutating politics state, and the gain is tiny.

## Risks

- **Change 2:** `FromObject` uses `JsonSerializer.CreateDefault()`. If the game sets a custom `JsonConvert.DefaultSettings` (for example `NullValueHandling.Ignore`, a naming strategy that alters lowercase names, or custom converters), the old output could have differed from the new direct construction. With default settings the output is identical.
- **Change 4:** this assumes `GameTables` professions data and the freshly built allegiance view are not modified during a single `Government` call. Both are static data or a local view in the current code.

## Optimised file

```csharp
using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativePolitics;

namespace Ledger.Simulation
{
    public sealed partial class LawViews
    {
        // Projections are built on demand from published state, including
        // changes made by orders between opening and the first settlement.
        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons) { }

        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            if (panel != "laws") return;
            if (!(w.State["politics"] is JObject) || w.Data["lawInfo"] is not JObject)
            {
                view["laws"] = null;
                return;
            }
            view["laws"] = new Projection(w,n).Build();
        }

        static JToken Str(string s) => s == null ? JValue.CreateNull() : new JValue(s);

        // Stable sort of idx[0..count) by k1 descending, then k2 descending (k2 optional), with
        // Comparer<double>.Default semantics (NaN lowest); ties keep their original order, like LINQ OrderBy.
        static void SortDesc(int[] idx, int count, double[] k1, double[] k2)
        {
            for (int i = 1; i < count; i++)
            {
                int cur = idx[i];
                int j = i - 1;
                while (j >= 0 && Before(cur, idx[j], k1, k2)) { idx[j + 1] = idx[j]; j--; }
                idx[j + 1] = cur;
            }
        }

        static bool Before(int a, int b, double[] k1, double[] k2)
        {
            int c = k1[a].CompareTo(k1[b]);
            if (c != 0) return c > 0;
            return k2 != null && k2[a].CompareTo(k2[b]) > 0;
        }

        static JArray Seats(JToken groups)
        {
            if (groups == null) throw new ArgumentNullException("source");
            var kept = new List<JToken>();
            var clouts = new List<double>();
            foreach (JToken g in groups)
            {
                double c = (double)g["clout"];
                if (c > 0) { kept.Add(g); clouts.Add(c); }
            }
            int len = kept.Count;
            var key = clouts.ToArray();
            var idx = new int[len];
            for (int i = 0; i < len; i++) idx[i] = i;
            SortDesc(idx, len, key, null);
            double total = 0;
            for (int i = 0; i < len; i++) total += key[idx[i]];
            if (!(total > 0)) return new JArray();
            var quotas = new double[len];
            var counts = new int[len];
            int sum = 0;
            for (int i = 0; i < len; i++)
            {
                quotas[i] = key[idx[i]] / total * 100;
                counts[i] = (int)Math.Floor(quotas[i]);
            }
            for (int i = 0; i < len; i++) sum = checked(sum + counts[i]);
            var rem = new double[len];
            var ridx = new int[len];
            for (int i = 0; i < len; i++) { rem[i] = quotas[i] - counts[i]; ridx[i] = i; }
            SortDesc(ridx, len, rem, null);
            int take = 100 - sum;
            for (int t = 0; t < take && t < len; t++) counts[ridx[t]]++;
            var result = new JArray();
            for (int i = 0; i < len; i++)
            {
                var g = kept[idx[i]];
                result.Add(new JObject { ["id"]=g["id"], ["name"]=g["name"], ["seats"]=counts[i] });
            }
            return result;
        }

        sealed partial class Projection
        {
            static readonly string[] ForecastKeys = {"pass","adv","stall","debate","win","S","interval"};
            static readonly string[] DetailKeys = {"level","total","head","power","votes","allowed","bonus","gain","next","conflicts","entities"};
            static readonly string[] OutputKeys = {"legitimacy","headGroup","governance","campaigning","confidence"};

            readonly NativeWorld w;
            readonly int n, week;
            readonly JObject state, ui, constants;
            readonly JToken p, nat;
            readonly JObject campaign;
            readonly GameTables tables;
            readonly string foreign;
            readonly int[] mine;
            readonly double cost;
            readonly int[][] order;
            readonly string[] names;

            // reusable buffers for Step sides
            int[] sideIdx;
            JObject[] sideObj;
            double[] sideVoice, sideAbs;

            public Projection(NativeWorld world,int player)
            {
                w=world; n=player;
                state=w.State;
                p=state["politics"];
                nat=state["nations"];
                tables=NativeData.Tables(w.Data);
                ui=(JObject)w.Data["lawDisplay"];
                constants=(JObject)w.Data["politicsConstants"];
                campaign=p["campaign"][n] as JObject;
                week=(int)state["week"];
                foreign=Interference(w,n);
                order=new int[LawKeys.Length][];
                for(int lg=0;lg<order.Length;lg++) order[lg]=Ordered(w,lg);
                names=new string[GroupKeys.Length];
                for(int g=0;g<names.Length;g++)
                {
                    string id=GroupKeys[g];
                    names[g]=(string)tables.Find("interest_groups",id)?["name"]??id;
                }
                int nStates=(int)state["dims"]["nStates"];
                if(nStates<0) throw new ArgumentOutOfRangeException("count");
                var mineList=new List<int>();
                if(nStates>0)
                {
                    var nation=state["states"]["nation"];
                    for(int s=0;s<nStates;s++) if(At(nation,s)==n) mineList.Add(s);
                }
                mine=mineList.ToArray();
                double year=At(nat["outputYear"],n);
                double output=0;
                if(year>0) output=year/52;
                else
                {
                    int goods=(int)state["dims"]["nGoods"];
                    JToken made=null, price=null;
                    bool first=true;
                    foreach(int s in mine) for(int g=0;g<goods;g++)
                    {
                        int i=s*goods+g;
                        if(first) made=state["flows"]["made"];
                        double a=At(made,i);
                        if(first){ price=state["markets"]["price"]; first=false; }
                        output+=a*At(price,i);
                    }
                }
                cost=(double)constants["CAMPAIGN"]["COST"]*output*At(p["campaignCostMult"],n);
            }

            double At(JToken column,int i,double fallback=0) => column is JArray a
                ? (double?)a[i]??fallback : CampaignFields.Read(w,column,i,fallback);
            int Current(int lg)=>(int)At(p["law"],n*LawKeys.Length+lg);
            JObject Row(int lg,int k)=>tables["laws"][order[lg][k]];

            JObject Forecast(JObject o)
            {
                var result=new JObject();
                foreach(string key in ForecastKeys) result[key]=o[key];
                double weeks=(double)o["W"];
                result["weeks"]=double.IsInfinity(weeks)?JValue.CreateNull():new JValue(weeks);
                var st=o["st"];
                var support=new JArray();
                for(int g=0;g<names.Length;g++) if((double)st[g]>0) support.Add((object)names[g]);
                result["support"]=support;
                var opposition=new JArray();
                for(int g=0;g<names.Length;g++) if((double)st[g]<0) opposition.Add((object)names[g]);
                result["opposition"]=opposition;
                return result;
            }

            JArray Blockers(int lg,int step,JObject row)
            {
                var list=new JArray();
                if(campaign!=null) list.Add("Finish or abandon the current enactment first.");
                if(foreign=="start") list.Add("Respond to the foreign demand before proposing another law.");
                int wait=RetryWeek(w,n,lg,step)-week;
                if(wait>0) list.Add($"Retry in {wait} weeks.");
                string code=CampaignOpen(w,n,lg,step);
                if(code==null) return list;
                List<string> needs=null;
                if(row["needs"] is JArray reqs)
                {
                    foreach(string id in reqs.Values<string>())
                    {
                        var t=tables.Find("techs",id);
                        if(t==null) continue;
                        if(!(At(nat["tech"],n*tables["techs"].Count+tables["techs"].IndexOf((string)t["id"]))!=1)) continue;
                        (needs??=new List<string>()).Add((string)(t["name"]??t["id"]));
                    }
                }
                int needCount=needs?.Count??0;
                if(needCount>0) list.Add("Research "+string.Join(", ",needs)+".");
                if(lg==20&&step==3&&At(nat["press"],n)<2)list.Add("Adopt Right of Assembly or Protected Speech.");
                else if(code=="movement_required")list.Add("Below 25 legitimacy, an active movement must support this law.");
                else if(code=="bloc_schools")list.Add("Your Trade League requires schools.");
                else if(needCount==0)list.Add("This law is currently unavailable.");
                return list;
            }

            JObject Step(int lg,int k)
            {
                var row=Row(lg,k);
                bool active=k==Current(lg);
                bool running=campaign?["lg"]?.Type==JTokenType.Integer&&(int)campaign["lg"]==lg&&(int)campaign["target"]==k;
                var effects=ui["effects"][order[lg][k]];
                var votes=active?null:StanceGains(w,n,lg,k);
                int mask=(int)At(p["cabinet"],n);

                JArray Sides()
                {
                    int count=GroupKeys.Length;
                    if(sideIdx==null||sideIdx.Length<count)
                    {
                        sideIdx=new int[count]; sideObj=new JObject[count];
                        sideVoice=new double[count]; sideAbs=new double[count];
                    }
                    var stances=row["stances"];
                    var clout=p["clout"];
                    int c=0;
                    for(int g=0;g<count;g++)
                    {
                        string id=GroupKeys[g];
                        var stance=votes?[g]??(double?)stances?[id]??0;
                        double voice=At(clout,n*count+g);
                        if((mask&(1<<g))==0) continue;
                        sideObj[c]=new JObject { ["id"]=Str(id),["stance"]=new JValue(stance),["voice"]=new JValue(voice) };
                        sideVoice[c]=voice;
                        sideAbs[c]=Math.Abs(stance);
                        sideIdx[c]=c;
                        c++;
                    }
                    SortDesc(sideIdx,c,sideVoice,sideAbs);
                    var arr=new JArray();
                    for(int t=0;t<c;t++){ arr.Add(sideObj[sideIdx[t]]); }
                    for(int t=0;t<c;t++) sideObj[t]=null;
                    return arr;
                }

                var odds=active?null:Odds(w,n,lg,k);
                var result=new JObject { ["id"]=row["id"],["name"]=row["name"],["active"]=active,["running"]=running,
                    ["stances"]=row["stances"]??new JObject(),["votes"]=votes==null?null:new JArray(votes),
                    ["needsTech"]=!NativePolitics.LawOpen(w,n,(string)row["id"])||lg==20&&k==3&&At(nat["press"],n)<2,
                    ["effects"]=effects["effects"],["effectCount"]=effects["effectCount"],["sides"]=Sides(),
                    ["blocked"]=active||running?new JArray():Blockers(lg,k,row),
                    ["forecast"]=active||running?null:Forecast(odds) };
                if(!active)result["preview"]=Preview(lg,k,odds,votes);
                return result;
            }

            JObject Campaign()
            {
                var c=campaign;
                var rule=constants["CAMPAIGN"];
                var lg=c["lg"];
                int k=(int)c["target"];
                var odds=Odds(w,n,lg,k,c);
                var opponents=new JArray();
                for(int g=0;g<names.Length;g++)
                {
                    if((double)odds["st"][g]>=0)continue;
                    string promise=null;
                    int best=0;
                    for(int j=0;j<order.Length;j++)
                    {
                        if(lg.Type==JTokenType.Integer&&(int)lg==j||order[j].Length==0)continue;
                        int current=Stance(w,n,g,order[j][Current(j)]);
                        foreach(int row in order[j])
                        {
                            int gain=Stance(w,n,g,row)-current;
                            if(gain<=best)continue;
                            best=gain;
                            promise=(string)tables["laws"][row]["id"];
                        }
                    }
                    string gid=GroupKeys[g];
                    string gname=names[g];
                    bool patron=c["patron"].Values<int>().Contains(g);
                    bool conceded=c["conceded"].Values<int>().Contains(g);
                    opponents.Add(new JObject { ["id"]=Str(gid),["name"]=Str(gname),["promise"]=Str(promise),
                        ["patron"]=patron,["conceded"]=conceded });
                }
                var output=new JObject {
                    ["name"]=lg.Type==JTokenType.Integer?(string)Row((int)lg,k)["name"]:((string)lg).Substring(4)+" tax",
                    ["forecast"]=Forecast(odds),["opponents"]=opponents,["canCancel"]=foreign!="cancel",
                    ["phase"]=c["phase"]??0,["phases"]=rule["PHASES"],["setbacks"]=c["setbacks"]??0,
                    ["limit"]=rule["SETBACKS"],["checks"]=c["checks"]??0,["next"]=c["next"]?.Type==JTokenType.Integer?c["next"]:odds["interval"],
                    ["spent"]=c["spent"]??0,["stalled"]=(bool?)c["stalled"]??false,["cooldown"]=rule["COOLDOWN"],
                    ["needsMovement"]=(bool?)c["imposed"]!=true&&MovementRequired(w,n,lg,k),
                    ["modifiers"]=c["mods"]??new JArray(),["conceded"]=c["conceded"].HasValues,
                    ["promiseWeeks"]=rule["PROMISE_WEEKS"],
                    ["patronCost"]=(double)rule["PATRON_MULT"]*(double)rule["COST"]*At(p["weekOutput"],n)*At(p["campaignCostMult"],n),
                    ["reform"]=rule["PATRON_REF"],["reformWeeks"]=rule["PATRON_WEEKS"],
                    ["unrest"]=Current(10)==2?(double)rule["PATRON_UNREST"]:0
                };
                if(c["last"]!=null)output["last"]=c["last"];
                return output;
            }

            void Government(JObject government,JToken allegiance)
            {
                var groups=(JArray)government["groups"];
                JArray profsFor=null;
                string[] profId=null;
                int[] profIdx=null;
                bool[] profDone=null;
                int profCount=0;
                bool haveCount=false;
                JObject[] memObj=null;
                double[] memPeople=null, memLean=null;
                int[] memIdx=null;
                for(int g=0;g<groups.Count;g++)
                {
                    var group=groups[g];
                    int k=n*GroupKeys.Length+g;
                    int mask=SocietyViews.BlocMask(w,n,g);
                    group["bloc"]=mask;
                    if(p["rank"]!=null)group["rank"]=At(p["rank"],k);
                    group["moodCode"]=At(p["mood"],k);
                    var row=tables.Find("interest_groups",(string)group["id"]);
                    if(row?["story"]!=null)group["story"]=row["story"];
                    group["blocked"]=(mask&~(int)At(p["cabinet"],n)&(int)At(p["insurrection"],n))!=0;
                    if(p["momentum"]!=null)group["momentum"]=At(p["momentum"],k);
                    if(allegiance is not JObject||allegiance["professions"] is not JArray professions)continue;
                    int pc=professions.Count;
                    if(!ReferenceEquals(professions,profsFor)||profId.Length!=pc)
                    {
                        profsFor=professions;
                        profId=new string[pc]; profIdx=new int[pc]; profDone=new bool[pc];
                        memObj=new JObject[pc]; memPeople=new double[pc]; memLean=new double[pc]; memIdx=new int[pc];
                    }
                    var leanTok=p["lean"];
                    var leanings=row?["leanings"];
                    int mc=0;
                    for(int j=0;j<pc;j++)
                    {
                        var prof=professions[j];
                        if(!profDone[j])
                        {
                            string pid=(string)prof["id"];
                            profId[j]=pid;
                            profIdx[j]=tables["professions"].IndexOf(pid);
                            profDone[j]=true;
                        }
                        string id=profId[j];
                        int i=profIdx[j];
                        if(!haveCount){ profCount=tables["professions"].Count; haveCount=true; }
                        double lean=At(leanTok,(n*profCount+i)*GroupKeys.Length+g,(double?)leanings?[id]??0);
                        if(lean>.05)
                        {
                            var name=prof["name"];
                            double people=(double)prof["people"]*lean/100;
                            memObj[mc]=new JObject { ["id"]=id,["name"]=name,["lean"]=lean,["people"]=people };
                            memPeople[mc]=people;
                            memLean[mc]=lean;
                            memIdx[mc]=mc;
                            mc++;
                        }
                    }
                    SortDesc(memIdx,mc,memPeople,memLean);
                    var members=new JArray();
                    for(int t=0;t<mc;t++) members.Add(memObj[memIdx[t]]);
                    for(int t=0;t<mc;t++) memObj[t]=null;
                    group["members"]=members;
                }
                var current=government["current"];
                var options=government["options"];
                if(options==null) throw new ArgumentNullException("second");
                Detail(current);
                foreach(var option in options) Detail(option);
            }

            void Detail(JToken option)
            {
                var full=SocietyViews.LegitimacyBreakdown(w,n,(int)option["mask"]);
                var detail=new JObject();
                foreach(string key in DetailKeys)
                    if(full[key]!=null)detail[key]=full[key];
                option["detail"]=detail;
            }

            JArray Steps(int lg)
            {
                var steps=new JArray();
                int count=order[lg].Length;
                for(int k=0;k<count;k++) steps.Add(Step(lg,k));
                return steps;
            }

            JToken Society(SocietyViews society,string panel)
            {
                var view=new JObject();
                society.Read(w,n,panel,view);
                return view["society"];
            }

            public JObject Build()
            {
                var groups=new JArray();
                for(int lg=0;lg<order.Length;lg++)
                {
                    if(order[lg].Length==0)continue;
                    var first=Row(lg,0);
                    groups.Add(new JObject { ["id"]=first["group"],["name"]=first["groupName"]??first["group"],
                        ["current"]=Row(lg,Current(lg))["name"],
                        ["steps"]=Steps(lg) });
                }
                var society=new SocietyViews();
                var government=Society(society,"interests");
                var allegiance=Society(society,"radicals");
                if(government is JObject gov)Government(gov,allegiance);
                var output=new JObject { ["cost"]=cost,["groups"]=groups,["columns"]=ui["columns"],
                    ["seats"]=government is JObject?Seats(government["groups"]):new JArray(),["government"]=government,["allegiance"]=allegiance,
                    ["services"]=LawDetails.Services(w,n),["movements"]=LawDetails.Movements(w,n),
                    ["franchise"]=Current(13),["levels"]=ui["levels"] };
                foreach(string key in OutputKeys)
                    if(p[key]!=null)output[key=="headGroup"?"head":key]=At(p[key],n);
                if(p["rulers"] is JArray rulers)output["ruler"]=rulers[n];
                if(campaign!=null)output["campaign"]=Campaign();
                var x=NativeImposition.Pending(w,n);
                if((string)x?["stage"]=="open")
                {
                    int lg=(int)x["lg"], step=(int)x["step"];
                    var rule=constants["IMPOSE"];
                    string block=campaign?["lg"]?.Type==JTokenType.Integer&&(int)campaign["lg"]==lg&&(int)campaign["target"]==step
                        ?"enacting":RetryWeek(w,n,lg,step)>week?"locked":CampaignGate(w,n,lg,step)!=null?"gate":null;
                    output["demand"]=new JObject { ["from"]=tables["nations"][(int)x["leader"]]["name"],
                        ["law"]=Row(lg,step)["name"],["block"]=block,["bonus"]=rule["SUCCESS"],
                        ["done"]=rule["DONE_REL"],["relations"]=rule["LATER_REL"],["cohesion"]=rule["LATER_COH"],
                        ["enacted"]=(bool?)x["enacted"]??false };
                }
                return output;
            }
        }
    }
}
```