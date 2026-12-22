using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        static void RecordGdp(NativeWorld w)
        {
            var s=w.State; var nat=s["nations"]; var markets=s["markets"];
            int week=Date(w).Week,count=Count(w),goods=Scalar.Integer(s["dims"]["nGoods"]),states=Scalar.Integer(s["dims"]["nStates"]);
            if(!(nat["gdpQ"] is JObject) || w.Column(nat["gdpQ"]).Length!=count*5)
            {
                nat["gdpQ"]=w.AddColumn(new double[count*5]); nat["pxQ"]=w.AddColumn(new double[count*5]);
                nat["wkQ"]=w.AddColumn(Enumerable.Repeat(-1,count*5).ToArray());
            }
            var weeks=w.Column<int>(nat["wkQ"]);
            if(week%13!=0 && weeks.Any(x=>x>=0)) return;
            var totals=new double[count*goods];
            if(markets?["base"] is JObject && markets["demand"] is JObject field)
            {
                var owners=w.Column<int>(s["states"]["nation"]);
                var orders=w.Column<double>(field);
                for(int i=0;i<states;i++)
                {
                    int n=owners[i];
                    if((uint)n>=(uint)count) continue;
                    for(int g=0;g<goods;g++) totals[n*goods+g]+=orders[i*goods+g];
                }
            }
            for(int n=0;n<count;n++)
            {
                int slot=n*5+week/13%5;
                weeks[slot]=week;
                Values(w,"gdpQ")[slot]=Num(w,"outputYear",n);
                Values(w,"pxQ")[slot]=0;
                var capital=Scalar.Text(w.Data["nations"]["rows"][n]["capital"]);
                if(capital==null || !(markets?["base"] is JObject)) continue;
                int? state=Scalar.OptionalInteger(w.Data["states"]["index"][capital]);
                if(!state.HasValue) continue;
                double a=0,b=0;
                for(int g=0;g<goods;g++)
                {
                    string kind=Scalar.Text(w.Data["goods"]["rows"][g]["kind"]);
                    if(totals[n*goods+g]<=0 || (w.Data["services"]==null && (kind=="freight" || kind=="service"))) continue;
                    int cell=state.Value*goods+g;
                    double basis=Get(w,markets["base"],cell),price=Get(w,markets["price"],cell);
                    if(basis<=0 || price<=0) continue;
                    a+=price*totals[n*goods+g]; b+=basis*totals[n*goods+g];
                }
                if(b>0 && !double.IsNaN(a/b) && !double.IsInfinity(a/b)) Values(w,"pxQ")[slot]=a/b;
            }
        }

        static void RecordWeek(NativeWorld w)
        {
            var s=w.State; var nat=s["nations"]; var flows=s["flows"];
            int count=Count(w), slot=GameDate.Slot(Date(w).Week, 52);
            var output=new double[count]; var reserves=new double[count];
            var owners=w.Column(s["states"]["nation"]);
            foreach(var bd in s["buildings"])
            {
                int n=NativeWorld.IntegerAt(owners,BuildingMetrics.StateOf(bd));
                if(bd["acct"] is JObject acct) output[n]+=WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs);
                reserves[n]+=Reserves(bd);
            }
            nat["ringWeeks"]=Math.Min(52,Scalar.Integer(nat["ringWeeks"])+1);
            nat["resWeeks"]=Math.Min(52,Scalar.Integer(nat["resWeeks"])+1);
            for(int n=0;n<count;n++)
            {
                int i=n*52+slot;
                double revenue=Num(w,"tariffWeek",n);
                if(s["fiscal"] is JObject && flows["taxWeek"] is JObject taxes)
                {
                    revenue=Get(w,flows["levyWeek"],n);
                    for(int j=0;j<6;j++) revenue+=Get(w,taxes,n*6+j);
                }
                else if(flows["roadTolls"] is JObject tolls)revenue+=Get(w,tolls,n);
                Values(w,"resSum")[n]+=reserves[n]-Num(w,"resRing",i);
                Values(w,"resRing")[i]=reserves[n];
                if(Num(w,"avgSet",n)!=0)
                {
                    Values(w,"revAvg")[n]+=(revenue-Num(w,"revAvg",n))/13;
                    Values(w,"outAvg")[n]+=(output[n]-Num(w,"outAvg",n))/13;
                }
                else
                {
                    Values(w,"revAvg")[n]=Num(w,"revenueYear",n)>0?Num(w,"revenueYear",n)/52:revenue;
                    Values(w,"outAvg")[n]=Num(w,"outputYear",n)>0?Num(w,"outputYear",n)/52:output[n];
                    Set(w,nat["avgSet"],n,1);
                }
                Values(w,"revenueYear")[n]=52*Num(w,"revAvg",n);
                Values(w,"outputYear")[n]=52*Num(w,"outAvg",n);
            }
            RecordGdp(w);
            if(!(nat["serviceBreach"] is JObject))
            {
                var breach=new byte[count];
                for(int n=0;n<count;n++)
                    if(Num(w,"debt",n)>0 && Num(w,"lastDefault",n,-1)>=0 &&
                       Bonds.MustDefault(Num(w,"serviceYear",n),Num(w,"revenueYear",n),true)) breach[n]=1;
                nat["serviceBreach"]=w.AddColumn(breach);
            }
        }

        static void DefaultTest(NativeWorld w,JArray reasons,JObject scratch,int n)
        {
            if(!(w.State["fiscal"] is JObject f) || Get(w,f["auto"],n)!=0)
            {
                DefaultOn(w,reasons,scratch,n,"reschedule");
                return;
            }
            if(Get(w,f["defaultOpen"],n)>=0) return;
            Set(w,f["defaultOpen"],n,Date(w).Week); Set(w,f["forced"],n,1);
            var card=NativeEvents.Open(w,reasons,scratch,new JObject { ["event"]="M09", ["nation"]=n, ["stage"]="default" });
            if(card==null) return;
            Alert(w,new JObject { ["kind"]="default-card", ["nation"]=Id(w,n), ["card"]=card["id"] });
            Alert(w,new JObject { ["kind"]="forced-budget", ["nation"]=Id(w,n) });
        }

        static void MonthlyBonds(NativeWorld w,JArray reasons,JObject scratch)
        {
            var nat=w.State["nations"];
            for(int n=0;n<Count(w);n++)
            {
                double rev=Num(w,"revenueYear",n),output=Num(w,"outputYear",n),debt=Num(w,"debt",n);
                Values(w,"premium")[n]=PremiumOf(w,n);
                if(InSpell(w,n) && debt<=.9*LimitOf(w,n)+1e-9 && Num(w,"treasury",n)>=0)
                {
                    Set(w,nat["spell"],n,0);
                    Explain(w,reasons,n,"default_end",debt,new JObject {
                        ["debt"]=debt,["credit_limit"]=LimitOf(w,n),["treasury"]=Num(w,"treasury",n),
                        ["weeks"]=Date(w).Week-Num(w,"spellWeek",n)
                    });
                }
                bool crisis=output>0 && debt/output>.8;
                if(crisis && Num(w,"taxCrisis",n)==0) Alert(w,new JObject { ["kind"]="tax-crisis", ["nation"]=Id(w,n),
                    ["debt"]=debt, ["output"]=output, ["debt_output"]=debt/output });
                Set(w,nat["taxCrisis"],n,crisis?1:0);
                bool failed=debt>0 && (w.State["fiscal"] is JObject || rev>0) &&
                    Bonds.MustDefault(Num(w,"serviceYear",n),rev,Num(w,"unpaid",n)==0);
                Set(w,nat["unpaid"],n,0);
                if(!failed) Set(w,nat["serviceBreach"],n,0);
                else if(Num(w,"serviceBreach",n)==0 && !InSpell(w,n)) DefaultTest(w,reasons,scratch,n);
            }
        }

        public static void WeeklyBonds(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State; var nat=s["nations"]; var date=Date(w);
            if(!((s["credit"] as JObject)?["bonds"] is JArray bonds)) return;
            EnsureBook(w);
            RecordWeek(w);
            Array.Clear(Values(w,"serviceYear"),0,Count(w));
            foreach(JObject bond in bonds)
            {
                double face=Scalar.Real(bond["face"]), rate=Scalar.Real(bond["rate"]);
                if(!(face>0)) continue;
                int n=Scalar.Integer(bond["issuer"]),start=Scalar.Integer(bond["start"]),term=Scalar.Integer(bond["term"]);
                if(start!=date.Week) PayHolder(w,bond,rate/52*face,6,reasons,scratch);
                if(term>0 && date.Week>=start+term) RedeemBond(w,bond,face,reasons,scratch);
                else Values(w,"serviceYear")[n]+=face*(rate+(term>0 && !(s["fiscal"] is JObject)?52d/term:0));
            }
            Prune(bonds);
            // Issuers share the same credit market. Each sale uses the balances left by its predecessors.
            for(int n=0;n<Count(w);n++)
            {
                if(Scalar.OptionalFlag(w.Data["nations"]["rows"][n]["playable"])==false) continue;
                double gap=-Num(w,"treasury",n);
                if(gap>1e-9 && !InSpell(w,n))
                {
                    Issue(w,reasons,scratch,n,gap);
                    double debt=Num(w,"debt",n),limit=LimitOf(w,n),unsold=-Num(w,"treasury",n);
                    if(unsold>1e-9 && debt>=limit-1e-9*Math.Max(1,Math.Abs(limit)))
                    {
                        Set(w,nat["spell"],n,1); Set(w,nat["spellWeek"],n,date.Week);
                        Explain(w,reasons,n,"default_spell",unsold,new JObject {
                            ["short"]=gap,["unsold"]=unsold,["debt"]=debt,
                            ["credit_limit"]=double.IsInfinity(limit)?(double?)null:limit,
                            ["cause"]=debt>=limit-1e-9?"credit_limit":"no_buyer"
                        });
                        if(debt>0) DefaultOn(w,reasons,scratch,n,"reschedule");
                        Alert(w,new JObject { ["kind"]="forced-budget", ["nation"]=Id(w,n) });
                    }
                }
                bool carry=Num(w,"treasury",n)<-1e-9 && !InSpell(w,n);
                if(carry && !(nat["carry"] is JObject)) nat["carry"]=w.AddColumn(new byte[Count(w)]);
                if(nat["carry"] is JObject) Set(w,nat["carry"],n,carry?1:0);
            }
            if(date.MonthEnd) MonthlyBonds(w,reasons,scratch);
        }
    }
}
