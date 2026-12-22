using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static double Minimum(JObject c) => Yes(c["whole"]) ? 1 : .5;
        static double Free(JObject c,double reserved=0)
        {
            var staff=c["place"]?["staff"] as JObject;
            return Scalar.OptionalInteger(staff?["prof"])>=0 && Scalar.OptionalReal(staff["perCap"])>0 ?
                Math.Max(0,Scalar.Real(staff["free"])-reserved)/Scalar.Real(staff["perCap"]) : double.PositiveInfinity;
        }
        static string PlaceHold(JObject c)
        {
            var u=c["perUnit"]; var p=c["place"] as JObject;
            if(!(Scalar.Real(u["ret"])>Scalar.Real(u["hurdle"]))) return "below_hurdle";
            if(Scalar.OptionalReal(p?["room"])<Minimum(c)) return "limit";
            if(p?["own"] is JObject own && (Yes(own["ring"]) || Yes(p["newLine"])) &&
                !(Scalar.Real(own["ret"])>=Scalar.Real(u["hurdle"]))) return "state_return";
            if(Yes(p?["moth"])) return "mothballed";
            if(p?["employ"] is JObject e && Scalar.OptionalReal(e["share"])<.8 && !Yes(e["hired"])) return "low_employment";
            return null;
        }
        public static string InvestorHold(JObject c) => PlaceHold(c) ?? (Free(c)<Minimum(c) ? "no_staff" : null);
        static double Budget(NativeWorld w,int n) =>
            Math.Min(1,Col(w,w.State["politics"]?["investMult"])?[n]??1)*Math.Max(0,Col(w,w.State["nations"]["ownersCash"])[n]);

        public static JObject PrivateQuote(NativeWorld w,int n,JObject c,double? budget=null,double[] room=null,double reserved=0) =>
            QuoteReport(w,n,c,budget,room,reserved,null);

        // A report compares alternative sites without issuing loans. Bank terms
        // stay fixed for this read only. Each candidate still gets its own quote.
        internal static Func<JObject,JObject> PreviewQuotes(NativeWorld w,int n)
        {
            var terms=new Terms[Scalar.Integer(w.State["dims"]["nNations"])];
            return candidate=>QuoteReport(w,n,candidate,null,null,0,terms);
        }

        static JObject QuoteReport(NativeWorld w,int n,JObject c,double? budget,double[] room,double reserved,Terms[] terms)
        {
            var u=c["perUnit"]; var p=c["place"] as JObject; var own=p?["own"] as JObject;
            var employment=p?["employ"] as JObject;
            var row=new PrivateQuotes.Project { Whole=Yes(c["whole"]),Cost=Scalar.Real(u["cost"]),Exp=Scalar.Real(u["exp"]),
                Time=Scalar.OptionalReal(u["T"])??0,Own=Scalar.OptionalReal(own?["exp"])??0,
                Local=own!=null && (Yes(own["ring"])||Yes(p["newLine"])),Room=Scalar.OptionalReal(p?["room"]),
                Scale=Scalar.OptionalReal(c["scale"])??0,Max=Scalar.OptionalReal(c["maxSize"]),Moth=Yes(p?["moth"]),
                Employment=Scalar.OptionalReal(employment?["share"])??1,Hired=Yes(employment?["hired"]),Free=Free(c,reserved) };
            var quote=PrivateQuote(w,n,Scalar.OptionalInteger(c["host"])??n,row,budget,room,null,terms);
            Funding(c,quote);
            return quote.Report();
        }

        // Lending terms are unchanged across rejected bids. Accepted projects
        // and method switches can change available credit, so callers invalidate
        // the cached terms while retaining the plan's fixed eligibility list.
        readonly struct Terms
        {
            internal readonly PrivateQuotes.Bank[] Banks;
            internal readonly double Conversion;
            internal readonly int Revision;
            internal Terms(PrivateQuotes.Bank[] banks,double conversion,int revision)
            {
                Banks=banks;
                Conversion=conversion;
                Revision=revision;
            }
        }

        static PrivateQuotes.Quote PrivateQuote(NativeWorld w,int n,int host,PrivateQuotes.Project row,
            double? budget,double[] room,int[][] eligible,Terms[] cache=null,int revision=0)
        {
            var terms=cache==null?default:cache[host];
            if(terms.Banks==null || terms.Revision!=revision)
            {
                terms=ReadTerms(w,n,host,room,eligible,terms.Banks,revision);
                if(cache!=null)cache[host]=terms;
            }
            return PrivateQuotes.Calculate(row,terms.Banks,budget??Budget(w,n),terms.Conversion);
        }

        static Terms ReadTerms(NativeWorld w,int n,int host,double[] room,int[][] eligible,PrivateQuotes.Bank[] storage,int revision)
        {
            var x=w.State; var b=x["banks"] as JObject;
            var par=Col(w,x["nations"]["par"]);
            double Fx(int from,int to)=>from==to || par==null ? 1 : par[from]/par[to];
            room??=Col(w,b?["room"]);
            // Eligibility stays fixed during planning. Lending room and balances change after each project.
            int[] Lenders()
            {
                var ids=new System.Collections.Generic.List<int>();
                var rules=LendingFor(w);
                int count=Scalar.Integer(x["dims"]["nNations"]);
                int week=Scalar.Integer(x["week"]);
                var freeze=b?["freezeUntil"] is JObject marker ? w.Column(marker) : null;
                for(int m=0;m<count;m++)
                {
                    if(!(rules?.Open(m)??(At(w,x["nations"]["banking"],m,2)!=0)) ||
                        (freeze==null ? -1 : NativeWorld.IntegerAt(freeze,m))>week ||
                        (m!=host && !(rules?.Foreign(m,host)??ForeignPolicy(w,m,host)))) continue;
                    ids.Add(m);
                }
                return ids.ToArray();
            }
            var lenders=eligible==null ? Lenders() : (eligible[host]??=Lenders());
            var banks=storage??new PrivateQuotes.Bank[lenders.Length];
            var abroad=Col(w,b?["foreign"]); var home=Col(w,b?["loans"]);
            var limits=Col(w,x["credit"]?["foreignLimit"]);
            for(int i=0;i<lenders.Length;i++)
            {
                int m=lenders[i];
                banks[i]=new PrivateQuotes.Bank { Id=m,Foreign=m!=host,Room=room?[m]??0,Fx=Fx(host,m),
                    Abroad=abroad?[m]??0,Home=home?[m]??0,Limit=limits?[m]??.2,Rate=Rate(w,m,m!=host) };
            }
            return new Terms(banks,n==host?1:Fx(n,host)*.995,revision);
        }

        static void Funding(JObject c,PrivateQuotes.Quote quote)
        {
            var u=c["perUnit"]; var own=c["place"]?["own"] as JObject;
            // Newtonsoft treats close floating values as equal on assignment. The financed
            // return must replace even a sub-epsilon pre-quote value in the reason.
            void Replace(JToken obj,string key,JToken value)
            {
                obj[key]?.Parent.Remove();
                obj[key]=value;
            }
            Replace(u,"hurdle",quote.Hurdle); Replace(u,"ret",quote.Return);
            if(own!=null) Replace(own,"ret",quote.Own);
            c["funding"]=new JObject { ["available"]=quote.Available, ["equity"]=quote.Equity, ["loan"]=quote.Debt,
                ["rate"]=quote.Lender?.Rate, ["missing"]=quote.Missing, ["size"]=quote.Size };
        }
    }
}
