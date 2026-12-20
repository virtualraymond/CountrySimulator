# NativePoliticsGovernment.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsGovernment.cs`
- JavaScript reference: `core/stages/politics.js`
- Model: claude-opus-5-5 (high effort); 16802 tokens in, 27392 out, about $0.61
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Bind stances once per nation in the non-live path** (hot-path restructuring / algorithmic). `GovernmentInputs`' fallback loop called `Stance(w,n,g,i)` for every open law and every group. Each call built a new `PositionsForNation`, which repeated the law-index lookup, re-resolved 2–3 columns, read the bank phase and rescanned all of `stanceMods`. That cost was O(laws·8·mods) per nation. The struct is now built once, at the first open law, so the cost is O(laws·8 + mods). Nothing changes state between those calls. Estimated 10–100× for that path (unmeasured).

2. **Cached law gate replaces `LawOpen` in `BuildPositions` and the fallback loop** (data layout / caching). Each check used to do about 6–12 JSON lookups:
   - the `techs` lookup;
   - the `laws.index[id]` lookup;
   - the `needs` array;
   - `techs.index[need]`, done twice per need;
   - `State.nations.tech` and the `Column` call;
   - `techs.rows.Count`.

   Each row's resolved needs are now cached once per dataset as a list of tech ids. The cache is stored on `LawIndex` and checked by reference against `Data.techs` and `Data.laws.index`. The nation's tech column is resolved once per evaluation, on first use. Any row whose resolution throws falls back to the original `LawOpen`, so exceptions and short-circuit order stay identical. Estimated 3–6× on law gating and about 2–4× on `BuildPositions` (unmeasured).

3. **Hoist `LawRows` / `Ordered` / `IndexLaws` out of the per-law loop** in the fallback path (hoisting). This removes repeated weak-table and dictionary lookups per law. Estimated 1.2–1.5× for that loop (unmeasured).

4. **`RefreshGovernment`: look up the weight once per law group instead of once per row** (hoisting). The lookup is done lazily at the first row, so the evaluation order of possible failures is unchanged. The JObject setter still clones the token for every row, as before. Estimated up to 2× for that loop (unmeasured).

5. **`PositionsForNation` constructor: read `w.State["week"]` once** (hoisting). It is read lazily, after the first matching mod's `until`, which keeps the original evaluation order. Estimated 1.2–2× for the constructor when many mods match (unmeasured).

6. **Remove LINQ, closures and repeated string comparisons** in value arrays, group value lists, `FiscalInputs.Slice` and the per-nation `Slice` (allocations). Values are added with `Add((object)x)` so each element is still a `JValue` holding a boxed int or double, exactly as before. Estimated small gains, about 1.1–1.3× locally (unmeasured).

## Risks

