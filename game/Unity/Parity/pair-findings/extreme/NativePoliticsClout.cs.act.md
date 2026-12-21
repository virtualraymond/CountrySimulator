# NativePoliticsClout.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticsClout.cs`
- JavaScript reference: `core/politics/groups.js`
- Model: claude-opus-5-5 (high effort); 21715 tokens in, 8165 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Tech lookups in `Knows` hoisted (algorithmic / hot-path).** Each of the 4×N calls used to repeat `data["techs"]`, the `index[id]` lookup, `Scalar.Integer`, `state["nations"]["tech"]` and `tech["rows"].Count()`. That last call is LINQ; on a non-`ICollection<JToken>` it walks every row. These are now resolved once per id before the nation loop, and the loop does one `At` per check. Estimated 5–50× on that part, depending on how `rows` is stored (unmeasured).
2. **Law indices hoisted (hot-path / data layout).** `Scalar.Integer(c["L"][name])` used to run 8 times per nation through two string-keyed lookups. The 7 indices are now resolved once into an `int[]`. The `FRANCHISE` value is taken from the law value already read, so the duplicate `LawAt` call is gone. Estimated 2–4× on law reads (unmeasured).
3. **Per-nation allocations removed (allocations).** The two `new[]{...}` arrays per nation, their `foreach` loops and the growable `List<double>` + `ToArray()` copy are replaced by direct indexed writes into one presized `double[N*22]`. The final array has the same length and order. Estimated 1.5–3× on packet build, and zero GC per nation (unmeasured).
4. **Invariant JSON paths hoisted (hot-path).** The `state["security"]?["police"]?["size"]` chain, `home_affairs`, `schools`, `health` and the `nations` columns are each looked up once, not once per nation. Estimated 1.3–2× on the per-nation body (unmeasured).
5. **LINQ `Select` + delegate removed (allocations).** `optional.Select(ReadColumn).ToArray()` became a plain loop over the same local function. There is no delegate, closure object or iterator any more, and the call order is unchanged. Small, estimated ~1.1× on that statement (unmeasured).
6. **Profession table tokens hoisted (hot-path).** `c["V3TYPE"]`, `c["V3STRATA"]` and `c["V3_FARM"]` are read once rather than once per profession. Small (unmeasured).

Overall, `CountPacket` should be several times faster. The total effect on `Count` depends on the cost of `kernel.Count` and `ElectionStep`, which this file cannot change.

I left these alone on purpose, because `Get`/`At` semantics are defined elsewhere and changing them could alter results:
- the `Get("elected",k)` loop;
- the one-time `Values<double>().ToArray()` copy, which keeps its exact behaviour on length mismatch.

## Risks

- **Tech, law and profession hoisting:** results are identical for well-formed data. With malformed tables (for example a tech index present but `rows` missing), the same exception is now thrown a little earlier inside `CountPacket`. Nothing has been written to `pass` or the world at that point, so there are no observable side-effect differences.
- **All other changes:** none.

