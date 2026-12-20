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
            => PrivateQuote(w,n,c,budget,room,reserved,null);

        static JObject PrivateQuote(NativeWorld w,int n,JObject c,double? budget,double[] room,double reserved,int[][] eligible)
        {
            var x=w.State; var b=x["banks"] as JObject;
            int host=(int?)c["host"]??n;
            var par=Col(w,x["nations"]["par"]);
            double Fx(int from,int to)=>from==to || par==null ? 1 : par[from]/par[to];
            room??=Col(w,b?["room"]);
            var banks=new JArray();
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
            foreach(int m in lenders)
            {
                banks.Add(new JObject { ["id"]=m, ["foreign"]=m!=host, ["room"]=room?[m]??0, ["fx"]=Fx(host,m),
                    ["abroad"]=Col(w,b?["foreign"])?[m]??0, ["home"]=Col(w,b?["loans"])?[m]??0,
                    ["limit"]=Col(w,x["credit"]?["foreignLimit"])?[m]??.2, ["rate"]=Rate(w,m,m!=host) });
            }
            var u=c["perUnit"]; var p=c["place"] as JObject; var own=p?["own"] as JObject;
            var employment=p?["employ"] as JObject;
            var row=new JObject { ["whole"]=Yes(c["whole"]), ["cost"]=u["cost"], ["exp"]=u["exp"],
                ["time"]=(double?)u["T"]??0, ["own"]=(double?)own?["exp"]??0,
                ["local"]=own!=null && (Yes(own["ring"])||Yes(p["newLine"])), ["room"]=p?["room"],
                ["scale"]=(double?)c["scale"]??0, ["max"]=c["maxSize"], ["moth"]=Yes(p?["moth"]),
                ["employment"]=(double?)employment?["share"]??1, ["hired"]=Yes(employment?["hired"]), ["free"]=Free(c,reserved) };
            var packet=new JObject { ["budget"]=budget??Budget(w,n), ["k"]=n==host?1:Fx(n,host)*.995,
                ["banks"]=banks, ["rows"]=new JArray(row) };
            var quote=(JObject)PrivateQuotes.Run(packet)["quotes"][0];
            // Newtonsoft treats close floating values as equal on assignment. The financed
            // return must replace even a sub-epsilon pre-quote value in the reason.
            void Replace(JToken obj,string key,JToken value)
            {
                obj[key]?.Parent.Remove();
                obj[key]=value;
            }
            Replace(u,"hurdle",quote["hurdle"]); Replace(u,"ret",quote["ret"]);
            if(own!=null) Replace(own,"ret",quote["own"]);
            c["funding"]=new JObject { ["available"]=quote["available"], ["equity"]=quote["equity"], ["loan"]=quote["loan"],
                ["rate"]=(quote["lender"] as JObject)?["rate"], ["missing"]=quote["missing"], ["size"]=quote["size"] };
            foreach(string key in new[]{"available","missing","ret","own","hurdle"}) quote.Remove(key);
            return quote;
        }
    }
}
