using System;
using Policy = Ledger.Simulation.CentralBank;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        public static void CentralBank(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var c=s["central"] as JObject;
            if(c==null) return;
            var b=s["banks"] as JObject; var nat=s["nations"];
            int head=Scalar.Integer(c["ringHead"]);
            bool labour=s["labour"] is JObject;
            bool end=Date(w).MonthEnd;
            int? next=end && b!=null ? (head+1)%13 : (int?)null;
            var owners=labour?NativeWorld.Integers(w.Column(s["states"]["nation"])):null;
            var jobless=labour?w.Column(s["households"]["jobless"]):null;
            var workers=labour?w.Column(s["households"]["labour"]):null;
            (int Nation,double Jobs,double Workers) State(int i) =>
                (owners[i],NativeWorld.NumberAt(jobless,i),NativeWorld.NumberAt(workers,i));
            Policy.Input Country(int i)
            {
                double par=Get(w,nat["par"],i);
                return new Policy.Input {
                    Banking=Get(w,nat["banking"],i),Par=par==0?1:par,
                    Rate=Get(w,c["rate"],i),Target=Get(w,c["rateTarget"],i),
                    Moved=Get(w,c["rateMovedWeek"],i),Limit=Get(w,c["limitFactor"],i),
                    Gold=Get(w,c["gold"],i),Silver=Get(w,c["silver"],i),Lent=Get(w,c["lent"],i),
                    Manual=Get(w,c["manual"],i),Card=Get(w,c["card"],i),
                    Current=Get(w,c["loansRing"],i*13+head),Prior=Get(w,c["loansRing"],i*13+(head+1)%13),
                    Confidence=Get(w,b?["conf"],i,60),Panic=Get(w,b?["panic"],i),
                    BankGold=Get(w,b?["gold"],i),BankSilver=Get(w,b?["silver"],i),
                    Debt=Get(w,b?["cbDebt"],i),Deposits=Get(w,b?["deposits"],i),
                    Capital=Get(w,b?["capital"],i),Loans=Get(w,b?["loans"],i)
                };
            }
            void Write(int i,Policy.Result row)
            {
                Set(w,c["on"],i,row.On); Set(w,c["rate"],i,row.Rate);
                Set(w,c["rateTarget"],i,row.Target); Set(w,c["rateMovedWeek"],i,row.Moved);
                Set(w,c["limitFactor"],i,row.Limit); Set(w,c["gold"],i,row.Gold);
                Set(w,c["silver"],i,row.Silver); Set(w,c["lent"],i,row.Lent); Set(w,c["card"],i,row.Card);
                if(b==null) return;
                Set(w,b["gold"],i,row.BankGold);
                if(b["silver"] is JObject) Set(w,b["silver"],i,row.BankSilver);
                Set(w,b["cbDebt"],i,row.Debt);
                if(next.HasValue) Set(w,c["loansRing"],13*i+next.Value,row.Loans);
            }
            var events=new JArray();
            var tech=nat["tech"] is JObject?w.Column<byte>(nat["tech"]):Array.Empty<byte>();
            double rate=Policy.Apply(Tables(w),(int)s["week"],end,b!=null,labour,tech,
                Scalar.OptionalReal(s["continent"]["bullion"]?["silverPrice"])??1/15.5,State,Country,Write,events);
            if(next.HasValue) c["ringHead"]=next.Value;
            NativeWorld.Put(s["continent"],"rate",rate);
            foreach(JObject reason in events) Emit(w,reasons,reason);
        }
    }
}
