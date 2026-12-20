using System;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeDiplomacy
    {
        int Owner(int s)=>(int)Read(state["states"]["nation"],s);
        int S=>Scalar.Integer(state["dims"]["nStates"]);
        double Fx(int a,int b)=>a==b?1:Read(nations["par"],a,1)/Read(nations["par"],b,1);
        bool CanMove(int s,int m)
        {
            int n=Owner(s);
            return m>=0 && m<N && m!=n && Enumerable.Range(0,S).Count(i=>Owner(i)==n)>1
                && Capital(n)!=s && Read(state["fiscal"]?["capital"],n,-1)!=s;
        }
        int[] Neighbours(int s)
        {
            string id=Scalar.Text(tables["states"][s]["id"]);
            var found=new System.Collections.Generic.SortedSet<int>();
            foreach(var r in tables.Rows("legs"))
            {
                if(r["modes"] is JArray modes && !modes.Any(x=>Scalar.Text(x)=="road" || Scalar.Text(x)=="rail")) continue;
                string other=Scalar.Text(r["from"])==id?Scalar.Text(r["to"]):Scalar.Text(r["to"])==id?Scalar.Text(r["from"]):null;
                if(other==null) continue;
                int i=tables["states"].IndexOf(other);
                if(i>=0 && Owner(i)>=0 && Owner(i)!=Owner(s)) found.Add(Owner(i));
            }
            return found.ToArray();
        }
        public static int DefectTarget(NativeWorld w,int s)
        {
            var ctx=new NativeDiplomacy(w);
            var inc=w.State["progress"]?["feed"]?["inc"];
            double own=ctx.Read(inc,ctx.Owner(s)),high=0;
            int best=-1;
            foreach(int m in ctx.Neighbours(s))
            {
                double value=ctx.Read(inc,m);
                if(value>high && (own<=0 || value>=1.25*own)){high=value;best=m;}
            }
            return best;
        }
        int LandState(int m,int n)
        {
            if(n<0 || n==m) return -1;
            double tax=Read(state["fiscal"]?["taxYear"]??nations["revenueYear"],n);
            if(Read(nations["debt"],n)<=3*tax) return -1;
            int best=-1;
            var pop=state["households"]["pop"];
            for(int s=0;s<S;s++)
                if(Owner(s)==n && CanMove(s,m) && Neighbours(s).Contains(m) &&
                    (best<0 || Read(pop,s)<Read(pop,best))) best=s;
            return best;
        }
        void LandForDebt(int m,int n)
        {
            int s=LandState(m,n);
            if(s<0) return;
            var credit=state["credit"];
            var debt=w.Column<double>(nations["debt"]);
            double gone=0;
            if(credit?["bonds"] is JArray bonds)
            {
                foreach(JObject b in bonds)
                {
                    if(Scalar.Integer(b["issuer"])!=n || Scalar.Text(b["holderType"])!="bank" || Scalar.Integer(b["holder"])!=m || Scalar.Real(b["face"])<=0) continue;
                    NativeFinance.WriteOff(w,reasons,scratch,b,Scalar.Real(b["face"]),"land_for_debt");
                    debt[n]-=Scalar.Real(b["face"]); gone+=Scalar.Real(b["face"]); b["face"]=0;
                }
                credit["bonds"]=new JArray(bonds.Where(b=>Scalar.Real(b["face"])>0));
            }
            foreach(JObject loan in credit?["loans"] as JArray ?? new JArray())
                if(Scalar.Integer(loan["bank"])==m && Scalar.Integer(loan["bType"])==4 && Scalar.Integer(loan["bId"])==n)
                    gone+=NativeFinance.WriteOff(w,reasons,scratch,loan,Scalar.Real(loan["principal"])+Scalar.Real(loan["arrears"]),"land_for_debt");
            Reason(m,"land_for_debt",n,gone,Factor("state",tables["states"][s]["id"]),Factor("debt",debt[n]));
            Move(s,m,"land_for_debt");
        }
        void Territory(int a,string act,int s,double amount,params JObject[] why)
        {
            reasons.Add(new JObject{["week"]=week,["kind"]="diplo",["actor"]=Nation(a),["act"]=act,
                ["target"]=new JObject{["type"]="state",["id"]=tables["states"][s]["id"]},
                ["amount"]=amount,["because"]=new JArray(why)});
        }
        double Power(int n,bool defending)
        {
            double total=GdpGold(w,n);
            for(int g=0;g<N;g++) if(g!=n && (D("ally",g*N+n)==2 || D("ally",n*N+g)==2 ||
                defending && D("ally",g*N+n)==1)) total+=GdpGold(w,g);
            return total;
        }
        void Claims()
        {
            if(!(d["claims"] is JArray claims) || claims.Count==0) return;
            d["claims"]=new JArray();
            foreach(var claim in claims)
            {
                int a=Scalar.Integer(claim["claimant"]),s=Scalar.Integer(claim["state"]),b=Owner(s);
                if(a==b) continue;
                Memory(a,b,-25,260,"claim");
                double power=Power(a,false),holder=Power(b,true);
                double ratio=holder>0?power/holder:power>0?double.PositiveInfinity:0;
                Territory(a,"claim",s,ratio,Factor("power",power),Factor("holder_power",holder),Factor("bar",2));
                if(ratio>=2) Move(s,a,"claim");
            }
        }
        public static bool TransferState(NativeWorld w,JArray reasons,JObject scratch,int s,int m,string why)
            => new NativeDiplomacy(w,reasons,scratch).Move(s,m,why);

        bool Move(int s,int m,string why)
        {
            if(!CanMove(s,m)) return false;
            int n=Owner(s);
            var treasury=w.Column<double>(nations["treasury"]);
            var cash=w.Column<double>(state["households"]["cash"]);
            int np=cash.Length/S;
            var amounts=cash.Skip(s*np).Take(np).ToList();
            var buildings=state["buildings"].OfType<JObject>().Where(x=>Scalar.Integer(x["state"])==s).ToArray();
            var sites=(state["sites"] as JArray ?? new JArray()).OfType<JObject>().Where(x=>Scalar.Integer(x["state"])==s).ToArray();
            var holders=buildings.Concat(sites).ToArray();
            amounts.AddRange(holders.Select(x=>Scalar.Real(x["cash"])));
            double total=0;
            for(int i=0;i<amounts.Count;i++)
            {
                double v=amounts[i];
                total+=v; treasury[n]+=v;
                if(i<np) cash[s*np+i]=0; else holders[i-np]["cash"]=0;
            }
            double k;
            if(total>0) k=NativeTrade.PayAcross(w,reasons,scratch,4,n,4,m,total,"redeem")/total;
            else if(total<0)
            {
                double send=-total/(Fx(m,n)*.995);
                NativeTrade.PayAcross(w,reasons,scratch,4,m,4,n,send,"redeem");
                k=send/-total;
            }
            else k=Fx(n,m);
            var owner=w.Column(state["states"]["nation"]);
            owner.SetValue(Convert.ChangeType(m,owner.GetType().GetElementType()),s);
            foreach(var x in sites){x["nation"]=m;if(Scalar.OptionalInteger(x["owner"])==n)x["owner"]=m;}
            foreach(var b in buildings)
            {
                if(b["shares"] is JArray shares && shares.Count>1)
                {
                    foreach(var sh in shares) if(Scalar.Integer(sh["id"])==n) sh["id"]=m;
                    NativeFirms.SyncOwner(b,week);
                }
                if(b["ownerNation"]==null || Scalar.OptionalInteger(b["ownerNation"])==n) b["ownerNation"]=m;
            }
            for(int i=0;i<amounts.Count;i++)
            {
                double v=amounts[i]*k;
                treasury[m]-=v;
                if(i<np) cash[s*np+i]=v; else holders[i-np]["cash"]=v;
            }
            if(state["banks"] is JObject banks && state["credit"]?["loans"] is JArray loans)
            foreach(var l in loans)
            {
                if(Scalar.Integer(l["cur"])!=n) continue;
                int type=Scalar.Integer(l["bType"]),id=Scalar.Integer(l["bId"]);
                var rows=type==1?state["buildings"] as JArray:type==6?state["sites"] as JArray:null;
                if(rows==null || id<0 || id>=rows.Count || Scalar.Integer(rows[id]["state"])!=s) continue;
                int lender=Scalar.Integer(l["bank"]);
                double value=(Scalar.Real(l["principal"])+Scalar.Real(l["arrears"]))*Fx(n,lender);
                if(lender==n || lender==m)
                {
                    double delta=lender==n?-value:value;
                    w.Column<double>(banks["loans"])[lender]+=delta;w.Column<double>(banks["foreign"])[lender]-=delta;
                }
                double rate=Fx(n,m);
                l["principal"]=Scalar.Real(l["principal"])*rate;l["arrears"]=Scalar.Real(l["arrears"])*rate;
                if((Scalar.OptionalReal(l["weekly"])??0)!=0) l["weekly"]=Scalar.Real(l["weekly"])*rate;
                l["cur"]=m;l["foreign"]=lender!=m;
            }
            if(state["fiscal"]?["queue"] is JArray q)
                state["fiscal"]["queue"]=new JArray(q.Where(x=>Scalar.OptionalInteger(x["state"])!=s || Scalar.OptionalInteger(x["nation"])==m));
            foreach(string key in new[]{"mods","queue"}) if(politics?[key] is JArray list)
                politics[key]=new JArray(list.Where(x=>Scalar.OptionalInteger(x["state"])!=s || Scalar.OptionalInteger(x["nation"])!=n));
            Territory(m,"transfer",s,total,Factor("why",why),Factor("from",Id(n)),Factor("fx",k));
            return true;
        }
    }
}
