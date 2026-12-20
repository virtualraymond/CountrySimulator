# NativeDiplomacy.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeDiplomacy.cs`
- JavaScript reference: `core/politics/diplomacy.js`
- Model: claude-opus-5-5 (high effort); 24154 tokens in, 12001 out, about $0.34
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

This is command-side code: it runs per order or validation check, not per simulation tick. No order-of-magnitude change is available here without changing data layout in other files (see Risks). The changes below are constant-factor gains. All speedups are estimates and unmeasured.

1. **`Embargo` – hot-path restructuring and allocations.** The original called `Id(a)`/`Id(b)` (two table lookups plus a string read) up to four times per override inside a LINQ closure. It also allocated an empty `JArray` when no overrides existed. Now the ids are resolved lazily once per call, each override's `nation` text is read once, and the loop is an indexed `for`. The empty-array allocation is skipped (an empty array always answered false). Expected ~3–6× for this check (unmeasured).
2. **`Mutual` / `Share` / `Book` – hoisting and data layout.** The per-good `year?[…] ?? 0` null checks and index multiplications are replaced by one null check and running base offsets over the `double[]`. The summation order and the `(x+y)` grouping are unchanged. When no trade book exists, the result is 0 immediately, which is identical to the old all-zero sum. Expected ~2–4× on the O(N·G) trade-share pass (unmeasured).
3. **LINQ in `EmbassyError`, `Validate`, `Retaliate` and `Order` (truce) – allocations.** Every `Any`, `FirstOrDefault`, `Where` and `Enumerable.Range().Select()` is replaced by an indexed loop over the `JArray`. The original LINQ path is kept as a fallback when the token is not a `JArray`, so error behaviour is the same. Truce still builds fresh arrays, and `JArray.Add` still clones parented tokens exactly as before. Expected ~2× for these paths, with no closure or enumerator allocations (unmeasured).
4. **`Pair` – hot-path restructuring.** It used to call `Scalar.Integer` up to four times. Now `left` is read once, the function returns early when `left` matches neither nation, and `right` is read once. Tokens are read in the same cases as before, so the results and exceptions are the same. Expected ~1.5–2× per war/warPts scan (unmeasured).
5. **`Retaliate` best-good scan – hot-path restructuring.** `Book(b,a,k)` was evaluated twice per good; the value is now read once from a hoisted base offset. Expected ~2× for that loop (unmeasured).
6. **`ProposalError` threshold – data layout.** The lookup in the static `JObject` (string-keyed, not thread-safe) plus `Scalar.Real` becomes a `switch` returning the same double values. The `Thresholds` field is kept in case other partial files use it. Expected small gain (unmeasured).
7. **`AtLimit` – hoisting.** `tables["techs"]` is fetched once instead of once per tech. The original short-circuit order is kept: the known-tech check runs first, then the id prefix. Expected small gain (unmeasured).

## Risks

None. Every change keeps the same values, floating-point order, token evaluation order on success paths, and exception sources. Where a token might not be a `JArray`, the original LINQ path runs unchanged.

Larger gains would need changes in other files, so they are not done here:
- Cache nation ids and admin-tech indices per `GameTables`, which needs a guarantee that the tables are immutable.
- Replace the `JObject`-based wars, warPts and overrides lists with typed structs.
- Pass a precomputed monthly-shares matrix into `Share`, as the JS `monthlyShares` does.

