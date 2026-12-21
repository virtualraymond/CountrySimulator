using System;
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
        static int Levels(JToken b) => D(b,"levels") > 0 ? Scalar.Integer(b["levels"]) :
            Math.Max(1,(int)Math.Ceiling(Math.Max(D(b,"built"),D(b,"capacity"))-1e-6));
        static JArray Loans(JToken b) => b["loanIds"] as JArray ?? new JArray();
        public static JObject LoanById(NativeWorld w,JToken id)
        {
            LoanLookup lookup=default;
            return lookup.Find(w,id);
        }

        // Month-end operations can append loans and change balances and borrowers,
        // but never reorder existing records or change IDs. Keep this proof local
        // to the pass. An append or replacement requires another complete check.
        struct LoanLookup
        {
            JArray sorted;
            int verifiedCount;

            internal JObject Find(NativeWorld w,JToken id)
            {
                if(!Has(id) || !(w.State["credit"]?["loans"] is JArray loans) || loans.Count==0)return null;
                int lo=0,hi=loans.Count-1;
                long key=Scalar.Long(id);
                while(lo<=hi)
                {
                    int m=(lo+hi)>>1;
                    long value=Scalar.Long(loans[m]["id"]);
                    if(value==key)return (JObject)loans[m];
                    if(value<key)lo=m+1; else hi=m-1;
                }
                if(ReferenceEquals(sorted,loans) && verifiedCount==loans.Count)return null;

                // A restored ledger may be unordered or contain duplicates.
                // Preserve binary hits first, then the first matching object.
                bool ordered=true;
                long previous=long.MinValue;
                foreach(var token in loans)
                {
                    if(!(token is JObject row)){ordered=false;continue;}
                    long value=Scalar.Long(row["id"]);
                    if(value==key)return row;
                    if(value<previous)ordered=false;
                    previous=value;
                }
                if(ordered)
                {
                    sorted=loans;
                    verifiedCount=loans.Count;
                }
                return null;
            }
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
                foreach(var field in row.Properties())if(field.Name!=Fields[i++])return false;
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
            if (!(b["shares"] is JArray arr) || arr.Count==0) b["shares"]=new JArray(NewShare(0,0,0));
            var shares=(JArray)b["shares"];
            int levels=Levels(b);
            if (shares.Count==1)
            {
                var s=(JObject)shares[0];
                MirrorInteger(s,"type",Scalar.OptionalInteger(b["ownerType"])??3);
                MirrorInteger(s,"id",Scalar.OptionalInteger(b["ownerNation"])??Host(w,b));
                MirrorInteger(s,"lv",levels);
                foreach (string key in MirrorFields)
                    NativeWorld.Put(s,key,D(b,key,key=="arrearsWeek"?-1:0));
                var ids=b["loanIds"] as JArray;
                if (!(s["loanIds"] is JArray previous) || previous.Count!=(ids?.Count??0) ||
                    (previous.Count!=0 && !JToken.DeepEquals(previous,ids)))
                    s["loanIds"]=ids?.DeepClone()??new JArray();
                if (Flag(b,"bankHeld") && Has(b["heldBy"])) s["heldBy"]=b["heldBy"]; else s.Remove("heldBy");
                return shares;
            }
            var have=shares.SelectMany(s=>Loans(s).Values<long>()).ToHashSet();
            var primary=shares.FirstOrDefault(s=>!Has(s["heldBy"]) && Scalar.Integer(s["type"])==(Scalar.OptionalInteger(b["ownerType"])??3)
                && Scalar.Integer(s["id"])==Scalar.OptionalInteger(b["ownerNation"])) ?? shares.FirstOrDefault(s=>!Has(s["heldBy"])) ?? shares[0];
            foreach (var id in Loans(b)) if (!have.Contains(Scalar.Long(id))) Loans(primary).Add(id);
            var big=shares.OrderByDescending(s=>D(s,"lv")).First();
            double total=shares.Sum(s=>D(s,"lv"));
            if (total!=levels) big["lv"]=Math.Max(0,D(big,"lv")+levels-total);
            return shares;
        }

        public static void SyncOwner(JObject b,int week)
        {
            SoleOwner.Restore(b,b);
            if (!(b["shares"] is JArray shares) || shares.Count==0) return;
            for (int i=0;i<shares.Count;i++)
            for (int j=shares.Count-1;j>i;j--)
            {
                var a=shares[i]; var c=shares[j];
                if (Scalar.Integer(a["id"])!=Scalar.Integer(c["id"]) || Scalar.Integer(a["type"])!=Scalar.Integer(c["type"]) || Scalar.OptionalInteger(a["heldBy"])!=Scalar.OptionalInteger(c["heldBy"])) continue;
                foreach (var k in new[]{"lv","book","cash"}) NativeWorld.Put(a,k,D(a,k)+D(c,k));
                foreach (var id in Loans(c)) if (!Loans(a).Values<long>().Contains(Scalar.Long(id))) Loans(a).Add(id);
                a["missedMonths"]=Math.Max(D(a,"missedMonths"),D(c,"missedMonths"));
                a["arrearsWeek"]=Math.Max(D(a,"arrearsWeek",-1),D(c,"arrearsWeek",-1));
                if (c["div"]!=null) NativeWorld.Put(a,"div",D(a,"div")+D(c,"div"));
                shares.RemoveAt(j);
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
                if(ids?.Count>0)b["loanIds"]=new JArray(ids.Values<long>().Distinct());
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
            var big=shares.OrderBy(s=>Has(s["heldBy"])).ThenByDescending(s=>D(s,"lv")).ThenByDescending(s=>Scalar.Integer(s["type"])==4).First();
            b["ownerType"]=big["type"]; b["ownerNation"]=big["id"];
            NativeWorld.Put(b,"book",shares.Sum(s=>D(s,"book")));
            b["loanIds"]=new JArray(shares.SelectMany(s=>Loans(s).Values<long>()).Distinct());
            var active=shares.Where(s=>!Has(s["heldBy"])).ToList();
            b["missedMonths"]=active.Select(s=>D(s,"missedMonths")).DefaultIfEmpty(0).Max();
            b["arrearsWeek"]=active.Select(s=>D(s,"arrearsWeek",-1)).DefaultIfEmpty(-1).Max();
            if (active.Count==0)
            {
                b["bankHeld"]=true; b["heldBy"]=shares[0]["heldBy"];
                if (!Has(b["heldSince"])) b["heldSince"]=week;
            }
            else { b.Remove("bankHeld"); b.Remove("heldBy"); b.Remove("heldSince"); }
        }
        public static void ReconcileCash(JObject b)
        {
            if (!(b["shares"] is JArray shares) || shares.Count<=1) return;
            double drift=D(b,"cash")-shares.Sum(s=>D(s,"cash")), lv=shares.Sum(s=>D(s,"lv"));
            if (lv>0 && drift!=0) foreach (var s in shares) NativeWorld.Put(s,"cash",D(s,"cash")+drift*D(s,"lv")/lv);
        }

        static void StampLoans(NativeWorld w,JArray shares)
        {
            foreach (var s in shares) foreach (var id in Loans(s))
            {
                var l=LoanById(w,id);
                if (l!=null && !Has(l["lv"])) l["lv"]=s["lv"];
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
            foreach (var key in new[]{"held","inStock","outAvg","acct"})
            {
                if (key=="acct" && (!(k[key] is JObject) || !(g[key] is JObject))) continue;
                if (!(k[key] is JObject)) k[key]=new JObject();
                if (g[key] is JObject map) foreach (var p in map.Properties())
                    if (p.Value.Type==JTokenType.Float || p.Value.Type==JTokenType.Integer) NativeWorld.Put(k[key],p.Name,D(k[key],p.Name)+Scalar.Real(p.Value));
            }
            foreach (var f in new[]{"revE","costE","sales","profitMonth","coverMonth","lossMonth","cash"})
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
            foreach (var key in new[]{"capacity","levels","cash","run","book"}) g[key]=0;
            g["shares"]=new JArray(); g["loanIds"]=new JArray();
            foreach (var key in new[]{"held","inStock","outAvg"}) g[key]=new JObject();
            if (eg!=null) g["emp"]=new JArray(Enumerable.Repeat(0,Employment.Count(eg)));
            g.Remove("moth");
        }

        public static int UpgradeShares(NativeWorld w)
        {
            var buildings=(JArray)w.State["buildings"];
            var groups=Enumerable.Range(0,buildings.Count).Where(i=>!Flag(buildings[i],"plot") && !Flag(buildings[i],"closed") && !Has(buildings[i]["into"]))
                .GroupBy(i=>(Scalar.Text(buildings[i]["type"]),Scalar.Integer(buildings[i]["state"])));
            int count=0;
            foreach (var group in groups)
            {
                int keep=group.OrderByDescending(i=>Levels(buildings[i])).First();
                foreach (int i in group) if (i!=keep) { MergeInto(w,keep,i); count++; }
            }
            if (Has(w.State["fin"])) foreach (JObject b in buildings)
                if (!Flag(b,"plot") && !Flag(b,"closed") && !(b["shares"] is JArray s && s.Count>0)) StampLoans(w,NormShares(w,b));
            return count;
        }
    }
}