```csharp
using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void RebuildMembership(NativeWorld w) => new GroupContext(w).Count(null,null);
        public static void Clout(NativeWorld w,JArray reasons,JObject scratch) => new GroupContext(w).Count(reasons,scratch);
        sealed partial class GroupContext
        {
            static readonly string[] CountLaws={"LAND_REFORM","EDUCATION","BUREAUCRACY","CHURCH_AND_STATE","PRESS","FRANCHISE","ECONOMIC_SYSTEM"};
            static readonly string[] CountTechs={"S-PT12","S-PT5","S-ED4","S-PT10"};
            const int FranchiseSlot=5;
            const int PolicyWidth=22;

            int Law(string name)=>Scalar.Integer(c["L"][name]);
            int LawAt(int n,string name)=>(int)Get("law",n*21+Law(name));
            int Row(int lg,int step)=>(int)At(info["rowOf"][lg],step,-1);
            bool Knows(int n,string id)
            {
                var tech=data["techs"];
                return tech?["index"]?[id]!=null && At(state["nations"]["tech"],n*tech["rows"].Count()+Scalar.Integer(tech["index"][id]))==1;
            }
            static bool Exists(JToken token)=>token!=null && token.Type!=JTokenType.Null;
            JObject CountPacket(JObject pin,JObject scratch,Ledger.Simulation.Clout.Pass pass)
            {
                var policy=new double[N*PolicyWidth]; var nations=state["nations"];
                int at=0;
                if(N>0)
                {
                    // Invariant lookups, resolved once (same tokens the per-nation code read each time).
                    var lawIdx=new int[CountLaws.Length];
                    for(int j=0;j<CountLaws.Length;j++) lawIdx[j]=Law(CountLaws[j]);
                    var lawVal=new int[CountLaws.Length];

                    var tech=data["techs"];
                    var techKnown=new bool[CountTechs.Length];
                    var techOffset=new int[CountTechs.Length];
                    int techRows=0; bool techRowsRead=false;
                    JToken techCol=null;
                    for(int j=0;j<CountTechs.Length;j++)
                    {
                        string id=CountTechs[j];
                        if(tech?["index"]?[id]!=null)
                        {
                            techKnown[j]=true;
                            if(!techRowsRead){techRows=tech["rows"].Count();techCol=state["nations"]["tech"];techRowsRead=true;}
                            techOffset[j]=Scalar.Integer(tech["index"][id]);
                        }
                    }

                    var policing=nations["policing"];
                    var internalSecurity=nations["internalSecurity"];
                    var healthSystem=nations["healthSystem"];
                    var security=state["security"];
                    var policeSize=security?["police"]?["size"];
                    var homeSize=security?["home_affairs"]?["size"];
                    var healthTok=state["health"];
                    var healthSize=healthTok?["size"];
                    var healthFood=healthTok?["food"];
                    var schoolsTok=state["schools"];
                    var schoolsLevel=schoolsTok?["level"];
                    var schoolsSize=schoolsTok?["size"];

                    for(int n=0;n<N;n++)
                    {
                        int lawBase=n*21;
                        for(int j=0;j<lawIdx.Length;j++)
                        {
                            int v=(int)Get("law",lawBase+lawIdx[j]);
                            lawVal[j]=v;
                            policy[at++]=v;
                        }
                        double police=At(policing,n),home=At(internalSecurity,n);
                        double ps=Math.Max(1,At(policeSize,n));
                        double hs=Math.Max(1,At(homeSize,n));
                        double health=At(healthSystem,n),size=At(healthSize,n);
                        int fr=lawVal[FranchiseSlot];
                        var confidence=fr==0?0:(1-Get("confidence",n,1))*Math.Max(0,(fr==1?.8:1)-Get("reliefNow",n));
                        policy[at++]=Get("cabinet",n);
                        policy[at++]=At(schoolsLevel,n);
                        policy[at++]=At(schoolsSize,n);
                        policy[at++]=At(healthFood,n);
                        policy[at++]=confidence;
                        policy[at++]=police==1?.05*ps:0;
                        policy[at++]=police==3?.1*ps:0;
                        policy[at++]=home==1?.05*hs:0;
                        policy[at++]=home==1?-.25:home==2?.25:0;
                        policy[at++]=health==1?2:health==2?6:-1;
                        policy[at++]=(health==1||health==2)&&size>0?.1*Math.Max(1,Math.Min(5,size)):0;
                        for(int j=0;j<CountTechs.Length;j++)
                            policy[at++]=techKnown[j] && At(techCol,n*techRows+techOffset[j])==1?1:0;
                    }
                }
                var jobs=new JArray();
                var v3type=c["V3TYPE"]; var v3strata=c["V3STRATA"]; var v3farm=c["V3_FARM"];
                foreach(var prof in data["professions"]["rows"])
                {
                    string id=Scalar.Text(prof["id"]),type=Scalar.Text(v3type[id])??"";
                    jobs.Add(new JArray(id,type,Scalar.Text(v3strata[type])??"lower",Scalar.OptionalReal(v3farm[id])??0));
                }
                var fix=p["fix"] as JObject;
                var h=state["households"];
                JToken[] optional={h["wl"],state["health"]?["solAdd"],h["fE"],p["rad"],p["loy"],
                    fix?["sol"],fix?["lit"],fix?["city"],fix?["clout"],scratch?["localSupport"]};
                double[] ReadColumn(JToken token)=>Exists(token)?NativeMovements.Numbers(world,token):null;
                pass.Policy=policy;
                pass.Owners=ReadColumn(owner);
                pass.Heads=ReadColumn(pin["heads"]);
                pass.Literacy=ReadColumn(pin["lit"]);
                pass.City=ReadColumn(pin["city"]);
                var columns=new double[optional.Length][];
                for(int i=0;i<optional.Length;i++) columns[i]=ReadColumn(optional[i]);
                pass.Optional=columns;
                if(pass.Optional[9]!=null)pass.Optional[9]=(double[])pass.Optional[9].Clone();
                return new JObject { ["week"]=week,["professions"]=jobs,["mods"]=p["orgMods"],
                    ["boosts"]=p["orgMult"] as JArray??new JArray() };
            }
            public void Count(JArray reasons,JObject scratch)
            {
                var pin=(JObject)scratch?["politicsPin"]??Inputs();
                if(scratch!=null)
                {
                    p["leanNow"]=0;
                    if(Scalar.Integer(p["started"])==0)
                    {
                        NativeMovements.Numbers(world,pin["lit"]).CopyTo(world.Column(p["lit0"]),0);
                        pin["city"].Values<double>().ToArray().CopyTo(world.Column(p["city0"]),0);
                        Draw(reasons,pin,true);p["started"]=1;
                    }
                    var tiers=new byte[N];
                    for(int n=0;n<N;n++) Taxes(n,out tiers[n]);
                    p["taxPressure"]=world.AddColumn(tiers);
                }
                int size=N*8;
                var kernel=new Ledger.Simulation.Clout();
                var pass=new Ledger.Simulation.Clout.Pass();
                kernel.Count(CountPacket(pin,scratch,pass),NativeData.Tables(data),pass);
                pass.Lean.CopyTo(world.Column(p["lean"]),0);
                var support=pass.Support;
                pass.Supporters.CopyTo(world.Column(p["supporters"]),0);
                if(scratch==null){p["memberShares"]=world.AddColumn(support);return;}
                scratch["localSupport"]=world.LiveAccounts?world.AddColumn(support):new JArray(support);
                var ballots=pass.Ballots;
                var detail=pass.Details;
                var elected=new bool[N];
                for(int n=0;n<N;n++)elected[n]=ElectionStep(world,reasons,scratch,n,ballots);
                var shares=kernel.Shares(NativeMovements.Numbers(world,p["elected"]));
                shares.Shares.CopyTo(world.Column(p["clout"]),0);
                shares.State.CopyTo(world.Column(p["weightS"]),0);
                scratch["politicsWPG"]=world.LiveAccounts?world.AddColumn(shares.Profession):new JArray(shares.Profession);
                scratch["politicsWSPG"]=world.LiveAccounts?world.AddColumn(shares.Local):new JArray(shares.Local);
                var rows=detail.Rows;
                for(int k=0;k<size;k++)rows[k].Election=Get("elected",k);
                if(world.LiveAccounts)
                {
                    var marker=new JArray();
                    marker.AddAnnotation(detail);
                    p["cloutDetail"]=marker;
                }
                else p["cloutDetail"]=detail.Export();
                for(int n=0;n<N;n++)UpdateGovernment(world,reasons,scratch,n,elected[n]);
                p["memberShares"]=world.AddColumn(support);
            }
        }
    }
}
```