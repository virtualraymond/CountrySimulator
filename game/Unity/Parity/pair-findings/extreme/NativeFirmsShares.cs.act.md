# NativeFirmsShares.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeFirmsShares.cs`
- JavaScript reference: `core/finance/shares.js`
- Model: claude-opus-5-5 (high effort); 12092 tokens in, 38706 out, about $0.82
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

There is no order-of-magnitude change available inside this file alone. Share and loan lists are small, and the data stays in `JToken`s that other files read and write. The gains below are constant factors on the weekly settlement paths (`SettlementShares`, `NormShares`, `SyncOwner`, `ReconcileCash`, `LoanById`). They come from fewer conversions, fewer property lookups and less allocation. All estimates are unmeasured.

1. **`SyncOwner` merging of equal holders (algorithmic complexity).** Each share's `id`, `type` and `heldBy` were converted with `Scalar.*` for every pair, about 6·n² conversions and lookups. They are now cached per index the first time they are needed, so each is converted once (O(n)). The cache stays aligned when a share is removed. Calls happen in the original order, only repeats are skipped. Estimated 3–6× on the pairwise loop for 4 or more shares; also removes a `new[]{"lv","book","cash"}` allocation per merge.
2. **`SyncOwner` and `NormShares` largest-holder selection (algorithmic complexity and allocations).** `OrderBy…ThenBy…First()` and `OrderByDescending(...).First()` are replaced by one pass that keeps the first best share. It uses the same ordering rules as the LINQ sort: `false` before `true`, `double.CompareTo` with NaN lowest, and earlier shares win ties. In `NormShares` the separate `Sum` over levels is folded into the same pass, with the same left-to-right addition starting from 0. Estimated 2–4× on these sections.
3. **Loan-id union and dedup (allocations).** `SelectMany(...).Distinct()`, `ToHashSet()` and `Where(...).ToList()` with `DefaultIfEmpty().Max()` are replaced by loops and reusable per-thread `HashSet<long>` and `List<double>` buffers. The `Values<long>()` conversion is kept, so every value converts exactly as before. `Enumerable.Max` is still used, so NaN handling matches the runtime. Estimated about 2× and close to zero garbage per call.
4. **`LoanById` (hot-path hoisting and allocations).** `Scalar.Long(id)` is computed once instead of twice per probe. It is still first called after the first probe's key, so any exception happens in the same order. The fallback `OfType().FirstOrDefault(closure)` becomes an index loop. Estimated 1.5–2× per lookup.
5. **`NormShares` (hot-path restructuring).** The single-share mirror loop is unrolled, which removes the string comparison per field. The `shares` and `heldBy` tokens are read once. The search for the main holder now reads the building's `ownerType`/`ownerNation` once, the first time they are needed, and finds the first unheld share in the same pass. `Loans(primary)` is resolved once. Estimated 1.2–1.5×.
6. **`ReconcileCash` (allocations).** Two closure-based `Sum`s become plain loops. Operand and summation order are unchanged. Estimated about 1.5×.
7. **`Levels` (hot-path lookups).** The `"levels"` property is looked up once instead of twice. `Levels` is called on every settlement through `SoleOwner.Refresh`. Estimated 1.1×.
8. **`SoleOwner.Standard` (allocations).** It now walks the property list directly instead of creating a `Properties()` enumerator. Small gain.
9. **`UpgradeShares` and `MergeInto` (algorithmic complexity and allocations).**
   - `GroupBy` with a tuple key is replaced by a dictionary plus a list that keeps groups in first-seen order.
   - `OrderByDescending().First()` is replaced by a one-pass maximum that keeps the first.
   - The inline string arrays become static.
   - These run once at migration time, so the gain is small overall.

## Risks