```csharp
using System;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        readonly NativeWorld w;
        readonly GameTables tables;
        readonly JObject state, d, nations, politics, scratch;
        readonly JArray reasons;
        readonly int N,G,week,player;
        readonly double[] year;

        internal NativeDiplomacy(NativeWorld world, JArray log=null, JObject context=null, GameTables data=null)
        {
            w=world; state=w.State; reasons=log; scratch=context;
            tables=data ?? Tables(w);
            d=(JObject)state["diplo"]; nations=(JObject)state["nations"]; politics=state["politics"] as JObject;
            N=Scalar.Integer(state["dims"]["nNations"]); G=Scalar.Integer(state["dims"]["nGoods"]);
            week=Scalar.Integer(state["week"]); player=Scalar.OptionalInteger(state["setup"]?["player"]) ?? -1;
            if(state["trade"]?["book"]?["year"] is JObject y) year=w.Column<double>(y);
        }

        static GameTables Tables(NativeWorld w) => NativeData.Tables(w.Data);

        double Read(JToken marker,int i,double fallback=0) => marker is JObject ?
            NativeWorld.NumberAt(w.Column(marker), i) : marker is JArray a ? Scalar.Real(a[i]) : fallback;
        double D(string key,int i) => Read(d[key],i);
        void Set(string key,int i,double value)
        {
            var a=w.Column(d[key]);
            NativeWorld.SetNumber(a, i, value);
        }
        string Id(int n) => Scalar.Text(tables["nations"][n]["id"]);
        JObject Nation(int n) => new JObject{["type"]="nation",["id"]=Id(n)};
        static JObject Factor(string key,JToken value) => new JObject{["factor"]=key,["value"]=value};
        void Alert(JObject alert)
        {
            var row=new JObject{["week"]=week};
            row.Merge(alert);
            ((JArray)state["alerts"]).Add(row);
        }
        void Reason(int a,string act,int b,double amount,params JObject[] why)
        {
            var r=new JObject{["week"]=week,["kind"]="diplo",["actor"]=Nation(a),["act"]=act,
                ["target"]=Nation(b),["amount"]=amount};
            if(why.Length>0) r["because"]=new JArray(why);
            reasons.Add(r);
        }
        void Memory(int a,int b,double value,int fade,string code) =>
            ((JArray)d["memory"]).Add(new JObject{["a"]=a,["b"]=b,["value"]=value,["start"]=week,["fade"]=fade,["code"]=code});

        static bool Pair(JToken x,int a,int b,string left="a",string right="b")
        {
            int l=Scalar.Integer(x[left]);
            if(l!=a && l!=b) return false;
            int r=Scalar.Integer(x[right]);
            return (l==a && r==b) || (l==b && r==a);
        }

        bool AnyPair(JToken list,int a,int b,string left="a",string right="b")
        {
            if(list is JArray arr)
            {
                for(int k=0;k<arr.Count;k++) if(Pair(arr[k],a,b,left,right)) return true;
                return false;
            }
            return list.Any(x=>Pair(x,a,b,left,right));
        }

        bool War(int a,int b) => AnyPair(d["wars"],a,b);

        bool Embargo(int a,int b)
        {
            var list=state["trade"]?["overrides"] as JArray;
            if(list==null) return false;
            string ia=null,ib=null;
            for(int k=0;k<list.Count;k++)
            {
                var o=list[k];
                if(Scalar.Text(o["kind"])!="embargo") continue;
                if(!(Scalar.Integer(o["until"])>week)) continue;
                if(ia==null){ia=Id(a);ib=Id(b);}
                string nat=Scalar.Text(o["nation"]);
                if(nat==ia && Scalar.Text(o["target"])==ib) return true;
                if(nat==ib && Scalar.Text(o["target"])==ia) return true;
            }
            return false;
        }

        double Book(int a,int b,int g) => year?[(a*N+b)*G+g] ?? 0;
        double Mutual(int a,int b)
        {
            double t=0;
            var y=year;
            if(y==null) return t;
            int ab=(a*N+b)*G, ba=(b*N+a)*G;
            for(int g=0;g<G;g++) t+=y[ab+g]+y[ba+g];
            return t;
        }
        double Share(int a,int b)
        {
            if(year==null) return 0;
            double total=0,ab=0;
            for(int m=0;m<N;m++) if(m!=a)
            {
                double t=Mutual(a,m);
                total+=t;
                if(m==b) ab=t;
            }
            return total>0?ab/total:0;
        }

        public static double GoodwillOf(NativeWorld w,int a,int b)
        {
            int n=Scalar.Integer(w.State["dims"]["nNations"]);
            if(!(w.State["diplo"]?["goodwill"] is JObject col)) return 0;
            var v=w.Column<double>(col);
            return v[a*n+b]+v[b*n+a];
        }
        public static double EmbassyCost(NativeWorld w,int n) =>
            w.State["politics"]?["weekOutput"] is JObject m ? .0015*w.Column<double>(m)[n] : 0;
        public static double GdpGold(NativeWorld w,int n) =>
            (w.State["nations"]["outputYear"] is JObject y ? w.Column<double>(y)[n] : 0) *
            (w.State["nations"]["par"] is JObject p ? w.Column<double>(p)[n] : 1);

        static readonly JObject Thresholds=new JObject{["treaty"]=20,["pact"]=40,["guarantee"]=40,["alliance"]=60};
        static bool Threshold(string kind,out double value)
        {
            switch(kind)
            {
                case "treaty": value=20; return true;
                case "pact": value=40; return true;
                case "guarantee": value=40; return true;
                case "alliance": value=60; return true;
                default: value=0; return false;
            }
        }

        bool AtLimit(int n)
        {
            var agreements=new NativeWorld.NumericColumn(w,d["agree"]);
            int used=0;
            int row=n*N;
            for(int m=0;m<N;m++)if(m!=n && agreements.At(row+m)>0)used++;
            if(used<3)return false;
            bool has=tables.Has("techs");
            var T=has?tables["techs"]:null;
            int techs=has?T.Count:0,admin=0;
            var known=new NativeWorld.NumericColumn(w,nations["tech"]);
            int baseK=n*techs;
            for(int k=0;k<techs;k++)
                if(known.At(baseK+k)==1 && Scalar.Text(T[k]["id"]).StartsWith("S-AD",StringComparison.Ordinal))admin++;
            return DiplomaticOrders.AtLimit(used,admin,3);
        }

        internal string ProposalError(int a,int b,string kind)
        {
            if(a<0)return "unknown_nation";
            if(politics==null)return "politics";
            double threshold=0;
            if(b<0 || a==b || kind==null || !Threshold(kind,out threshold))return "bad_args";
            int i=a*N+b;
            string code=DiplomaticOrders.Proposal(kind,(int)D("agree",i),(int)D("ally",i),D("rel",i),
                threshold,out bool needsSlot);
            return needsSlot && (AtLimit(a)||AtLimit(b))?"limit":code;
        }

        internal string EmbassyError(int a,int b)
        {
            if(a<0)return "unknown_nation";
            if(politics==null)return "politics";
            if(b<0)return "bad_args";
            int i=a*N+b;
            return DiplomaticOrders.Embassy(tables,a,b,D("embassy",i)!=0,D("rel",i),50,
                GoodwillOf(w,a,b),50,War(a,b),Embargo(a,b));
        }

        JObject Validate(string kind,int a,int b,JToken agreement=null,JToken good=null)
        {
            if(kind=="proposeAgreement" || kind=="improveRelations")
            {
                bool propose=kind=="proposeAgreement";
                string code=propose?ProposalError(a,b,agreement?.Type==JTokenType.String?Scalar.Text(agreement):null):EmbassyError(a,b);
                if(code!=null)return new JObject { ["alert"]=new JObject { ["kind"]="command-rejected",["command"]=kind,["code"]=code } };
                return new JObject { ["act"]=propose?"propose":"open",["a"]=a,["b"]=b };
            }
            var p=new JObject{["kind"]=kind,["nation"]=a>=0?Id(a):null,["partner"]=b>=0?Id(b):null,
                ["politics"]=politics!=null,["agreement"]=agreement};
            if(a>=0 && b>=0 && politics!=null)
            {
                int i=a*N+b;
                p["relation"]=D("rel",i);
                p["war"]=War(a,b);
                p["good"]=good;
                if(kind=="retaliate")
                {
                    var imports=new JArray();
                    for(int g=0;g<G;g++) imports.Add(Book(a,b,g));
                    p["imports"]=imports;
                }
                p["human"]=player==b; p["truce"]=-40;
                p["embassy"]=D("embassy",i)!=0; p["end"]=50; p["maximum"]=50;
                p["goodwill"]=GoodwillOf(w,a,b); p["embargo"]=Embargo(a,b);
                p["agreed"]=D("agree",i); p["ally"]=D("ally",i); p["reverse"]=D("ally",b*N+a);
            }
            return DiplomaticOrders.Run(p,tables);
        }
        public static string CheckPropose(NativeWorld w,int a,int b,string kind) =>
            new NativeDiplomacy(w).ProposalError(a,b,kind);
        public static string CheckEmbassy(NativeWorld w,int a,int b) =>
            new NativeDiplomacy(w).EmbassyError(a,b);

        JArray Without(JToken list,int a,int b,string left,string right)
        {
            if(list is JArray arr)
            {
                var kept=new JArray();
                for(int k=0;k<arr.Count;k++)
                {
                    var x=arr[k];
                    if(!Pair(x,a,b,left,right)) kept.Add(x);
                }
                return kept;
            }
            return new JArray(list.Where(x=>!Pair(x,a,b,left,right)));
        }

        internal void Order(JObject cmd)
        {
            string kind=Scalar.Text(cmd["kind"]);
            var args=cmd["args"] as JObject ?? new JObject();
            int Index(JToken v)=>v?.Type==JTokenType.String?tables["nations"].IndexOf(Scalar.Text(v)):-1;
            int a=Index(cmd["nation"]),b=Index(args[kind=="truce"||kind=="retaliate"?"with":"to"]);
            var r=Validate(kind,a,b,args["kind"],args["good"]);
            if(r["alert"] is JObject alert){Alert(alert);return;}
            a=Scalar.Integer(r["a"]); b=Scalar.Integer(r["b"]);
            int i=a*N+b;
            switch(Scalar.Text(r["act"]))
            {
                case "open":
                    Set("embassy",i,1); Set("embassyFrom",i,week);
                    Reason(a,"embassy",b,EmbassyCost(w,a),Factor("relations",D("rel",i)),Factor("goodwill",GoodwillOf(w,a,b)));
                    break;
                case "recall": EndEmbassy(a,b,"recalled"); break;
                case "propose": Propose(a,b,Scalar.Text(args["kind"])); break;
                case "cancel": Agreement(a,b,Scalar.Text(args["kind"]),"cancel"); break;
                case "retaliate": Retaliate(a,b,Scalar.Integer(r["good"])); break;
                case "truce":
                    d["warPts"]=Without(d["warPts"],a,b,"importer","exporter");
                    d["wars"]=Without(d["wars"],a,b,"a","b");
                    Reason(a,"truce",b,0); break;
            }
        }
        void EndEmbassy(int a,int b,string why)
        {
            int i=a*N+b;
            if(D("embassy",i)==0) return;
            Set("embassy",i,0);
            Reason(a,"embassy_end",b,GoodwillOf(w,a,b),Factor(why,1),Factor("relations",D("rel",i)));
            if(player==a) Alert(new JObject{["kind"]="embassy-ended",["nation"]=Id(a),["with"]=Id(b),["why"]=why});
        }
        void Agreement(int a,int b,string kind,string act)
        {
            bool sign=act=="sign";
            int i=a*N+b,j=b*N+a;
            int level=kind=="treaty"?1:kind=="pact"?2:kind=="guarantee"?4:5;
            if(level<=2)
            {
                Set("agree",i,sign?level:0); Set("agree",j,sign?level:0);
                Set("pact",i,sign?1:0); Set("pact",j,sign?1:0);
            }
            else if(level==4) Set("ally",i,sign?Math.Max(1,D("ally",i)):0);
            else {Set("ally",i,sign?2:0); Set("ally",j,sign?2:0);}
            if(sign) Alert(new JObject{["kind"]="agreement",["nation"]=Id(a),["with"]=Id(b),["agreement"]=kind});
            else Memory(a,b,-10,104,act);
            Reason(a,act,b,sign?level:0,Factor("relations",D("rel",i)),Factor("trade_share",Share(a,b)));
        }
        void Retaliate(int b,int a,int g=-1)
        {
            if(g<0)
            {
                double best=-1;
                var y=year;
                if(y!=null)
                {
                    int ba=(b*N+a)*G;
                    for(int k=0;k<G;k++){double v=y[ba+k]; if(v>best){best=v;g=k;}}
                }
                else
                {
                    for(int k=0;k<G;k++) if(0>best){best=0;g=k;}
                }
            }
            if(g<0) return;
            var hits=(JArray)d["warPts"];
            bool found=false;
            for(int k=0;k<hits.Count;k++)
            {
                var x=hits[k];
                if(Scalar.Integer(x["importer"])==b && Scalar.Integer(x["exporter"])==a && Scalar.Integer(x["good"])==g){found=true;break;}
            }
            if(!found)
                hits.Add(new JObject{["importer"]=b,["exporter"]=a,["good"]=g});
            int i=b*G+g;
            if(Read(nations["tariffLevel"],b)>0 && Read(nations["tariffImp"],i)<2)
            {
                var weeks=w.Column<int>(nations["tariffImpWk"]);
                bool fresh=weeks[i]<=-1000000 || week-weeks[i]>=13;
                if(fresh || week-weeks[i]<=1)
                {
                    if(fresh) weeks[i]=week;
                    w.Column<sbyte>(nations["tariffImp"])[i]=2;
                }
            }
            Memory(a,b,-10,104,"war_round");
            JToken war=null;
            var wars=d["wars"];
            if(wars is JArray wa)
            {
                for(int k=0;k<wa.Count;k++) if(Pair(wa[k],a,b)){war=wa[k];break;}
            }
            else war=wars.FirstOrDefault(x=>Pair(x,a,b));
            if(war!=null){war["rounds"]=Scalar.Integer(war["rounds"])+1;war[Scalar.Integer(war["a"])==b?"lastA":"lastB"]=week;}
            Reason(b,"war_round",a,g,Factor("good",tables["goods"][g]["id"]));
        }
    }
}
```