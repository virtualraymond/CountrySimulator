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

        internal static Func<JObject,JObject> PreviewQuotes(NativeWorld w,int n)
        {
            double budget=Budget(w,n);
            return candidate=>PrivateQuote(w,n,candidate,budget);
        }

        public static JObject PrivateQuote(NativeWorld w,int n,JObject c,double? budget=null,double reserved=0)
        {
            var u=c["perUnit"]; var p=c["place"] as JObject; var own=p?["own"] as JObject;
            var employment=p?["employ"] as JObject;
            var row=new PrivateQuotes.Project { Whole=Yes(c["whole"]),Cost=Scalar.Real(u["cost"]),Exp=Scalar.Real(u["exp"]),
                Time=Scalar.OptionalReal(u["T"])??0,Own=Scalar.OptionalReal(own?["exp"])??0,
                Local=own!=null && (Yes(own["ring"])||Yes(p["newLine"])),Room=Scalar.OptionalReal(p?["room"]),
                Scale=Scalar.OptionalReal(c["scale"])??0,Max=Scalar.OptionalReal(c["maxSize"]),Moth=Yes(p?["moth"]),
                Employment=Scalar.OptionalReal(employment?["share"])??1,Hired=Yes(employment?["hired"]),Free=Free(c,reserved) };
            var quote=PrivateQuote(w,n,Scalar.OptionalInteger(c["host"])??n,row,budget??Budget(w,n));
            Funding(c,quote);
            return quote.Report();
        }

        static PrivateQuotes.Quote PrivateQuote(NativeWorld w,int n,int host,PrivateQuotes.Project row,double budget)
        {
            return PrivateQuotes.Calculate(row,budget,NativeConstruction.HostRate(w,n,host));
        }

        static void Funding(JObject c,PrivateQuotes.Quote quote)
        {
            var u=c["perUnit"]; var own=c["place"]?["own"] as JObject;
            // Newtonsoft treats close floating values as equal on assignment. The pool
            // return must replace even a sub-epsilon pre-quote value in the reason.
            void Replace(JToken obj,string key,JToken value)
            {
                obj[key]?.Parent.Remove();
                obj[key]=value;
            }
            Replace(u,"hurdle",quote.Hurdle); Replace(u,"ret",quote.Return);
            if(own!=null) Replace(own,"ret",quote.Own);
            c["funding"]=new JObject { ["available"]=quote.Available, ["equity"]=quote.Equity, ["loan"]=0d,
                ["rate"]=null, ["missing"]=quote.Missing, ["size"]=quote.Size };
        }
    }
}
