using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeCurrency
    {
        static double Num(NativeWorld w,string key,int n,double fallback=0) => Get(w,w.State["nations"][key],n,fallback);
        static double[] Values(NativeWorld w,string key) => w.Column<double>(w.State["nations"][key]);
        static double Par(NativeWorld w,int n) => Num(w,"par",n)==0 ? 1 : Num(w,"par",n);
        public static bool InSpell(NativeWorld w,int n) => Num(w,"spell",n)==1;
        public static double BorrowRate(NativeWorld w,int n) => (BankRate(w,n)+PremiumOf(w,n))*LoanRateMult(w,n);
        public static double LoanRateMult(NativeWorld w,int n)
        {
            var fx=w.State["lawFx"] as JObject;
            double mult=Get(w,fx?["loanRate"],n);
            return mult==0?1:mult;
        }
        static double Reserves(JToken bd)
        {
            double cash=Scalar.OptionalReal(bd["cash"])??0;
            if(cash<=0 || BuildingMetrics.Plot(bd) || Scalar.OptionalFlag(bd["closed"])==true) return 0;
            if(!(bd["shares"] is JArray shares) || shares.Count<=1) return Scalar.OptionalInteger(bd["ownerType"])==4?0:cash;
            double all=0,treasury=0;
            foreach(var share in shares)
            {
                all+=Scalar.Real(share["lv"]);
                if(Scalar.Integer(share["type"])==4 && Scalar.OptionalInteger(share["heldBy"])==null) treasury+=Scalar.Real(share["lv"]);
            }
            return cash*(1-(all>0?treasury/all:0));
        }
        static double Mean(NativeWorld w,int n)
        {
            int weeks=Scalar.OptionalInteger(w.State["nations"]["resWeeks"])??0;
            if(weeks>0) return Num(w,"resSum",n)/weeks;
            double total=0;
            foreach(var bd in w.State["buildings"])
                if(Get(w,w.State["states"]["nation"],BuildingMetrics.StateOf(bd))==n) total+=Reserves(bd);
            return total;
        }
        public static double LimitOf(NativeWorld w,int n) =>
            !(Scalar.OptionalInteger(w.State["nations"]["ringWeeks"])>0) && Num(w,"avgSet",n)==0 ? double.PositiveInfinity :
            Bonds.CreditLimit(Num(w,"outputYear",n),Mean(w,n));

        static double Premium(NativeWorld w,int n,double extra,JObject parts)
        {
            bool fiscal=w.State["fiscal"] is JObject;
            double debt=Num(w,"debt",n)+extra, revenue=fiscal?0:Num(w,"revenueYear",n), output=Num(w,"outputYear",n);
            double defaults=0, limit=Bonds.CreditLimit(output,Mean(w,n));
            foreach(var d in w.State["credit"]["defaults"])
                if(Scalar.Integer(d["nation"])==n && Scalar.Integer(d["week"])>Date(w).Week-1560)
                    defaults+=fiscal && (Scalar.Text(d["kind"])=="partial" || Scalar.Text(d["kind"])=="full")?2:1;
            double conf=Get(w,w.State["banks"]?["conf"],n,60), standard=Num(w,"standard",n,2);
            double politics=Get(w,(w.State["politics"] as JObject)?["premiumAdd"],n);
            if(parts!=null)
            {
                parts["premium_base"]=.005;
                parts["premium_debt_level"]=revenue>0?.01*Math.Max(0,debt/revenue-1)/.5:0;
                parts["premium_past_default"]=.03*defaults;
                parts["premium_low_conf"]=conf<30?.02:0;
                parts["premium_standard"]=standard==3?.015:standard==2?-.005:0;
                parts["premium_debt_step"]=output>0 && debt>limit?.01*(debt-limit)/(.1*output):0;
                if(politics!=0) parts["premium_politics"]=politics;
            }
            return Bonds.Premium(debt,revenue,output,limit,defaults,conf,standard,politics);
        }
        public static double PremiumOf(NativeWorld w,int n,double extraDebt=0) => Premium(w,n,extraDebt,null);

        static void Explain(NativeWorld w,JArray reasons,int n,string act,double amount,JObject factors)
        {
            Emit(w,reasons,new JObject { ["kind"]="bond", ["actor"]=new JObject { ["type"]="nation", ["id"]=Id(w,n) }, ["act"]=act,
                ["amount"]=amount,
                ["because"]=new JArray(factors.Properties().Select(p=>new JObject { ["factor"]=p.Name,["value"]=p.Value })) });
        }
        static void Ratios(NativeWorld w,int n,JObject factors)
        {
            double output=Num(w,"outputYear",n),rev=Num(w,"revenueYear",n);
            factors["debt_output"]=output>0?Num(w,"debt",n)/output:(double?)null;
            factors["service_revenue"]=rev>0?Num(w,"serviceYear",n)/rev:(double?)null;
        }

        static double ForeignRoom(NativeWorld w,int m,int n)
        {
            var s=w.State; var cr=s["credit"]; var b=s["banks"]; var techs=w.Data["techs"];
            int? tech=Scalar.OptionalInteger(techs?["index"]?["T-39"]);
            if(!tech.HasValue || Num(w,"tech",m*((JArray)techs["rows"]).Count+tech.Value)!=1 ||
               Get(w,cr["controls"],m)!=0 || Get(w,cr["controls"],n)!=0 || Num(w,"bondBanUntil",n)>Date(w).Week) return 0;
            if(s["diplo"] is JObject dip)
            {
                if(Get(w,dip["rel"],m*Count(w)+n)<-25) return 0;
                string a=Scalar.Text(dip["ids"][m]),z=Scalar.Text(dip["ids"][n]);
                foreach(var o in (s["trade"]?["overrides"] as JArray)??new JArray())
                {
                    if(Scalar.Text(o["kind"])!="embargo" || Scalar.Integer(o["until"])<=Date(w).Week) continue;
                    string from=Scalar.Text(o["nation"]),to=Scalar.Text(o["target"]);
                    if((from==a && to==z)||(from==z && to==a)) return 0;
                }
            }
            double room=NativeFinance.RoomOf(w,m);
            if(room<=0) return 0;
            double lim=Get(w,cr["foreignLimit"],m,.2),abroad=Get(w,b["foreign"],m)+Get(w,b["foreignBonds"],m);
            double total=abroad+Get(w,b["loans"],m)+Get(w,b["bondsHeld"],m);
            return Math.Max(0,Math.Min(room,lim<1?(lim*total-abroad)/(1-lim):double.PositiveInfinity));
        }

        static void EnsureBook(NativeWorld w)
        {
            int count=Count(w); var nat=w.State["nations"];
            if(nat["spell"] is JObject && w.Column(nat["spell"]).Length==count) return;
            nat["spell"]=w.AddColumn(new byte[count]);
            nat["spellWeek"]=w.AddColumn(Enumerable.Repeat(-1,count).ToArray());
            nat["resRing"]=w.AddColumn(new double[count*52]); nat["resSum"]=w.AddColumn(new double[count]); nat["resWeeks"]=0;
            nat["ownBondKey"]=w.AddColumn(Enumerable.Repeat(-1,count).ToArray());
            nat["ownBondBase"]=w.AddColumn(new double[count]); nat["ownBondBought"]=w.AddColumn(new double[count]);
        }

        public static JArray Issue(NativeWorld w,JArray reasons,JObject scratch,int n,double face,string kind="10y",string purpose="deficit")
        {
            var ids=new JArray();
            int term=kind switch {"10y"=>520,"20y"=>1040,"perpetual"=>0,_=>-1};
            if(!(face>0) || term<0) return ids;
            EnsureBook(w);
            var s=w.State; var nat=s["nations"]; var cr=s["credit"]; var date=Date(w);
            var factors=new JObject {["premium"]=0};
            double premium=Premium(w,n,0,factors),rate=(BankRate(w,n)+premium)*LoanRateMult(w,n);
            factors["premium"]=premium;
            double limit=LimitOf(w,n);
            bool spell=InSpell(w,n);
            double barred=Math.Max(0,face-(spell?0:Math.Max(0,limit-Num(w,"debt",n)))),left=face-barred;
            void Sell(double amount,string holderType,int holder)
            {
                int id=Scalar.Integer(cr["nextId"]); cr["nextId"]=id+1;
                var bond=new JObject { ["id"]=id, ["issuer"]=n, ["kind"]=kind, ["face"]=amount, ["rate"]=rate, ["start"]=date.Week,
                    ["term"]=term, ["holderType"]=holderType, ["holder"]=holder, ["purpose"]=purpose };
                ((JArray)cr["bonds"]).Add(bond);
                Values(w,"debt")[n]+=amount;
                if(holderType=="owners")
                {
                    Values(w,"ownersCash")[n]-=amount; Values(w,"treasury")[n]+=amount;
                    Values(w,"ownBondBought")[n]+=amount;
                }
                else
                {
                    if(holderType=="foreign") ShipMetal(w,reasons,scratch,holder,n,amount*Par(w,n));
                    NativeFinance.BankOp(w,reasons,scratch,holder,5,4,n,amount,bond);
                }
                ids.Add(id); left-=amount;
            }
            double room=!(s["fin"] is JObject) || date.Week<Get(w,(s["politics"] as JObject)?["bondRefuseUntil"],n)
                ?0:NativeFinance.RoomOf(w,n);
            if(left>0 && room>0) Sell(Math.Min(left,room),"bank",n);
            double own=Num(w,"ownersCash",n); int key=date.Year*12+date.Month;
            if(Num(w,"ownBondKey",n)!=key)
            {
                Set(w,nat["ownBondKey"],n,key);
                Values(w,"ownBondBase")[n]=Math.Max(0,own); Values(w,"ownBondBought")[n]=0;
            }
            double available=Math.Min(left,Math.Min(own,.15*Num(w,"ownBondBase",n)-Num(w,"ownBondBought",n)));
            if(available>0) Sell(available,"owners",n);
            for(int m=0;m<Count(w) && left>0 && s["fin"] is JObject;m++)
            {
                if(m==n) continue;
                double f=Math.Min(left,ForeignRoom(w,m,n)/(Par(w,n)/Par(w,m)));
                if(f>0) Sell(f,"foreign",m);
            }
            left+=barred;
            factors["rate"]=rate; factors["kind"]=kind; factors["purpose"]=purpose; factors["unsold"]=left;
            factors["credit_limit"]=double.IsInfinity(limit)?(double?)null:limit;
            factors["over_limit"]=barred; factors["in_default"]=spell?1:0;
            Ratios(w,n,factors);
            Explain(w,reasons,n,"issue",face-left,factors);
            return ids;
        }

        static void PayHolder(NativeWorld w,JObject bond,double amount,int op,JArray reasons,JObject scratch)
        {
            if(!(amount>0)) return;
            int n=Scalar.Integer(bond["issuer"]), holder=Scalar.Integer(bond["holder"]);
            if(Scalar.Text(bond["holderType"])=="owners")
            {
                Values(w,"treasury")[n]-=amount;
                Values(w,"ownersCash")[holder]+=amount;
                if(op!=7 && w.State["flows"]?["treasuryOut"] is JObject field) w.Column<double>(field)[n]+=amount;
                return;
            }
            if(Scalar.Text(bond["holderType"])=="foreign") ShipMetal(w,reasons,scratch,n,holder,amount*Par(w,n));
            else holder=n;
            NativeFinance.BankOp(w,reasons,scratch,holder,op,4,n,amount,bond);
        }
        public static double RedeemBond(NativeWorld w,JObject bond,double amount,JArray reasons,JObject scratch)
        {
            double x=Math.Min(Math.Max(0,amount),Math.Max(0,Scalar.Real(bond["face"])));
            if(!(x>0)) return 0;
            PayHolder(w,bond,x,7,reasons,scratch);
            NativeWorld.Put(bond,"face",Scalar.Real(bond["face"])-x);
            Values(w,"debt")[Scalar.Integer(bond["issuer"])]-=x;
            return x;
        }
        public static double RedeemEarly(NativeWorld w,JArray reasons,JObject scratch,int n,double amount)
        {
            double left=Math.Max(0,amount);
            if(!(left>0)) return 0;
            return RedeemOrdered(w,reasons,scratch,amount,RepaymentOrder(w,n));
        }

        internal static IOrderedEnumerable<JObject> RepaymentOrder(NativeWorld w,int n) =>
            ((w.State["credit"]?["bonds"] as JArray)??new JArray()).OfType<JObject>()
                .Where(b=>Scalar.Integer(b["issuer"])==n && Scalar.Real(b["face"])>0)
                .OrderByDescending(b=>Scalar.Real(b["rate"])).ThenBy(b=>Scalar.Integer(b["id"]));

        internal static double RedeemOrdered(NativeWorld w,JArray reasons,JObject scratch,double amount,
            System.Collections.Generic.IEnumerable<JObject> ordered)
        {
            double left=amount;
            foreach(var bond in ordered)
            {
                if(!(left>0)) break;
                left-=RedeemBond(w,bond,left,reasons,scratch);
            }
            return amount-left;
        }

        static void Prune(JArray bonds)
        {
            for(int i=bonds.Count-1;i>=0;i--) if(!(Scalar.Real(bonds[i]["face"])>0)) bonds.RemoveAt(i);
        }
        public static double DefaultOn(NativeWorld w,JArray reasons,JObject scratch,int n,string level)
        {
            double share=level switch {"reschedule"=>.2,"partial"=>.5,"full"=>1,_=>0};
            if(share==0) return 0;
            var nat=w.State["nations"]; var cr=w.State["credit"]; var bonds=(JArray)cr["bonds"]; double lost=0;
            foreach(JObject bond in bonds)
            {
                if(Scalar.Integer(bond["issuer"])!=n || !(Scalar.Real(bond["face"])>0)) continue;
                double amount=Scalar.Real(bond["face"])*share;
                if(Scalar.Text(bond["holderType"])!="owners") NativeFinance.WriteOff(w,reasons,scratch,bond,amount,"bond_default");
                NativeWorld.Put(bond,"face",Scalar.Real(bond["face"])-amount); lost+=amount;
            }
            Values(w,"debt")[n]-=lost;
            if(share==1) Prune(bonds);
            ((JArray)cr["defaults"]).Add(new JObject { ["nation"]=n, ["week"]=Date(w).Week, ["kind"]=level });
            if(!(nat["serviceBreach"] is JObject)) nat["serviceBreach"]=w.AddColumn(new byte[Count(w)]);
            Set(w,nat["serviceBreach"],n,1);
            if(level=="full") Set(w,nat["bondBanUntil"],n,Date(w).Week+780);
            var factors=new JObject {["premium"]=Num(w,"premium",n)};
            Ratios(w,n,factors);
            Explain(w,reasons,n,level=="full"?"default":level=="partial"?"partial_default":level,lost,factors);
            return lost;
        }

        internal static void BondCard(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice)
        {
            int n=Scalar.Integer(card["nation"]);
            if(Scalar.Text(card["event"])=="M07")
            {
                if(choice=="B") Issue(w,reasons,scratch,n,.1*Get(w,w.State["banks"]["deposits"],n),"10y","gold");
                return;
            }
            if(!(w.State["fiscal"] is JObject f)) return;
            Set(w,f["forced"],n,0); Set(w,f["defaultOpen"],n,-1);
            DefaultOn(w,reasons,scratch,n,choice=="partial" || choice=="full"?choice:"reschedule");
            if(choice=="partial") Alert(w,new JObject { ["kind"]="relations-hit", ["nation"]=Id(w,n) });
        }
    }
    public static partial class NativeEvents
    {
        static partial void BondChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied)
        {
            NativeCurrency.BondCard(w,card,reasons,scratch,choice);
            applied=true;
        }
    }
}
