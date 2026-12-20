# NativeEvents.Politics.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeEvents.Politics.cs`
- JavaScript reference: `core/progress/triggers.js`
- Model: claude-opus-5-5 (high effort); 9110 tokens in, 20693 out, about $0.45
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

**Note on the reference:** the JavaScript file (`core/progress/triggers.js`) only defines the M01–M07 registry. It does not cover the L01/L02/L03/L06/L10/H05/P5_PETITION cards in this file. The current C# is therefore the behavioural baseline. Every change below keeps its values, evaluation order, floating-point arithmetic and side effects.

## 1. Changes

1. **`FarmStates` per-building lookups (algorithmic + hot-path; est. 3–6× on the building loop, unmeasured).**
   - Before: each producing building did several string-keyed JSON lookups (building index, rows, output good, goods index) and then repeated them inside `BuildingClass`.
   - Now: the result is memoised once per building type for the call (class, good index, or "skip").
   - `s["markets"]`, the building index, rows, the goods index and `nGoods` are each read once, and only at the point the original first needed them.
   - The first time each type is seen, the original expression order is reproduced exactly.
   - The lazy iterator is kept, so `AddUnrest`/`SeedLoans` still see the same interleaving.
2. **`CityShare` in the P5_PETITION all-states loop (allocations + hot-path; est. 2–4× on that loop, unmeasured).**
   - Before: every call allocated two arrays and ran two string `switch`es per profession.
   - Now: the first call runs the original code unchanged and records each profession's city flag and rate. Later calls in the same card reuse those tables and a shared sizes buffer.
   - The arithmetic is identical, including adding zero-rate terms.
   - The old `CityShare(w,state)` signature is kept for other callers.
3. **Building-class memo in L02 B and L06 B (algorithmic; est. 2–3× on those loops, unmeasured).** `BuildingClass` (two index lookups, a rows lookup and `StartsWith` calls) now runs once per distinct type. Null types still go through the original call, so the same exception is thrown.
4. **`WageShock` labour columns (hot-path hoisting; est. 1.5–2× on the labour loop, unmeasured).**
   - Before: `w.Column<double>(labour["wage"])` and `wageMonth` were resolved twice per qualifying profession.
   - Now: both are resolved at exactly the same moments as the original's first qualifying iteration, then reused.
5. **L06 B loan loop (hot-path hoisting; small, est. 1.1×, unmeasured).** `s["buildings"]` and `s["states"]` are hoisted out of the loop. The loop only writes `loan["pausedUntil"]`.
6. **L01 C profession list (allocations; negligible).** The temporary `new[]{"hands","operatives","mechanics"}` is now a static readonly array.

## 2. Risks

- All memoisation assumes `w.Data` (the static tables) does not change during one card resolution, and that `Value`/`BuildingClass` have no side effects. The original code already treats them that way.
- `WageShock` assumes `w.Column<double>` returns the live backing storage. The original in-place `*=` writes already depend on this.
- No public signatures, serialised formats or saved output change.
- No change needs edits to other files.

