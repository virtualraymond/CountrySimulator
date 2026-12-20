# TransportViewsOverseas.cs (act)

- C# file: `Unity/Assets/Simulation/Native/TransportViewsOverseas.cs`
- JavaScript reference: `ui/screens/overseas.js`
- Model: claude-opus-5-5 (high effort); 14401 tokens in, 40562 out, about $0.87
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked by expected gain. All estimates are unmeasured.

1. **Algorithmic / hoisting: decode each `D(...)` array once per call.** The original re-decoded `o["normal"]`, `o["shipped"]`/`o["bought"]`, `o["price"]`, `o["ref"]`, `o["purse"]`, `o["normalPurse"]`, `services.price`, `pop.year`, `pop.lastYear` and `labour.wage` on every good, region, port or state. Each is now decoded lazily on first use, in the same order as the original, and the result is reused. Each array goes from (regions × goods) or (owned states) decodes to one. Estimate: **10–100×** on the decode share of this view, unmeasured.
2. **Allocations / data layout: build the JSON directly.** Every `JObject.FromObject(new {...})` (anonymous type, reflection serializer, `JTokenWriter`, deep copy of nested `JArray`s) is replaced by direct `JObject`/`JValue` construction. Properties keep the same order, values, token types and boxed value types (`int` stays a boxed `int`, nulls are Null tokens). Estimate: **3–10×** on object construction, unmeasured.
3. **Caching: `Par` per history snapshot.** `Par(x.par, n)` was recomputed for every snapshot × good × region, and again for the quarter series. It is now computed at most once per snapshot. `history` is copied to an array once, which removes the LINQ `Select`/`Skip` enumerators, closures and temporary arrays. Estimate: **2–4×** on the history series, unmeasured.
4. **Indexes: owned-state mask.** `Own(w,n,s)` is evaluated once per state into a bool mask. Buildings and routes reuse it, falling back to `Own` only for out-of-range ids. `Enumerable.Range(...).Where(...).ToArray()` and its closure are gone. Estimate: **1.5–3×** on the buildings loop, unmeasured.
5. **Hashing / caching: sea zones.** `(string)state["seaZone"]` is cached per state and shared between `Migration` and the port loop. It was re-read for every (region × owned state) pair in both. Estimate: **~2×** on the sail lookups, unmeasured.
6. **Sorting without LINQ or JToken key reads.**
   - Ports use a stable insertion sort on precomputed `(weeks, freight ?? +∞)` keys, with the same `double.CompareTo` semantics.
   - Routes are collected per region and sorted once with an index-tie-broken comparer, matching LINQ's stable descending-flow then `InvariantCulture` key order.
   - Route keys are still computed at the end, in the original order.
   - This drops the extra `JArray` rebuild and deep clone.

   Estimate: **1.5–3×** on the sorts, unmeasured.
7. **Allocations: smaller removals.** `Outputs.Any(lambda)` becomes a `foreach`, keeping the same `ArgumentNullException` on null. The per-iteration `Flow` closure is removed. The table lookups `t["states"]`, `t["goods"]`, `o["side"]` and `o["status"]`, the goods count and the 52-week ring offset are hoisted. The status array is now static. The ring is still summed in the same order. Estimate: **1.1–1.3×**, unmeasured.

## Risks