- **Largest-holder selection in multi-share `SyncOwner`.** The per-share keys (`heldBy`, `lv`, `type==4`) are now all evaluated, share by share. Different LINQ runtimes evaluate the secondary sort keys at different times. This can only matter if a share record is malformed and `Scalar.Integer(type)` throws: the exception could then appear at a slightly different point. Valid data gives identical results.
- **Per-thread reusable buffers.** These assume the helpers are not re-entered on the same thread. Nothing in this file re-enters them.
- **New private member names.** The new private helpers and buffers are prefixed `Shares…`. They could only clash if another partial `NativeFirms` file already uses the same names.
- **Bigger changes not made** because they need other files to change:
  - an id→loan index for `LoanById`, which needs loan-mutation hooks in the credit code;
  - caching `w.Column<int>(states.nation)` in `Host`, which depends on how `NativeWorld.Column` caches;
  - batching the per-merge scans of `sites` in `MergeInto`, which would change the partial state left behind if an exception occurs;
  - moving shares out of JSON into typed structs, which would change the save format and every other file that uses shares.

```csharp
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFirms
    {
        static double D(JToken t, string k, double fallback = 0) => Scalar.OptionalReal(t?[k]) ?? fallback;
        static bool Has(JToken t) => t != null && t.Type != JTokenType.Null;
        static bool Flag(JToken t,string k) => Scalar.OptionalFlag(t?[k]) ?? false;
        static JObject Building(NativeWorld w,int i) => (JObject)w.State["buildings"][i];
        static int Host(NativeWorld w,JToken b) => w.Column<int>(w.State["states"]["nation"])[BuildingMetrics.StateOf(b)];
        static int Levels(JToken b)
        {
            var lt=b?["levels"];
            if((Scalar.OptionalReal(lt)??0d)>0) return Scalar.Integer(lt);
            return Math.Max(1,(int)Math.Ceiling(Math.Max(D(b,"built"),D(b,"capacity"))-1e-6));
        }
        static JArray Loans(JToken b) => b["loanIds"] as JArray ?? new JArray();

        // ---- reusable per-thread scratch (no reentrancy in these helpers) ----
        struct SharesKey { internal byte Known; internal int Id, Type; internal int? Held; }
        [ThreadStatic] static SharesKey[] sharesKeyPool;
        [ThreadStatic] static HashSet<long> sharesLoanPool;
        [ThreadStatic] static List<double> sharesRealPool;

        static SharesKey[] SharesKeys(int n)
        {
            var k=sharesKeyPool;
            if(k==null || k.Length<n) sharesKeyPool=k=new SharesKey[Math.Max(n,16)];
            else Array.Clear(k,0,n);
            return k;
        }
        static HashSet<long> SharesLoanSet()
        {
            var s=sharesLoanPool;
            if(s==null) sharesLoanPool=s=new HashSet<long>(); else s.Clear();
            return s;
        }
        static List<double> SharesReals()
        {
            var l=sharesRealPool;
            if(l==null) sharesRealPool=l=new List<double>(); else l.Clear();
            return l;
        }
        static int SharesKeyId(SharesKey[] k,int i,JToken s)
        {
            if((k[i].Known&1)==0){ k[i].Id=Scalar.Integer(s["id"]); k[i].Known|=1; }
            return k[i].Id;
        }
        static int SharesKeyType(SharesKey[] k,int i,JToken s)
        {
            if((k[i].Known&2)==0){ k[i].Type=Scalar.Integer(s["type"]); k[i].Known|=2; }
            return k[i].Type;
        }
        static int? SharesKeyHeld(SharesKey[] k,int i,JToken s)
        {
            if((k[i].Known&4)==0){ k[i].Held=Scalar.OptionalInteger(s["heldBy"]); k[i].Known|=4; }
            return k[i].Held;
        }
        static bool SharesContainsLoan(JArray loans,long value)
        {
            foreach(long v in loans.Values<long>()) if(v==value) return true;
            return false;
        }

        public static JObject LoanById(NativeWorld w,JToken id)
        {
            if (!Has(id) || !(w.State["credit"]?["loans"] is JArray loans)) return null;
            int lo=0, hi=loans.Count-1;
            long target=0; bool known=false;
            while (lo<=hi)
            {
                int m=(lo+hi)>>1;
                var row=loans[m];
                long v=Scalar.Long(row["id"]);
                if(!known){ target=Scalar.Long(id); known=true; }
                if (v==target) return (JObject)row;
                if (v<target) lo=m+1; else hi=m-1;
            }
            int n=loans.Count;
            for (int i=0;i<n;i++)
                if (loans[i] is JObject l && Scalar.Long(l["id"])==target) return l;
            return null;
        }
        public static JObject NewShare(int type,int id,double lv) => new JObject {
            ["type"]=type,["id"]=id,["lv"]=lv,["book"]=0,["cash"]=0,["loanIds"]=new JArray(),
            ["missedMonths"]=0,["arrearsWeek"]=-1
        };

        static void MirrorInteger(JObject share,string key,int value)
        {
            var field=share[key];
            if(field?.Type!=JTokenType.Integer || Scalar.Long(field)!=value)share[key]=value;
        }

        static readonly string[] MirrorFields={"book","cash","missedMonths","arrearsWeek"};
        static readonly string[] SharesMergeMaps={"held","inStock","outAvg","acct"};
        static readonly string[] SharesFlowFields={"revE","costE","sales","profitMonth","coverMonth","lossMonth","cash"};
        static readonly string[] SharesZeroFields={"capacity","levels","cash","run","book"};
        static readonly string[] SharesResetMaps={"held","inStock","outAvg"};

        // The browser mirrors the sole owner's balance at normalization time.
        // Keep that precise snapshot. Dividends can change building cash later,
        // so projecting the *current* balance at save time would be incorrect.
        internal sealed class SoleOwner
        {
            internal int Type,Id,Levels;
            internal double Book,Cash,Missed,Arrears;

            static readonly string[] Fields={"type","id","lv","book","cash","loanIds","missedMonths","arrearsWeek"};
            internal static bool Standard(JObject row)
            {
                if(row.Count!=Fields.Length || !(row["loanIds"] is JArray loans) || loans.Count!=0)return false;
                int i=0;
                for(JToken p=row.First;p!=null;p=p.Next)
                    if(((JProperty)p).Name!=Fields[i++])return false;
                return true;
            }

            internal void Refresh(NativeWorld world,JObject b)
            {
                Type=Scalar.OptionalInteger(b["ownerType"])??3;
                Id=Scalar.OptionalInteger(b["ownerNation"])??Host(world,b);
                Levels=NativeFirms.Levels(b);
                Book=D(b,"book");
                Cash=D(b,"cash");
                Missed=D(b,"missedMonths");
                Arrears=D(b,"arrearsWeek",-1);
            }

            internal static void Fork(JToken source,JToken target)
            {
                if(!(target["shares"] is JArray rows) || rows.Count!=1)return;
                var marker=rows[0];
                var original=source["shares"]?.First?.Annotation<SoleOwner>();
                var spare=marker.Annotation<SoleOwner>();
                if(original==null)
                {
                    if(spare!=null)marker.RemoveAnnotations<SoleOwner>();
                    return;
                }
                if(spare==null || ReferenceEquals(spare,original))
                {
                    marker.RemoveAnnotations<SoleOwner>();
                    marker.AddAnnotation(spare=new SoleOwner());
                }
                spare.Type=original.Type;spare.Id=original.Id;spare.Levels=original.Levels;
                spare.Book=original.Book;spare.Cash=original.Cash;
                spare.Missed=original.Missed;spare.Arrears=original.Arrears;
            }

            internal static void Restore(JToken source,JToken target)
            {
                if(!(source["shares"] is JArray shares) || shares.Count!=1 ||
                    !(shares[0].Annotation<SoleOwner>() is SoleOwner owner))return;
                var row=(JObject)target["shares"][0];
                row.RemoveAnnotations<SoleOwner>();
                row["type"]=owner.Type; row["id"]=owner.Id; row["lv"]=owner.Levels;
                row["book"]=owner.Book; row["cash"]=owner.Cash; row["loanIds"]=new JArray();
                row["missedMonths"]=owner.Missed; row["arrearsWeek"]=owner.Arrears;
            }
        }

        // Loans, bank holdings and extended share records keep their full
        // representation. Ownership operations materialize through NormShares.
        internal static JArray SettlementShares(NativeWorld w,JObject b)
        {
            if(w.LiveAccounts && b["shares"] is JArray rows && rows.Count==1 &&
                rows[0] is JObject first && !Flag(b,"bankHeld") &&
                (!(b["loanIds"] is JArray ids) || ids.Count==0))
            {
                var owner=first.Annotation<SoleOwner>();
                if(owner==null && SoleOwner.Standard(first))
                {
                    var marker=new JObject();
                    marker.AddAnnotation(owner=new SoleOwner());
                    rows[0]=marker;
                }
                if(owner!=null)
                {
                    owner.Refresh(w,b);
                    return rows;
                }
            }
            return NormShares(w,b);
        }

        static bool CloseSoleOwner(NativeWorld w,JObject b,int start)
        {
            if(!(b["shares"] is JArray shares) || shares.Count!=1 ||
                !(shares[0].Annotation<SoleOwner>() is SoleOwner owner) ||
                Flag(b,"bankHeld") || (b["loanIds"] is JArray loans && loans.Count!=0) ||
                D(b,"arrearsWeek",-1)>=start)return false;
            owner.Refresh(w,b);
            owner.Missed=0;
            MirrorInteger(b,"ownerType",owner.Type);
            MirrorInteger(b,"ownerNation",owner.Id);
            NativeWorld.Put(b,"book",0d+owner.Book);
            if(!(b["loanIds"] is JArray))b["loanIds"]=new JArray();
            NativeWorld.Put(b,"missedMonths",0);
            NativeWorld.Put(b,"arrearsWeek",owner.Arrears);
            b.Remove("bankHeld");b.Remove("heldBy");b.Remove("heldSince");
            return true;
        }

        // A single share mirrors the building. With several holders their records are authoritative.
        public static JArray NormShares(NativeWorld w,JObject b)
        {
            if (Flag(b,"plot")) return new JArray();
            SoleOwner.Restore(b,b);
            var shares=b["shares"] as JArray;
            if (shares==null || shares.Count==0)
            {
                b["shares"]=new JArray(NewShare(0,0,0));
                shares=(JArray)b["shares"];
            }
            int levels=Levels(b);
            if (shares.Count==1)
            {
                var s=(JObject)shares[0];
                MirrorInteger(s,"type",Scalar.OptionalInteger(b["ownerType"])??3);
                MirrorInteger(s,"id",Scalar.OptionalInteger(b["ownerNation"])??Host(w,b));
                MirrorInteger(s,"lv",levels);
                NativeWorld.Put(s,"book",D(b,"book",0));
                NativeWorld.Put(s,"cash",D(b,"cash",0));
                NativeWorld.Put(s,"missedMonths",D(b,"missedMonths",0));
                NativeWorld.Put(s,"arrearsWeek",D(b,"arrearsWeek",-1));
                var ids=b["loanIds"] as JArray;
                if (!(s["loanIds"] is JArray previous) || previous.Count!=(ids?.Count??0) ||
                    (previous.Count!=0 && !JToken.DeepEquals(previous,ids)))
                    s["loanIds"]=ids?.DeepClone()??new JArray();
                if (Flag(b,"bankHeld"))
                {
                    var hb=b["heldBy"];
                    if (Has(hb)) s["heldBy"]=hb; else s.Remove("heldBy");
                }
                else s.Remove("heldBy");
                return shares;
            }

            int n=shares.Count;
            var have=SharesLoanSet();
            for (int i=0;i<n;i++)
                if (shares[i]["loanIds"] is JArray sl)
                    foreach (long v in sl.Values<long>()) have.Add(v);

            JToken primary=null, firstFree=null;
            bool typeKnown=false, nationKnown=false; int ownerType=0; int? ownerNation=null;
            for (int i=0;i<n;i++)
            {
                var s=shares[i];
                if (Has(s["heldBy"])) continue;
                if (firstFree==null) firstFree=s;
                int st=Scalar.Integer(s["type"]);
                if (!typeKnown){ ownerType=Scalar.OptionalInteger(b["ownerType"])??3; typeKnown=true; }
                if (st!=ownerType) continue;
                int sid=Scalar.Integer(s["id"]);
                if (!nationKnown){ ownerNation=Scalar.OptionalInteger(b["ownerNation"]); nationKnown=true; }
                if (sid==ownerNation){ primary=s; break; }
            }
            if (primary==null) primary=firstFree ?? shares[0];

            if (b["loanIds"] is JArray bl)
            {
                JArray target=null;
                foreach (var id in bl)
                    if (!have.Contains(Scalar.Long(id))) (target ?? (target=Loans(primary))).Add(id);
            }

            JToken big=null; double bigLv=0, total=0;
            for (int i=0;i<n;i++)
            {
                var s=shares[i];
                double v=D(s,"lv");
                if (big==null || v.CompareTo(bigLv)>0){ big=s; bigLv=v; }
                total+=v;
            }
            if (total!=levels) big["lv"]=Math.Max(0,bigLv+levels-total);
            return shares;
        }

        public static void SyncOwner(JObject b,int week)
        {
            SoleOwner.Restore(b,b);
            if (!(b["shares"] is JArray shares) || shares.Count==0) return;
            if (shares.Count>1)
            {
                var keys=SharesKeys(shares.Count);
                for (int i=0;i<shares.Count;i++)
                for (int j=shares.Count-1;j>i;j--)
                {
                    var a=shares[i]; var c=shares[j];
                    if (SharesKeyId(keys,i,a)!=SharesKeyId(keys,j,c) ||
                        SharesKeyType(keys,i,a)!=SharesKeyType(keys,j,c) ||
                        SharesKeyHeld(keys,i,a)!=SharesKeyHeld(keys,j,c)) continue;
                    NativeWorld.Put(a,"lv",D(a,"lv")+D(c,"lv"));
                    NativeWorld.Put(a,"book",D(a,"book")+D(c,"book"));
                    NativeWorld.Put(a,"cash",D(a,"cash")+D(c,"cash"));
                    if (c["loanIds"] is JArray cl && cl.Count>0)
                    {
                        var al=a["loanIds"] as JArray;
                        foreach (var id in cl)
                        {
                            long v=Scalar.Long(id);
                            if (al!=null && !SharesContainsLoan(al,v)) al.Add(id);
                        }
                    }
                    a["missedMonths"]=Math.Max(D(a,"missedMonths"),D(c,"missedMonths"));
                    a["arrearsWeek"]=Math.Max(D(a,"arrearsWeek",-1),D(c,"arrearsWeek",-1));
                    if (c["div"]!=null) NativeWorld.Put(a,"div",D(a,"div")+D(c,"div"));
                    shares.RemoveAt(j);
                    int after=shares.Count;
                    if (j<after) Array.Copy(keys,j+1,keys,j,after-j);
                }
            }
            for (int i=shares.Count-1;i>=0 && shares.Count>1;i--) if (D(shares[i],"lv")<=0) shares.RemoveAt(i);
            // One holder needs no ranking or aggregation. Loan identifiers
            // still have to be unique in their original encounter order.
            if(shares.Count==1)
            {
                var only=shares[0];
                MirrorInteger(b,"ownerType",Scalar.Integer(only["type"]));
                MirrorInteger(b,"ownerNation",Scalar.Integer(only["id"]));
                NativeWorld.Put(b,"book",0d+D(only,"book"));
                var ids=only["loanIds"] as JArray;
                if(ids?.Count>0)
                {
                    var seen=SharesLoanSet();
                    var unique=new JArray();
                    foreach (long v in ids.Values<long>()) if (seen.Add(v)) unique.Add(v);
                    b["loanIds"]=unique;
                }
                else if(!(b["loanIds"] is JArray current) || current.Count!=0)b["loanIds"]=new JArray();
                bool held=Has(only["heldBy"]);
                NativeWorld.Put(b,"missedMonths",held?0:D(only,"missedMonths"));
                NativeWorld.Put(b,"arrearsWeek",held?-1:D(only,"arrearsWeek",-1));
                if(held)
                {
                    b["bankHeld"]=true;b["heldBy"]=only["heldBy"];
                    if(!Has(b["heldSince"]))b["heldSince"]=week;
                }
                else { b.Remove("bankHeld");b.Remove("heldBy");b.Remove("heldSince"); }
                return;
            }

            int n=shares.Count;
            JToken big=null; bool bigHeld=false; double bigLv=0; bool bigTreasury=false;
            for (int i=0;i<n;i++)
            {
                var s=shares[i];
                bool h=Has(s["heldBy"]);
                double lv=D(s,"lv");
                bool t=Scalar.Integer(s["type"])==4;
                bool better;
                if (big==null) better=true;
                else if (h!=bigHeld) better=!h;
                else
                {
                    int cmp=lv.CompareTo(bigLv);
                    better=cmp!=0 ? cmp>0 : (t && !bigTreasury);
                }
                if (better){ big=s; bigHeld=h; bigLv=lv; bigTreasury=t; }
            }
            b["ownerType"]=big["type"]; b["ownerNation"]=big["id"];
            double book=0;
            for (int i=0;i<n;i++) book+=D(shares[i],"book");
            NativeWorld.Put(b,"book",book);
            var seenIds=SharesLoanSet();
            var union=new JArray();
            for (int i=0;i<n;i++)
                if (shares[i]["loanIds"] is JArray sl)
                    foreach (long v in sl.Values<long>()) if (seenIds.Add(v)) union.Add(v);
            b["loanIds"]=union;
            var vals=SharesReals();
            int active=0;
            for (int i=0;i<n;i++)
            {
                var s=shares[i];
                if (!Has(s["heldBy"])) { vals.Add(D(s,"missedMonths")); active++; }
            }
            b["missedMonths"]=active==0?0d:Enumerable.Max(vals);
            vals.Clear();
            if (active!=0)
                for (int i=0;i<n;i++)
                {
                    var s=shares[i];
                    if (!Has(s["heldBy"])) vals.Add(D(s,"arrearsWeek",-1));
                }
            b["arrearsWeek"]=active==0?-1d:Enumerable.Max(vals);
            vals.Clear();
            if (active==0)
            {
                b["bankHeld"]=true; b["heldBy"]=shares[0]["heldBy"];
                if (!Has(b["heldSince"])) b["heldSince"]=week;
            }
            else { b.Remove("bankHeld"); b.Remove("heldBy"); b.Remove("heldSince"); }
        }
        public static void ReconcileCash(JObject b)
        {
            if (!(b["shares"] is JArray shares) || shares.Count<=1) return;
            int n=shares.Count;
            double own=D(b,"cash");
            double cashSum=0;
            for (int i=0;i<n;i++) cashSum+=D(shares[i],"cash");
            double drift=own-cashSum;
            double lv=0;
            for (int i=0;i<n;i++) lv+=D(shares[i],"lv");
            if (lv>0 && drift!=0)
                for (int i=0;i<n;i++)
                {
                    var s=shares[i];
                    NativeWorld.Put(s,"cash",D(s,"cash")+drift*D(s,"lv")/lv);
                }
        }

        static void StampLoans(NativeWorld w,JArray shares)
        {
            foreach (var s in shares)
            {
                if (!(s["loanIds"] is JArray ids)) continue;
                foreach (var id in ids)
                {
                    var l=LoanById(w,id);
                    if (l!=null && !Has(l["lv"])) l["lv"]=s["lv"];
                }
            }
        }

        static void MergeInto(NativeWorld w,int keep,int gone)
        {
            var k=Building(w,keep); var g=Building(w,gone);
            var sk=NormShares(w,k); var sg=NormShares(w,g);
            if (D(g,"foundingLevels")!=0) k["foundingLevels"]=D(k,"foundingLevels")+D(g,"foundingLevels");
            StampLoans(w,sk); StampLoans(w,sg);
            var ek=k["emp"] as JArray; var eg=g["emp"] as JArray;
            double a=Employment.Sum(ek), c=Employment.Sum(eg);
            if (a+c>0 && D(k,"wage")>0 && D(g,"wage")>0) NativeWorld.Put(k,"wage",(D(k,"wage")*a+D(g,"wage")*c)/(a+c));
            else if (D(k,"wage")<=0 && g["wage"]!=null) k["wage"]=g["wage"];
            if (ek!=null && eg!=null && Employment.Count(ek)==Employment.Count(eg))
                for (int j=0;j<Employment.Count(ek);j++) Employment.Put(ek,j,Employment.At(ek,j)+Employment.At(eg,j));
            k["capacity"]=D(k,"capacity")+D(g,"capacity");
            k["built"]=D(k,"built",D(k,"capacity"))+D(g,"built");
            k["levels"]=Levels(k)+Levels(g);
            if (D(k,"moth")>0 || D(g,"moth")>0) k["moth"]=Math.Max(0,D(k,"moth"))+Math.Max(0,D(g,"moth"));
            NativeWorld.Shelf.Restore(k,k);
            NativeWorld.Shelf.Restore(g,g);
            BuildingMetrics.Restore(k,k);
            BuildingMetrics.Restore(g,g);
            WeeklyAccount.Restore(k["acct"]);
            WeeklyAccount.Restore(g["acct"]);
            foreach (var key in SharesMergeMaps)
            {
                if (key=="acct" && (!(k[key] is JObject) || !(g[key] is JObject))) continue;
                if (!(k[key] is JObject)) k[key]=new JObject();
                if (g[key] is JObject map) foreach (var p in map.Properties())
                    if (p.Value.Type==JTokenType.Float || p.Value.Type==JTokenType.Integer) NativeWorld.Put(k[key],p.Name,D(k[key],p.Name)+Scalar.Real(p.Value));
            }
            foreach (var f in SharesFlowFields)
                if (g[f]?.Type==JTokenType.Float || g[f]?.Type==JTokenType.Integer) NativeWorld.Put(k,f,D(k,f)+D(g,f));
            double opened=Math.Min(D(k,"opened",double.PositiveInfinity),D(g,"opened",double.PositiveInfinity));
            if (double.IsInfinity(opened)) k.Remove("opened"); else k["opened"]=opened;
            foreach (var id in Loans(g)) { var l=LoanById(w,id); if (l!=null) l["bId"]=keep; }
            foreach (var sh in sg) sk.Add(sh);
            SyncOwner(k,Scalar.Integer(w.State["week"]));
            if (w.State["sites"] is JArray sites) foreach (var site in sites)
            {
                if (Scalar.OptionalInteger(site["bOpen"])==gone) site["bOpen"]=keep;
                if (site["retool"] is JObject r && Scalar.OptionalInteger(r["b"])==gone) r["b"]=keep;
            }
            g["closed"]=true; g["into"]=keep;
            foreach (var key in SharesZeroFields) g[key]=0;
            g["shares"]=new JArray(); g["loanIds"]=new JArray();
            foreach (var key in SharesResetMaps) g[key]=new JObject();
            if (eg!=null) g["emp"]=new JArray(Enumerable.Repeat(0,Employment.Count(eg)));
            g.Remove("moth");
        }

        public static int UpgradeShares(NativeWorld w)
        {
            var buildings=(JArray)w.State["buildings"];
            var index=new Dictionary<(string,int),int>();
            var groups=new List<List<int>>();
            int total=buildings.Count;
            for (int i=0;i<total;i++)
            {
                var bi=buildings[i];
                if (Flag(bi,"plot") || Flag(bi,"closed") || Has(bi["into"])) continue;
                var key=(Scalar.Text(bi["type"]),Scalar.Integer(bi["state"]));
                if (!index.TryGetValue(key,out int g))
                {
                    g=groups.Count;
                    index.Add(key,g);
                    groups.Add(new List<int>());
                }
                groups[g].Add(i);
            }
            int count=0;
            foreach (var group in groups)
            {
                int keep=group[0], best=Levels(buildings[keep]);
                for (int x=1;x<group.Count;x++)
                {
                    int lv=Levels(buildings[group[x]]);
                    if (lv>best){ best=lv; keep=group[x]; }
                }
                foreach (int i in group) if (i!=keep) { MergeInto(w,keep,i); count++; }
            }
            if (Has(w.State["fin"])) foreach (JObject b in buildings)
                if (!Flag(b,"plot") && !Flag(b,"closed") && !(b["shares"] is JArray s && s.Count>0)) StampLoans(w,NormShares(w,b));
            return count;
        }
    }
}
```