## 3. Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static readonly string[] StrikeBrokenProfessions={"hands","operatives","mechanics"};

        struct PoliticsFarmType { public bool Skip; public int Cls; public int Good; }

        sealed class PoliticsProfessionTable { public int[] City; public double[] Rate; public double[] Sizes; }

        static int BuildingClass(NativeWorld w,JToken b)
        {
            string type=Scalar.Text(b["type"]);
            if(!(w.Data["buildings"]?["index"]?[type] is JToken i)) return 3;
            var group=Scalar.Text(w.Data["buildings"]["rows"][Scalar.Integer(i)]["group"]);
            if(group==null) return type=="farm"||type=="plantation"?0:type=="mill"||type=="ironworks"?2:3;
            return group.StartsWith("Land",StringComparison.Ordinal)?0:group.StartsWith("Mines",StringComparison.Ordinal)?1:
                group.StartsWith("Works",StringComparison.Ordinal)?2:3;
        }

        // Memoised BuildingClass per type string (data tables are static); null types take the original path.
        static int CachedBuildingClass(NativeWorld w,JToken b,Dictionary<string,int> cache)
        {
            string type=Scalar.Text(b["type"]);
            if(type==null) return BuildingClass(w,b);
            if(cache.TryGetValue(type,out int c)) return c;
            c=BuildingClass(w,b);
            cache[type]=c;
            return c;
        }

        static double[,] FarmOutputByClass(NativeWorld w,JToken s,int count)
        {
            var output=new double[count,4];
            var markets=s["markets"];
            JToken bIndex=null; bool haveBIndex=false;
            JToken bRows=null, gIndex=null;
            int nGoods=0; bool haveNGoods=false;
            Dictionary<string,PoliticsFarmType> cache=null;
            int NGoods()
            {
                if(!haveNGoods) { nGoods=Scalar.Integer(s["dims"]["nGoods"]); haveNGoods=true; }
                return nGoods;
            }
            void Remember(string type,PoliticsFarmType info)
            {
                if(type==null) return;
                (cache??=new Dictionary<string,PoliticsFarmType>())[type]=info;
            }
            foreach(var b in s["buildings"])
            {
                double made=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Made)??0;
                if(!(made>0)) continue;
                if(!haveBIndex) { bIndex=w.Data["buildings"]?["index"]; haveBIndex=true; }
                if(bIndex==null) continue;
                string type=Scalar.Text(b["type"]);
                if(type!=null && cache!=null && cache.TryGetValue(type,out var known))
                {
                    if(known.Skip) continue;
                    int st=Scalar.Integer(b["state"]);
                    output[st,known.Cls]+=made*Value(w,markets,"price",st*nGoods+known.Good);
                    continue;
                }
                if(!(bIndex[type] is JToken i)) { Remember(type,new PoliticsFarmType{Skip=true}); continue; }
                if(bRows==null) bRows=w.Data["buildings"]["rows"];
                string good=Scalar.Text(bRows[Scalar.Integer(i)]["output"]);
                if(good==null) { Remember(type,new PoliticsFarmType{Skip=true}); continue; }
                if(gIndex==null) gIndex=w.Data["goods"]["index"];
                if(!(gIndex[good] is JToken g)) { Remember(type,new PoliticsFarmType{Skip=true}); continue; }
                int state=Scalar.Integer(b["state"]);
                int cls=BuildingClass(w,b);
                int gi=0;
                output[state,cls]+=made*Value(w,markets,"price",state*NGoods()+(gi=Scalar.Integer(g)));
                Remember(type,new PoliticsFarmType{Skip=false,Cls=cls,Good=gi});
            }
            return output;
        }

        static IEnumerable<int> FarmStates(NativeWorld w,int n)
        {
            var s=w.State;
            int count=Scalar.Integer(s["dims"]["nStates"]);
            var output=FarmOutputByClass(w,s,count);
            for(int i=0;i<count;i++)
            {
                if(Value(w,s["states"],"nation",i)!=n) continue;
                double total=output[i,0]+output[i,1]+output[i,2]+output[i,3];
                if(total>0 && output[i,0]>=.5*total) yield return i;
            }
        }

        public static void WageShock(NativeWorld w,int state,double mult)
        {
            var s=w.State; var labour=s["labour"];
            int count=w.Column(s["households"]["cash"]).Length/Scalar.Integer(s["dims"]["nStates"]);
            foreach(var b in s["buildings"])
                if(Scalar.OptionalFlag(b["plot"])!=true && Scalar.Integer(b["state"])==state && Scalar.OptionalInteger(b["ownerType"])!=4 && Scalar.OptionalReal(b["wage"])>0)
                    b["wage"]=Scalar.Real(b["wage"])*mult;
            int p=0;
            while(p<count && Value(w,labour,"wp",p)==0) p++;
            if(p>=count) return;
            var wage=w.Column<double>(labour["wage"]);
            wage[state*count+p]*=mult;
            var wageMonth=w.Column<double>(labour["wageMonth"]);
            wageMonth[state*count+p]*=mult;
            for(p++;p<count;p++) if(Value(w,labour,"wp",p)!=0)
            {
                wage[state*count+p]*=mult;
                wageMonth[state*count+p]*=mult;
            }
        }

        static double CityShare(NativeWorld w,int state)
        {
            PoliticsProfessionTable table=null;
            return CityShare(w,state,ref table);
        }

        static double CityShare(NativeWorld w,int state,ref PoliticsProfessionTable table)
        {
            var pop=w.State["pop"];
            if(Scalar.OptionalFlag(pop?["on"])!=true || !(pop["n"] is JObject)) return 0;
            double all=0,beds=0,urbanBeds=0,urban=0;
            var t=table;
            if(t==null)
            {
                var rows=(JArray)w.Data["professions"]["rows"];
                var people=w.Column<double>(pop["n"]);
                int m=rows.Count;
                var city=new int[m];
                var sizes=new double[m];
                var rates=new double[m];
                for(int p=0;p<m;p++)
                {
                    int i=(state*m+p)*3;
                    double size=sizes[p]=people[i]+people[i+1]+people[i+2];
                    all+=size;
                    string id=Scalar.Text(rows[p]["id"]);
                    city[p]=id switch {
                        "servants"=>-1,
                        "hands" or "operatives" or "mechanics" or "bookkeepers" or "bureaucrats" or "clergymen"
                            or "officers" or "merchants" or "professionals" or "proprietors"=>1,
                        _=>0 };
                    double rate=id switch { "merchants" or "professionals"=>.04,"proprietors"=>1.0/6,"gentry"=>.25,_=>0 };
                    rates[p]=rate;
                    beds+=size*rate;
                    if(city[p]==1) urbanBeds+=size*rate;
                }
                double share=beds>0?urbanBeds/beds:0;
                for(int p=0;p<m;p++) urban+=city[p]==1?sizes[p]:city[p]==-1?share*sizes[p]:0;
                table=new PoliticsProfessionTable{City=city,Rate=rates,Sizes=sizes};
                return all>0?urban/all:0;
            }
            else
            {
                var people=w.Column<double>(pop["n"]);
                var city=t.City; var rates=t.Rate; var sizes=t.Sizes;
                int m=city.Length;
                for(int p=0;p<m;p++)
                {
                    int i=(state*m+p)*3;
                    double size=sizes[p]=people[i]+people[i+1]+people[i+2];
                    all+=size;
                    double rate=rates[p];
                    beds+=size*rate;
                    if(city[p]==1) urbanBeds+=size*rate;
                }
                double share=beds>0?urbanBeds/beds:0;
                for(int p=0;p<m;p++) urban+=city[p]==1?sizes[p]:city[p]==-1?share*sizes[p]:0;
                return all>0?urban/all:0;
            }
        }

        static partial void PoliticalCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice)
        {
            string id=Scalar.Text(card["event"]);
            var s=w.State; var p=s["politics"];
            int n=Scalar.Integer(card["nation"]), week=Scalar.Integer(s["week"]);
            int state=card["unit"]?.Type==JTokenType.Integer?Scalar.Integer(card["unit"]):-1;
            switch(id)
            {
                case "L01": case "L02": case "L03": case "L06": case "L10": case "H05": choices=new JArray("A","B","C"); break;
                case "P5_PETITION": choices=new JArray("A","B"); break;
                case "L07": case "L11":
                    SpecialCard(w,card,ref choices,reasons,scratch,choice);
                    return;
                default:return;
            }
            if(choice==null) return;
            void Add(string key,JObject record) => ((JArray)p[key]).Add(record);
            void Memory(int group,int value,int duration=104) => Add("memory",new JObject {
                ["nation"]=n,["group"]=group,["value"]=value,["until"]=week+duration,["code"]=id=="P5_PETITION"?"petition":id });
            void Window(int lg)
            {
                var windows=w.Column<int>(p["window"]); int i=n*21+lg;
                windows[i]=Math.Max(windows[i],week+52);
            }
            void Modifier(string field,double mult,int weeks,int where=-1) => Add("mods",new JObject {
                ["nation"]=n,["state"]=where,["field"]=field,["cls"]=-1,["mult"]=mult,["until"]=week+weeks,["code"]=id });
            switch(id)
            {
                case "L01":
                    if(choice=="A") Add("strikes",new JObject { ["state"]=state,["until"]=week+4+w.Random["politics"].Int(9),["code"]=id });
                    else if(choice=="B") { WageShock(w,state,1.1); Memory(3,2); }
                    else
                    {
                        Memory(3,-3);
                        NativeMovements.AddUnrest(w,state,15);
                        foreach(string prof in StrikeBrokenProfessions)
                            if(w.Data["professions"]?["index"]?[prof] is JToken index)
                                Add("orgMods",new JObject { ["nation"]=n,["prof"]=index,["add"]=-.1,["since"]=week,
                                    ["decay"]=false,["until"]=week+104,["code"]="strike_broken" });
                    }
                    break;
                case "L02":
                    if(choice=="A") { WageShock(w,state,.95); NativeMovements.AddUnrest(w,state,5); }
                    else if(choice=="B")
                    {
                        double wages=0;
                        var classes=new Dictionary<string,int>();
                        foreach(var b in s["buildings"]) if(Scalar.Integer(b["state"])==state && CachedBuildingClass(w,b,classes)==2)
                            wages+=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Wages)??0;
                        Add("queue",new JObject { ["kind"]="mediate",["nation"]=n,["state"]=state,["perWeek"]=.025*wages,["weeks"]=13 });
                    }
                    else { Memory(0,-3); Modifier("investMult",.8,52); }
                    break;
                case "H05":
                    var grain=w.Data["goods"]["index"]["grain"];
                    if(choice=="A") { NativeMovements.AddUnrest(w,state,-10); Memory(3,-3,52); Memory(4,-3,52); }
                    else if(grain!=null)
                    {
                        if(choice=="B") Add("priceCap",new JObject { ["state"]=state,["good"]=grain,["cap"]=1.25,
                            ["price"]=1.25*(Scalar.OptionalReal(w.Data["goods"]["rows"][Scalar.Integer(grain)]["basePrice"])??1),["until"]=week+26 });
                        else Dispatch(w,reasons,scratch,"override",NationId(w,n),new JObject { ["kind"]="guarantee",
                            ["state"]=w.Data["states"]["rows"][state]["id"],["good"]="grain",["weeks"]=13 },"politics");
                    }
                    Window(6); Window(1);
                    break;
                case "L06":
                    if(choice=="A") { foreach(int farm in FarmStates(w,n)) NativeMovements.AddUnrest(w,farm,-15); Memory(4,-3); }
                    else if(choice=="B")
                    {
                        var buildings=s["buildings"];
                        var statesTok=s["states"];
                        var loanClasses=new Dictionary<string,int>();
                        foreach(var loan in s["credit"]?["loans"] as JArray??new JArray())
                        {
                            if(Scalar.Integer(loan["bType"])!=1) continue;
                            var b=buildings[Scalar.Integer(loan["bId"])];
                            if(Value(w,statesTok,"nation",Scalar.Integer(b["state"]))==n && CachedBuildingClass(w,b,loanClasses)==0)
                                loan["pausedUntil"]=week+104;
                        }
                        Memory(0,-3);
                    }
                    else SeedLoans(w,n,FarmStates(w,n),-1,id);
                    break;
                case "L03":
                    if(choice=="A") Modifier("outMult",.9,520);
                    else SpecialCard(w,card,ref choices,reasons,scratch,choice);
                    break;
                case "L10":
                    if(choice=="B") Modifier("stateTaxMult",.5,260,state);
                    else if(choice=="C") SpecialCard(w,card,ref choices,reasons,scratch,choice);
                    else
                    {
                        NativeMovements.AddUnrest(w,state,-20);
                        if(!(scratch["politicsPin"] is JObject pin)) break;
                        double output=pin["weekOutput"] is JArray arr?Scalar.Real(arr[n]):Value(w,pin,"weekOutput",n);
                        double paid=13*(.006*output*Value(w,p,"campaignCostMult",n));
                        if(!(paid>0)) break;
                        PayHouseholds(w,n,state,paid,false);
                        if(s["fiscal"] is JObject fiscal)
                        {
                            w.Column<double>(s["flows"]["spendWeek"])[18*n+13]+=paid;
                            w.Column<double>(fiscal["spendTotal"])[18*n+13]+=paid;
                            w.Column<double>(fiscal["spendMonth"])[n]+=paid;
                        }
                    }
                    break;
                case "P5_PETITION":
                    if(choice=="A")
                    {
                        int demand=(int)Value(w,p,"demand",n*8+5,-1);
                        Window(demand>=0 && Scalar.Text(w.Data["laws"]["rows"][demand]["group"])=="franchise"?13:10);
                    }
                    else { Memory(5,-2); Memory(3,-1); }
                    bool found=false; int first=-1;
                    PoliticsProfessionTable profTable=null;
                    for(int i=0;i<Scalar.Integer(s["dims"]["nStates"]);i++)
                    {
                        if(Value(w,s["states"],"nation",i)!=n) continue;
                        if(first<0) first=i;
                        if(CityShare(w,i,ref profTable)<.3) continue;
                        found=true;
                        NativeMovements.AddUnrest(w,i,10);
                    }
                    if(!found)
                    {
                        string capital=Scalar.Text(w.Data["nations"]["rows"][n]["capital"]);
                        int where=capital==null?first:Scalar.OptionalInteger(w.Data["states"]["index"][capital])??first;
                        if(where>=0) NativeMovements.AddUnrest(w,where,10);
                    }
                    break;
            }
        }
    }
}
```