- **`D`, `Own`, `Par`, `At` and the `GameTables` indexers must be pure for a given world and tick** (no side effects, same result on repeat calls). Calls are deduplicated on that assumption; the first call of each still happens at the original point.
- **`JObject.FromObject` uses `JsonConvert.DefaultSettings`; direct construction does not.** If the project sets global settings that change how these values serialize (for example `NullValueHandling.Ignore`, or custom double/string converters), output would differ. With default settings it is identical.
- **If `Name(...)` returns a parentless `JToken`, it is deep-cloned.** The original serializer copied it, so the content is the same.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TransportViews
    {
        static readonly string[] OsStatus={"normal","glut","thin","barter"};

        static double Par(double[] values,int n) => n>=0 && n<values.Length && values[n]!=0?values[n]:1;
        static double Sail(JToken region,JToken state)
        {
            string zone=(string)state["seaZone"];
            return string.IsNullOrEmpty(zone)?-1:(double?)region["sailWeeks"]?[zone]??-1;
        }

        // Same as Sail with the state's sea zone already read.
        static double OsSail(JToken region,string zone) =>
            string.IsNullOrEmpty(zone)?-1:(double?)region["sailWeeks"]?[zone]??-1;

        // Cached (string)t["states"][s]["seaZone"].
        static string OsZone(GameTables t,int s,string[] zone,bool[] known)
        {
            bool inRange=s>=0 && s<known.Length;
            if(inRange && known[s]) return zone[s];
            JToken st=t["states"][s];
            string z=(string)st["seaZone"];
            if(inRange) { zone[s]=z; known[s]=true; }
            return z;
        }

        // Token builders equivalent to what JObject.FromObject produces for these values.
        static JToken OsTok(string s) => s==null?JValue.CreateNull():new JValue(s);
        static JToken OsTok(JToken x) => x==null?JValue.CreateNull():x.Parent==null?x.DeepClone():x;
        static JToken OsTok(object o) => o==null?JValue.CreateNull():o is JToken j?OsTok(j):JToken.FromObject(o);
        static JToken OsNum(double? v) => v.HasValue?new JValue(v.Value):JValue.CreateNull();

        static JObject OsFlow(double[] a,int i) => new JObject {["out"]=a[i],["in"]=a[i+1],["back"]=a[i+2]};

        static int OsPortCmp(double wa,double fa,double wb,double fb)
        {
            int c=wa.CompareTo(wb);
            return c!=0?c:fa.CompareTo(fb);
        }

        struct OsRoute
        {
            public JObject X;
            public double Flow;
        }

        sealed class OsRouteOrder : IComparer<int>
        {
            public double[] Flow;
            public string[] Key;
            public int Compare(int a,int b)
            {
                int c=Flow[a].CompareTo(Flow[b]);
                if(c!=0) return -c;
                c=StringComparer.InvariantCulture.Compare(Key[a],Key[b]);
                if(c!=0) return c;
                return a-b;
            }
        }

        static JObject Migration(NativeWorld w,GameTables t,int[] own,double par) =>
            Migration(w,t,own,par,new string[0],new bool[0]);

        static JObject Migration(NativeWorld w,GameTables t,int[] own,double par,string[] zone,bool[] zoneKnown)
        {
            var pop=w.State["pop"];
            if(!On(pop?["on"])) return new JObject {["on"]=false};
            var date=new GameDate((int)w.State["week"],(int?)w.State["startYear"]??1836);
            double y=date.Year+date.WeekOfYear/52.0;
            var states=new JArray();
            var meta=w.Data["populationMeta"];
            var labour=w.Data["labourParams"];
            int ha=(int)meta["ha"];
            string hands=ha<0?null:(string)meta["ids"][ha];
            int hp=Array.IndexOf(labour["ids"].Values<string>().ToArray(),hands);
            double total=0;
            int count=0;
            double[] year=null,last=null,wages=null;
            bool haveYears=false,haveWages=false;
            int nP=0;
            foreach(int s in own)
            {
                if(!haveYears)
                {
                    year=D(w,pop["year"]);
                    last=D(w,pop["lastYear"]);
                    haveYears=true;
                }
                int i=8*s+5;
                if(year[i]+year[i+1]+year[i+2]+last[i]+last[i+1]+last[i+2]>0)
                {
                    string sid=(string)t["states"][s]["id"];
                    var fy=OsFlow(year,i);
                    var fl=OsFlow(last,i);
                    states.Add(new JObject {["state"]=OsTok(sid),["year"]=fy,["last"]=fl});
                }
                if(hp<0) continue;
                if(!haveWages)
                {
                    wages=D(w,w.State["labour"]["wage"]);
                    nP=(int)labour["nP"];
                    haveWages=true;
                }
                double wage=wages[s*nP+hp];
                if(wage>0) { total+=wage;count++; }
            }
            var regions=new JArray();
            double? handWageRef=(double?)pop["ref"]?["handWage"];
            foreach(var r in meta["regions"])
            {
                string region=(string)r["id"];
                var row=r["row"];
                double sail=-1,there=0,push=1;
                foreach(int s in own)
                {
                    double weeks=OsSail(row,OsZone(t,s,zone,zoneKnown));
                    if(weeks>=0 && (sail<0 || weeks<sail)) sail=weeks;
                }
                if(r["prof"] is JObject prof)
                {
                    if(handWageRef>0)
                    {
                        double start=(double)prof["wRef"][0],end=(double)prof["wRef"][1];
                        double wage=start+(end-start)*Math.Max(0,Math.Min(1,(y-1836)/64));
                        double land=(double?)prof["land"]??0;
                        if(land>0 && y>(double)prof["landTo"])
                        {
                            double zero=(double)prof["landZero"];
                            land=y>=zero?0:land*(zero-y)/(zero-(double)prof["landTo"]);
                        }
                        there=(wage*handWageRef.Value+land*handWageRef.Value)/par;
                    }
                    if(prof["push"] is JObject p)
                    {
                        bool hungry=(string)p["kind"]=="hungry";
                        var period=hungry?pop["hungry"]?[region]:p;
                        if(period is JObject && y>=(double)period["from"] && y<(double)period["to"]+(hungry?0:1))
                            push=(double)p["mult"];
                    }
                }
                var name=Name(row);
                regions.Add(new JObject {["region"]=OsTok(region),["name"]=OsTok(name),["there"]=there,["push"]=push,["sail"]=sail});
            }
            double? homeMonth=count>0?(double?)(total/count*52/12):null;
            return new JObject {["on"]=true,["states"]=states,["hands"]=OsTok(hands),["homeMonth"]=OsNum(homeMonth),
                ["regions"]=regions,["handWageRef"]=OsNum(handWageRef)};
        }

        void Overseas(NativeWorld w,int n,GameTables t,Recipes recipes,JObject view)
        {
            var state=w.State;
            var statesTab=t["states"];
            int nStates=statesTab.Count;
            var ownMask=new bool[nStates];
            int ownCount=0;
            for(int s=0;s<nStates;s++)
                if(Own(w,n,s)) { ownMask[s]=true;ownCount++; }
            var own=new int[ownCount];
            for(int s=0,k=0;s<nStates;s++)
                if(ownMask[s]) own[k++]=s;
            double par=state["nations"]["par"] is JObject p?Par(D(w,p),n):1;
            var zone=new string[nStates];
            var zoneKnown=new bool[nStates];
            var migration=Migration(w,t,own,par,zone,zoneKnown);
            view["migration"]=migration;
            var regions=new JArray();
            view["regions"]=regions;
            if(!(state["continent"]?["overseas"] is JObject o)) return;
            var graph=new RouteUnits(t);
            var goodsTab=t["goods"];
            int ship=recipes.ServiceIndex("shipping"),grain=goodsTab.IndexOf("grain");
            var levels=new double[nStates];
            var steam=new bool[nStates];
            foreach(JObject b in state["buildings"])
            {
                int s=(int)b["state"];
                if(!(s>=0 && s<nStates?ownMask[s]:Own(w,n,s))) continue;
                if(ship>=0)
                {
                    var outs=recipes.ForBuilding(b).Outputs;
                    if((object)outs==null) throw new ArgumentNullException("source");
                    bool makes=false;
                    foreach(var x in outs)
                        if(x.IsService && x.Index==ship) { makes=true;break; }
                    if(makes) levels[s]+=(double)b["capacity"];
                }
                if((string)b["type"]=="port" && !On(b["closed"]) && Open(b)>0 && b["method"]?.Type==JTokenType.String &&
                    ((string)b["method"]).IndexOf("sail",StringComparison.OrdinalIgnoreCase)<0) steam[s]=true;
            }

            int nGoods=goodsTab.Count;
            var sideTok=o["side"];
            var marker=o["status"] as JObject;
            double[] normArr=null,shipArr=null,boughtArr=null,priceArr=null,refArr=null,purseArr=null,normalPurseArr=null,svcPrice=null;
            var gIds=new string[nGoods];
            var gKnown=new bool[nGoods];
            var hist=history?.ToArray();
            int hn=hist?.Length??0;
            var hPar=new double[hn];
            var hOk=new bool[hn];
            double HPar(int j)
            {
                if(!hOk[j]) { hPar[j]=Par(hist[j].par,n);hOk[j]=true; }
                return hPar[j];
            }
            var portObj=new List<JObject>();
            var portW=new List<double>();
            var portF=new List<double>();
            var routeArrs=new List<JArray>();
            var routeLists=new List<List<OsRoute>>();

            foreach(var row in t.Rows("overseas_regions"))
            {
                int r=regions.Count;
                var goods=new JArray();
                double shipped=0,normal=0;
                for(int g=0;g<nGoods;g++)
                {
                    int i=r*nGoods+g,side=At(w,sideTok,i);
                    if(side==0) continue;
                    if(normArr==null) normArr=D(w,o["normal"]);
                    double moved=0,norm=normArr[i];
                    double[] ring;
                    if(side>0) { if(shipArr==null) shipArr=D(w,o["shipped"]);ring=shipArr; }
                    else { if(boughtArr==null) boughtArr=D(w,o["bought"]);ring=boughtArr; }
                    int b0=i*52;
                    for(int k=0;k<52;k++) moved+=ring[b0+k];
                    if(side>0) { shipped+=moved;normal+=norm; }
                    int code=marker!=null?At(w,marker,i):0;
                    if(!gKnown[g]) { gIds[g]=(string)goodsTab[g]["id"];gKnown[g]=true; }
                    string gid=gIds[g];
                    if(priceArr==null) priceArr=D(w,o["price"]);
                    double price=priceArr[i]/par;
                    if(refArr==null) refArr=D(w,o["ref"]);
                    double refPrice=refArr[i]/par;
                    JToken share=norm>0?new JValue(moved/norm):JValue.CreateNull();
                    string st=code>=0 && code<OsStatus.Length?OsStatus[code]:"normal";
                    if(hist==null) throw new ArgumentNullException("source");
                    var h=new JArray();
                    for(int j=0;j<hn;j++)
                    {
                        var x=hist[j];
                        h.Add(new JValue(x.price[i]/HPar(j)));
                    }
                    goods.Add(new JObject {["good"]=OsTok(gid),["side"]=side>0?"buys":"sells",["price"]=price,["normal"]=refPrice,
                        ["share"]=share,["status"]=st,["history"]=h});
                }

                portObj.Clear();portW.Clear();portF.Clear();
                foreach(int s in own)
                {
                    double weeks=OsSail(row,OsZone(t,s,zone,zoneKnown));
                    if(weeks<0 || levels[s]<=0) continue;
                    double? freight=null;
                    if(ship>=0 && grain>=0)
                    {
                        double units=graph.SeaUnitsOf(grain,new RouteUnits.Voyage {SailWeeks=weeks,Steam=steam[s]});
                        if(svcPrice==null) svcPrice=D(w,state["services"]["price"]);
                        freight=units*svcPrice[s*recipes.ServiceCount+ship];
                    }
                    string sid=(string)statesTab[s]["id"];
                    var po=new JObject {["state"]=OsTok(sid),["sailWeeks"]=weeks,["steam"]=steam[s],["freight"]=OsNum(freight)};
                    double fk=freight??double.PositiveInfinity;
                    int at=portObj.Count;
                    while(at>0 && OsPortCmp(weeks,fk,portW[at-1],portF[at-1])<0) at--;
                    portObj.Insert(at,po);portW.Insert(at,weeks);portF.Insert(at,fk);
                }
                var portsArr=new JArray();
                for(int k=0;k<portObj.Count;k++) portsArr.Add(portObj[k]);

                var prospects=migration["regions"]?[r];
                string rid=(string)row["id"];
                var rname=Name(row);
                if(purseArr==null) purseArr=D(w,o["purse"]);
                double purse=purseArr[r]/par;
                if(normalPurseArr==null) normalPurseArr=D(w,o["normalPurse"]);
                double normalPurse=normalPurseArr[r]/par;
                JToken appetite=normal>0?new JValue(shipped/normal):JValue.CreateNull();
                int q0=Math.Max(0,history.Count-13);
                var quarter=new JArray();
                for(int j=q0;j<hn;j++)
                {
                    var x=hist[j];
                    quarter.Add(new JValue(x.purse[r]/HPar(j)));
                }
                var routesArr=new JArray();
                double sail=(double?)prospects?["sail"]??(portObj.Count>0?(double?)portW[0]:null)??-1;
                var result=new JObject {["id"]=OsTok(rid),["name"]=OsTok(rname),["purse"]=purse,["normalPurse"]=normalPurse,
                    ["appetite"]=appetite,["goods"]=goods,["ports"]=portsArr,["quarter"]=quarter,["routes"]=routesArr,["sail"]=sail};
                if(prospects!=null) result["wage"]=prospects["there"];
                regions.Add(result);
                routeArrs.Add(routesArr);
                routeLists.Add(null);
            }

            foreach(var route in NativeWorld.RouteView(state["trade"]?["routes"],overseas:true) as JArray??new JArray())
            {
                int dst=(int)route["dst"],src=(int)route["src"];
                bool outgoing=dst<0;
                int s=outgoing?src:dst,r=-1-(outgoing?dst:src);
                if(s<0 || r<0 || r>=regions.Count) continue;
                int trader=(int)route["nation"];
                var good=goodsTab[(int)route["good"]];
                var stTok=statesTab[s];
                var sname=Name(stTok);
                string sid=(string)stTok["id"];
                bool mine=s<nStates?ownMask[s]:Own(w,n,s);
                string gid=(string)good["id"];
                bool blocked=On(route["blocked"]);
                double flow=(double?)route["flow"]??0;
                var x=new JObject {["state"]=OsTok(sname),["stateId"]=OsTok(sid),["mine"]=mine,["goodId"]=OsTok(gid),
                    ["nation"]=new JValue((object)trader),["outgoing"]=outgoing,["blocked"]=blocked,["flow"]=flow};
                if(good["name"]!=null) x["good"]=good["name"];
                if(route["key"]!=null) x["key"]=route["key"];
                if(trader>=0 && trader<t["nations"].Count && t["nations"][trader]["name"]!=null) x["trader"]=t["nations"][trader]["name"];
                var list=routeLists[r];
                if(list==null) { list=new List<OsRoute>();routeLists[r]=list; }
                list.Add(new OsRoute {X=x,Flow=flow});
            }

            OsRouteOrder order=null;
            for(int r=0;r<routeArrs.Count;r++)
            {
                var list=routeLists[r];
                if(list==null) continue;
                int c=list.Count;
                var flows=new double[c];
                var keys=new string[c];
                for(int k=0;k<c;k++) flows[k]=list[k].Flow;
                for(int k=0;k<c;k++) keys[k]=(string)list[k].X["key"]??"undefined";
                var idx=new int[c];
                for(int k=0;k<c;k++) idx[k]=k;
                if(c>1)
                {
                    if(order==null) order=new OsRouteOrder();
                    order.Flow=flows;order.Key=keys;
                    Array.Sort(idx,order);
                }
                var arr=routeArrs[r];
                for(int k=0;k<c;k++) arr.Add(list[idx[k]].X);
            }
        }
    }
}
```