- **Law gate cache (change 2):** it assumes the contents of `Data.techs` and `Data.laws` (index, ids, needs) are not changed in place once loaded. It already relies on the law rows being read-only, and it rebuilds if either token is replaced. It also assumes `w.Column` and the `Scalar` helpers are pure, so resolving the nation's tech column once per evaluation gives the same result. If the tech JSON were edited in place at runtime, the cache would be stale.
- **All other changes:** none expected. They keep the same values, the same JToken value types, the same property order and the same exception order.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        internal static readonly string[] LawKeys="economic_system tariff monetary_standard banking working_hours combination poor_relief land_reform immigration education press public_spending factory_smoke franchise patents housing health_system bureaucracy church_and_state policing internal_security".Split(' ');
        internal static readonly string[] GroupKeys="millmasters squires devout leagues grange reform_clubs petty_bourgeoisie armed_forces".Split(' ');
        static readonly string[] LeaderNames="ironmaster cotton_liberal old_squire improving_landlord bishop social_cleric union_secretary firebrand prairie_tribune thrift_farmer schoolman pamphleteer guild_master radical_shopkeeper old_general reforming_officer".Split(' ');
        static readonly int[] Shifts={12,111,10,50,101,61,71,92,91,101,62,41,52,43,3,132,21,111,2,110,93,141,103,132,12,50,132,103,130,101,92,2};
        static JArray LawRows(NativeWorld w)=>(JArray)w.Data["laws"]["rows"];
        // Law definitions are shared read-only data. Index once per dataset,
        // preserving table order within equal step numbers.
        sealed class LawIndex
        {
            internal readonly int[][] Order;
            internal readonly int[] Base,Shift;
            internal readonly int Count,DepressionTariff,DepressionSpend;
            // Resolved tech requirements per law row; valid while Data.techs and
            // Data.laws.index are the same tokens.
            internal volatile NeedCache Needs;
            internal LawIndex(JArray rows)
            {
                Order=BuildLawOrder(rows);
                Count=rows.Count;
                Base=new int[Count*8];
                for(int i=0;i<Count;i++)
                    for(int g=0;g<8;g++)
                        Base[g*Count+i]=Scalar.OptionalInteger(rows[i]["stances"]?[GroupKeys[g]])??0;
                int Row(int code)
                {
                    var list=Order[code/10];
                    int step=code%10;
                    return step<list.Length ? list[step] : -1;
                }
                Shift=Array.ConvertAll(Shifts,Row);
                DepressionTariff=Row(12); DepressionSpend=Row(110);
            }
        }
        sealed class NeedRow
        {
            internal readonly int[] Techs;
            internal readonly bool ClosedAfter,Slow;
            internal NeedRow(int[] techs,bool closedAfter,bool slow){Techs=techs;ClosedAfter=closedAfter;Slow=slow;}
        }
        sealed class NeedCache
        {
            internal readonly JToken Techs,LawIndexToken;
            internal readonly NeedRow[] Rows;
            internal NeedCache(JToken techs,JToken lawIndex,int count){Techs=techs;LawIndexToken=lawIndex;Rows=new NeedRow[count];}
        }
        static readonly int[] NoTechs=new int[0];
        static readonly NeedRow SlowNeeds=new NeedRow(null,false,true);
        // Mirrors LawOpen for one row with techs present. Any failure defers to
        // LawOpen itself so exceptions and short-circuiting are unchanged.
        static NeedRow ResolveNeeds(JArray laws,NeedCache c,int row)
        {
            try
            {
                int? i=Scalar.OptionalInteger(c.LawIndexToken[Scalar.Text(laws[row]["id"])]);
                if(i==null)return new NeedRow(NoTechs,true,false);
                var t=c.Techs;
                List<int> list=null;bool closed=false;
                foreach(string need in laws[i.Value]["needs"] as JArray ?? new JArray())
                    if(t["index"][need]!=null)
                    {
                        int? ti=Scalar.OptionalInteger(t?["index"]?[need]);
                        if(!ti.HasValue){closed=true;break;}
                        (list??=new List<int>()).Add(ti.Value);
                    }
                return new NeedRow(list!=null?list.ToArray():NoTechs,closed,false);
            }
            catch(Exception)
            {
                return SlowNeeds;
            }
        }
        // Per-nation law gate, equivalent to LawOpen(w,n,id of row). Bind once
        // per contiguous evaluation; state is not modified in between.
        struct LawGate
        {
            readonly NativeWorld w;
            readonly JArray laws;
            readonly int n;
            readonly NeedCache cache;
            bool resolved;
            byte[] owned;
            int stride;

            internal LawGate(NativeWorld w,JArray laws,LawIndex index,int n)
            {
                this.w=w;this.laws=laws;this.n=n;
                resolved=false;owned=null;stride=0;
                var t=w.Data["techs"];
                if(t==null){cache=null;return;}
                var li=w.Data["laws"]["index"];
                var c=index.Needs;
                if(c==null || !ReferenceEquals(c.Techs,t) || !ReferenceEquals(c.LawIndexToken,li) || c.Rows.Length!=laws.Count)
                {
                    c=new NeedCache(t,li,laws.Count);
                    index.Needs=c;
                }
                cache=c;
            }

            bool Has(int tech)
            {
                if(!resolved)
                {
                    if(w.State["nations"]["tech"] is JObject a)
                    {
                        owned=w.Column<byte>(a);
                        stride=((JArray)cache.Techs["rows"]).Count;
                    }
                    resolved=true;
                }
                return owned!=null && owned[n*stride+tech]==1;
            }

            internal bool Open(int row)
            {
                if(cache==null)return true;
                var e=cache.Rows[row];
                if(e==null){e=ResolveNeeds(laws,cache,row);cache.Rows[row]=e;}
                if(e.Slow)return LawOpen(w,n,Scalar.Text(laws[row]["id"]));
                var techs=e.Techs;
                for(int k=0;k<techs.Length;k++)
                    if(!Has(techs[k]))return false;
                return !e.ClosedAfter;
            }
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JArray,LawIndex> LawOrder =
            new System.Runtime.CompilerServices.ConditionalWeakTable<JArray,LawIndex>();
        static LawIndex IndexLaws(NativeWorld w)=>LawOrder.GetValue(LawRows(w),rows=>new LawIndex(rows));
        internal static int[][] OrderedLaws(NativeWorld w) => IndexLaws(w).Order;
        static int[][] BuildLawOrder(JArray rows)
        {
            var groups=Enumerable.Range(0,rows.Count).ToLookup(i=>Scalar.Text(rows[i]["group"]));
            return LawKeys.Select(key=>groups[key].OrderBy(i=>Scalar.OptionalInteger(rows[i]["order"])??0).ToArray()).ToArray();
        }
        internal static int[] Ordered(NativeWorld w,int lg) => OrderedLaws(w)[lg];
        public static int LawRow(NativeWorld w,int lg,int step)
        {
            if(lg<0||lg>=LawKeys.Length||step<0)return -1;
            var list=Ordered(w,lg);
            return step<list.Length?list[step]:-1;
        }
        public static int RetryWeek(NativeWorld w,int n,int lg,int step)
        {
            var a=w.State["politics"]["lockUntil"];
            int count=LawRows(w).Count,row=LawRow(w,lg,step);
            return a is JObject && row>=0 && w.Column(a).Length==count*Scalar.Integer(w.State["dims"]["nNations"])
                ?w.Column<int>(a)[n*count+row]:0;
        }
        static bool HasTech(NativeWorld w,int n,string id)
        {
            var t=w.Data["techs"];
            int? i=Scalar.OptionalInteger(t?["index"]?[id]);
            return i.HasValue && w.State["nations"]["tech"] is JObject a &&
                w.Column<byte>(a)[n*((JArray)t["rows"]).Count+i.Value]==1;
        }
        public static bool LawOpen(NativeWorld w,int n,string id)
        {
            var t=w.Data["techs"];
            if(t==null)return true;
            int? i=Scalar.OptionalInteger(w.Data["laws"]["index"][id]);
            if(i==null)return false;
            foreach(string need in LawRows(w)[i.Value]["needs"] as JArray ?? new JArray())
                if(t["index"][need]!=null && !HasTech(w,n,need))return false;
            return true;
        }
        // Bind once for each contiguous evaluation. Do not cache across
        // elections, changes of leader, or changes to temporary modifiers.
        readonly struct PositionsForNation
        {
            readonly int start;
            readonly LawIndex rows;
            readonly sbyte[] calc;
            readonly byte[] leaders;
            readonly int[] additions;
            readonly bool depression;

            public PositionsForNation(NativeWorld w,int nation)
            {
                start=nation*8;
                rows=IndexLaws(w);
                var p=w.State["politics"];
                calc=w.Column<sbyte>(p["calc"]);
                leaders=w.Column<byte>(p["leader"]);
                depression=w.State["banks"] is JObject bank && bank["phase"] is JObject phase &&
                    NativeWorld.IntegerAt(w.Column(phase),nation)==4;
                int[] adds=null;
                int count=rows.Count;
                int week=0;bool haveWeek=false;
                foreach(var mod in p["stanceMods"])
                {
                    if(Scalar.Integer(mod["nation"])!=nation)continue;
                    int until=Scalar.Integer(mod["until"]);
                    if(!haveWeek){week=Scalar.Integer(w.State["week"]);haveWeek=true;}
                    if(until<=week)continue;
                    int group=Scalar.Integer(mod["group"]),step=Scalar.Integer(mod["step"]);
                    if((uint)group>=8 || (uint)step>=(uint)count)continue;
                    adds??=new int[8*count];
                    adds[group*count+step]+=Scalar.Integer(mod["add"]);
                }
                additions=adds;
            }

            public int At(int g,int row)
            {
                int count=rows.Count;
                int s=calc[(start+g)*count+row];
                if(s==127)s=rows.Base[g*count+row];
                int lt=leaders[start+g];
                if(lt<2)
                {
                    int k=g*4+lt*2;
                    var shift=rows.Shift;
                    if(shift[k]==row)s++;
                    if(shift[k+1]==row)s++;
                }
                if(additions!=null)s+=additions[g*count+row];
                if(g==0 && depression && (row==rows.DepressionTariff||row==rows.DepressionSpend))s++;
                return Math.Max(-2,Math.Min(2,s));
            }
        }

        public static int Stance(NativeWorld w,int n,int g,int row) => new PositionsForNation(w,n).At(g,row);
        public static void InitHead(NativeWorld w)
        {
            var p=w.State["politics"];
            var rows=(JArray)w.Data["nations"]["rows"];int count=rows.Count;
            p["governance"]=w.AddColumn(rows.Select(r=>(byte)(Scalar.Text(r["governance"]) switch {
                "presidential_republic"=>2,"parliamentary_republic"=>3,"none"=>4,_=>1})).ToArray());
            void Set(string key,Func<JToken> value){if(p[key]==null||p[key].Type==JTokenType.Null)p[key]=value();}
            Set("headGroup",()=>w.AddColumn(w.Column<sbyte>(p["ruling"]).ToArray()));
            Set("insurrection",()=>w.AddColumn(new byte[count]));
            Set("rulers",()=>new JArray(new object[count]));
            Set("confidence",()=>w.AddColumn(Enumerable.Repeat(1d,count).ToArray()));
            Set("confidenceRelief",()=>w.AddColumn(new double[count]));
            Set("reliefEnd",()=>w.AddColumn(new int[count]));
            Set("reliefNow",()=>w.AddColumn(new double[count]));
            Set("impositionUntil",()=>w.AddColumn(new int[count]));
            Set("ideology",()=>new JArray(new object[count]));
            Set("impositionBonus",()=>w.AddColumn(new double[count]));
        }
        public static void Appoint(NativeWorld w,int n,int g)
        {
            var p=w.State["politics"];var old=p["rulers"][n] as JObject;
            w.Column<sbyte>(p["headGroup"])[n]=(sbyte)g;
            var ruler=new JObject{["serial"]=(Scalar.OptionalInteger(old?["serial"])??0)+1,["group"]=g,["since"]=w.State["week"]};
            if(g>=0)ruler["ideology"]=LeaderNames[g*2+(w.Column<byte>(p["leader"])[n*8+g]==1?1:0)];
            p["rulers"][n]=ruler;
        }
        static JObject FiscalInputs(NativeWorld w,int n)
        {
            if(!(w.State["fiscal"] is JObject f) || !(f["on"] is JObject))return null;
            bool On(int k)=>NativeWorld.IntegerAt(w.Column(f["on"]), 5*n+k)!=0;
            double Rate(int k)=>On(k)?w.Column<double>(f["rate"])[n*5+k]:0;
            int goods=Scalar.Integer(w.State["dims"]["nGoods"]);
            JArray Slice(string k,int size)
            {
                var source=w.Column<double>(f[k]);
                var result=new JArray();
                int from=Math.Max(0,n*size);
                int to=Math.Min(source.Length,from+Math.Max(0,size));
                for(int i=from;i<to;i++)result.Add((object)source[i]);
                return result;
            }
            return new JObject{["head"]=Rate(0),["land"]=Rate(1),["profit"]=Rate(3),
                ["income"]=On(4)?Slice("band",3):new JArray(),["duty"]=On(2)?Slice("duty",goods):new JArray()};
        }
        internal static JArray PositionView(NativeWorld w,JArray positions)
            => positions?.Annotation<GovernmentRefresh.Positions>()?.Export(LawRows(w))??positions;

        static JArray BuildPositions(NativeWorld w,int n)
        {
            var laws=LawRows(w);
            var index=IndexLaws(w);
            var order=index.Order;
            var table=new GovernmentRefresh.Positions(laws.Count,LawKeys.Length);
            var positions=new PositionsForNation(w,n);
            var gate=new LawGate(w,laws,index,n);
            var tableLaws=table.Laws;
            var tableValues=table.Values;
            for(int lg=0;lg<order.Length;lg++)
            {
                int start=table.Count;
                var list=order[lg];
                for(int k=0;k<list.Length;k++)
                {
                    int i=list[k];
                    if(!gate.Open(i))continue;
                    int c=table.Count;
                    tableLaws[c]=i;
                    int at=c*8;
                    for(int g=0;g<8;g++)tableValues[at+g]=positions.At(g,i);
                    table.Count=c+1;
                }
                if(start==table.Count)continue;
                table.Weights[table.Groups]=GovernmentRefresh.Weight(LawKeys[lg]);
                table.Starts[++table.Groups]=table.Count;
            }
            var result=new JArray();
            result.AddAnnotation(table);
            return result;
        }

        public static JObject GovernmentPacket(NativeWorld w,bool rebuild=false,int only=-1) =>
            GovernmentInputs(w,rebuild,only,false);

        static JObject GovernmentInputs(NativeWorld w,bool rebuild,int only,bool direct=true)
        {
            var nations=new JArray();var cards=new JArray();
            var packet=new JObject{["week"]=w.State["week"],["nations"]=nations,["cards"]=cards,
                ["laws"]=new JArray(LawKeys),["headMax"]=1.5,["bandMax"]=new JArray(.05,.1,.2)};
            if(!(w.State["politics"] is JObject p) || !(p["cabinet"] is JObject))return packet;
            if(w.State["events"] is JObject ev)
                foreach(var card in ev["cards"] as JArray ?? new JArray())
                    if(Scalar.Text(card["event"])=="L11")cards.Add(new JArray(card["nation"],(card["unit"] as JObject)?["rebels"]??new JArray()));
            var cabinet=w.Column<byte>(p["cabinet"]);
            for(int n=0;n<cabinet.Length;n++)
            {
                if(cabinet[n]==0 || (only>=0 && only!=n))continue;
                if(!(p["rulers"] is JArray))InitHead(w);
                var groups=new JArray();var positions=new JArray();
                bool cached=!rebuild && p["ideology"][n] is JArray;
                if(cached)
                {
                    if(!direct)foreach(var list in PositionView(w,(JArray)p["ideology"][n]))
                        groups.Add(new JObject{["weights"]=new JArray(list.Select(r=>r["weight"])),["values"]=new JArray(list.Select(r=>r["values"]))});
                }
                else if(direct && w.LiveAccounts)positions=BuildPositions(w,n);
                else
                {
                    var laws=LawRows(w);
                    var index=IndexLaws(w);
                    var order=index.Order;
                    var gate=new LawGate(w,laws,index,n);
                    PositionsForNation stance=default;bool bound=false;
                    for(int lg=0;lg<LawKeys.Length;lg++)
                    {
                        var rows=new JArray();
                        var list=order[lg];
                        for(int k=0;k<list.Length;k++)
                        {
                            int i=list[k];
                            var r=laws[i];if(!gate.Open(i))continue;
                            var entry=new JObject{["weight"]=1,["group"]=r["groupName"]??r["group"],["name"]=r["name"]??r["id"]};
                            if(!bound){stance=new PositionsForNation(w,n);bound=true;}
                            var values=new JArray();
                            for(int g=0;g<8;g++)values.Add((object)stance.At(g,i));
                            entry["values"]=values;
                            rows.Add(entry);
                        }
                        if(rows.Count==0)continue;
                        positions.Add(rows);
                        var lists=new JArray();
                        foreach(var added in rows)lists.Add(added["values"]);
                        groups.Add(new JObject{["lg"]=lg,["values"]=lists});
                    }
                }
                JArray Slice(string key)
                {
                    var source=w.Column(p[key]);
                    var result=new JArray();
                    bool party=key=="party";
                    for(int i=n*8;i<n*8+8;i++)
                        if(party)result.Add(NativeWorld.IntegerAt(source,i));
                        else result.Add(NativeWorld.NumberAt(source,i));
                    return result;
                }
                int? tier=null;
                if(direct && p["taxPressure"] is JObject && w.State["fiscal"] is JObject fiscal &&
                    fiscal["on"] is JObject active && w.Column(active) is byte[] enabled)
                {
                    double[] Rates(string k)=>fiscal[k] is JObject marker?w.Column<double>(marker):null;
                    tier=GovernmentRefresh.FiscalTier(n,Scalar.Integer(w.State["dims"]["nGoods"]),
                        enabled,Rates("rate"),Rates("band"),Rates("duty"));
                }
                var nation=new JObject{["n"]=n,["mask"]=cabinet[n],["head"]=w.Column<sbyte>(p["headGroup"])[n],
                    ["ruling"]=w.Column<sbyte>(p["ruling"])[n],["appoint"]=!(p["rulers"][n] is JObject),
                    ["franchise"]=w.Column<byte>(p["law"])[n*21+13],["kind"]=w.Column<byte>(p["governance"])[n],
                    ["clout"]=direct?null:Slice("clout"),["party"]=direct?null:Slice("party"),["votes"]=direct?null:Slice("votes"),["groups"]=groups,
                    ["confidence"]=w.Column<double>(p["confidence"])[n],["relief"]=w.Column<double>(p["confidenceRelief"])[n],
                    ["end"]=w.Column<int>(p["reliefEnd"])[n],["until"]=w.Column<int>(p["impositionUntil"])[n],
                    ["tax"]=!tier.HasValue && p["taxPressure"] is JObject?FiscalInputs(w,n):null};
                if(!cached)nation.AddAnnotation(positions);
                if(direct)nation.AddAnnotation(new GovernmentRefresh.CachedGroups(cached?(JArray)p["ideology"][n]:positions.Annotation<GovernmentRefresh.Positions>()!=null?positions:null,
                    n,w.Column<double>(p["clout"]),w.Column<double>(p["votes"]),w.Column<sbyte>(p["party"])){TaxTier=tier});
                nations.Add(nation);
            }
            return packet;
        }
        public static void RefreshGovernment(NativeWorld w,bool rebuild=true,int only=-1)
        {
            var packet=GovernmentInputs(w,rebuild,only);var result=GovernmentRefresh.Run(packet);
            var p=w.State["politics"];int index=0;
            foreach(var r in result["rows"])
            {
                var nation=packet["nations"][index++];int n=Scalar.Integer(nation["n"]);
                w.Column<byte>(p["insurrection"])[n]=(byte)r["rebels"];
                if(r["appoint"].Type!=JTokenType.Null)Appoint(w,n,Scalar.Integer(r["appoint"]));
                if(p["taxPressure"] is JObject)w.Column<byte>(p["taxPressure"])[n]=(byte)r["tax"];
                w.Column<double>(p["reliefNow"])[n]=Scalar.Real(r["relief"]);
                w.Column<double>(p["impositionBonus"])[n]=Scalar.Real(r["bonus"]);
                if(nation.Annotation<JArray>() is JArray positions)
                {
                    for(int i=0;i<positions.Count;i++)
                    {
                        JToken weight=null;bool got=false;
                        foreach(var row in positions[i])
                        {
                            if(!got){weight=result["weights"][Scalar.Integer(nation["groups"][i]["lg"])];got=true;}
                            row["weight"]=weight;
                        }
                    }
                    p["ideology"][n]=positions;
                }
                w.Column<byte>(p["legitimacy"])[n]=(byte)r["score"];
            }
        }
    }
}
```