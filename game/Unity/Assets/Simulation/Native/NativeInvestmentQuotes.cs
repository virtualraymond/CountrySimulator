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
            return (int?)staff?["prof"]>=0 && (double?)staff["perCap"]>0 ?
                Math.Max(0,(double)staff["free"]-reserved)/(double)staff["perCap"] : double.PositiveInfinity;
        }
        static string PlaceHold(JObject c)
        {
            var u=c["perUnit"]; var p=c["place"] as JObject;
            if(!((double)u["ret"]>(double)u["hurdle"])) return "below_hurdle";
            if((double?)p?["room"]<Minimum(c)) return "limit";
            if(p?["own"] is JObject own && (Yes(own["ring"]) || Yes(p["newLine"])) &&
                !((double)own["ret"]>=(double)u["hurdle"])) return "state_return";
            if(Yes(p?["moth"])) return "mothballed";
            if(p?["employ"] is JObject e && (double?)e["share"]<.8 && !Yes(e["hired"])) return "low_employment";
            return null;
        }
        public static string InvestorHold(JObject c) => PlaceHold(c) ?? (Free(c)<Minimum(c) ? "no_staff" : null);
        static double SizeOf(JObject c)
        {
            double ret=(double)c["perUnit"]["ret"], hurdle=(double)c["perUnit"]["hurdle"];
            if(!(ret>hurdle)) return 0;
            double room=(double?)c["place"]?["room"]??double.PositiveInfinity;
            if(Yes(c["whole"])) return room<1?0:1;
            double size=(double)c["scale"]*.02*Math.Min(5,(ret-hurdle)/.05);
            return (double?)c["maxSize"] is double max ? Math.Min(size,max) : Math.Min(room,Math.Max(.5,size));
        }
        static double Budget(NativeWorld w,int n) =>
            Math.Min(1,Col(w,w.State["politics"]?["investMult"])?[n]??1)*Math.Max(0,Col(w,w.State["nations"]["ownersCash"])[n]);

        public static JObject PrivateQuote(NativeWorld w,int n,JObject c,double? budget=null,double[] room=null,double reserved=0)
        {
            var u=c["perUnit"]; var p=c["place"] as JObject; var own=p?["own"] as JObject;
            var employment=p?["employ"] as JObject;
            var row=new PrivateQuotes.Project { Whole=Yes(c["whole"]),Cost=(double)u["cost"],Exp=(double)u["exp"],
                Time=(double?)u["T"]??0,Own=(double?)own?["exp"]??0,
                Local=own!=null && (Yes(own["ring"])||Yes(p["newLine"])),Room=(double?)p?["room"],
                Scale=(double?)c["scale"]??0,Max=(double?)c["maxSize"],Moth=Yes(p?["moth"]),
                Employment=(double?)employment?["share"]??1,Hired=Yes(employment?["hired"]),Free=Free(c,reserved) };
            var quote=PrivateQuote(w,n,(int?)c["host"]??n,row,budget,room,null);
            Funding(c,quote);
            return quote.Report();
        }

        static PrivateQuotes.Quote PrivateQuote(NativeWorld w,int n,int host,PrivateQuotes.Project row,
            double? budget,double[] room,int[][] eligible)
        {
            var x=w.State; var b=x["banks"] as JObject;
            var par=Col(w,x["nations"]["par"]);
            double Fx(int from,int to)=>from==to || par==null ? 1 : par[from]/par[to];
            room??=Col(w,b?["room"]);
            // Eligibility stays fixed during planning. Lending room and balances change after each project.
            int[] Lenders()
            {
                var ids=new System.Collections.Generic.List<int>();
                for(int m=0;m<(int)x["dims"]["nNations"];m++)
                {
                    if(At(w,x["nations"]["banking"],m,2)==0 || At(w,b?["freezeUntil"],m,-1)>(int)x["week"] ||
                        (m!=host && !ForeignOk(w,m,host))) continue;
                    ids.Add(m);
                }
                return ids.ToArray();
            }
            var lenders=eligible==null ? Lenders() : (eligible[host]??=Lenders());
            var banks=new PrivateQuotes.Bank[lenders.Length];
            var abroad=Col(w,b?["foreign"]); var home=Col(w,b?["loans"]);
            var limits=Col(w,x["credit"]?["foreignLimit"]);
            for(int i=0;i<lenders.Length;i++)
            {
                int m=lenders[i];
                banks[i]=new PrivateQuotes.Bank { Id=m,Foreign=m!=host,Room=room?[m]??0,Fx=Fx(host,m),
                    Abroad=abroad?[m]??0,Home=home?[m]??0,Limit=limits?[m]??.2,Rate=Rate(w,m,m!=host) };
            }
            return PrivateQuotes.Calculate(row,banks,budget??Budget(w,n),n==host?1:Fx(n,host)*.995);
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
