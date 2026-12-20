using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Ownership(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables) =>
            NativeFirms.Ownership(w,cmd,reasons,scratch,tables);
    }

    public static partial class NativeFirms
    {
        static readonly JObject Rules=JObject.Parse(@"{
            'ALLOWED':[1,0,1,1],'UNPAID':[0,0,0,1],'COST_MULT':[1,0,0,-0.5],'RETURN':[0.1,0,0.5,0],
            'RAD_MULT':[0,0,0,-0.75],'RAD_PER_LEVEL':0.01,'RAD_MAX_LEVELS':20,'UNPAID_MULT':3,'REL_PER_LEVEL':-1}");
        public static void Ownership(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables)
        {
            var args=cmd["args"] as JObject??new JObject();
            int n=tables["nations"].IndexOf((string)cmd["nation"]??"");
            bool fiscal=Has(w.State["fiscal"]),buy=(string)cmd["kind"]=="buy_held";
            var buildings=(JArray)w.State["buildings"];
            int b=-1;
            if (fiscal && n>=0)
                for (int i=0;i<buildings.Count;i++)
                    if (JToken.DeepEquals(buildings[i]["id"],args["building"])) { b=i; break; }
            var p=new JObject {["kind"]=cmd["kind"],["nation"]=cmd["nation"],["fiscal"]=fiscal,["found"]=b>=0,
                ["rules"]=Rules,["paid"]=args["paid"]?.Type!=JTokenType.Boolean || (bool)args["paid"],["owner"]=args["owner"]};
            var bd=b>=0?Building(w,b):null;
            string type=(string)bd?["type"];
            if (bd!=null)
            {
                p["type"]=type; p["state"]=bd["state"]; p["host"]=Host(w,bd); p["plot"]=Flag(bd,"plot");
                p["closed"]=Flag(bd,"closed"); p["merged"]=Has(bd["into"]); p["fixed"]=type=="trade_centre" || type=="school";
                p["econ"]=Col(w,w.State["nations"]["econ"],n,1);
                p["treasury"]=Col(w,w.State["nations"]["treasury"],n);
            }
            bool Rejected(JObject result)
            {
                if (!(result["alert"] is JObject alert)) return false;
                alert.AddFirst(new JProperty("week",Week(w)));
                ((JArray)w.State["alerts"]).Add(alert);
                return true;
            }
            if (Rejected(OwnershipOrders.Run(p,tables))) return;
            var shares=NormShares(w,bd);
            int count=(int)w.State["dims"]["nNations"];
            var rel=Has(w.State["diplo"]?["rel"])?w.Column<double>(w.State["diplo"]["rel"]):null;
            if (buy)
            {
                bool held=Flag(bd,"bankHeld") || shares.Any(s=>Has(s["heldBy"]));
                p["held"]=held;
                if (held && !Flag(bd,"closed"))
                {
                    p["open"]=NativeConstruction.BuildingOpen(w,n,type);
                    p["allowed"]=true;
                    if ((bool)p["open"]) p["price"]=HeldPrice(w,b);
                }
            }
            else
            {
                if (Has(args["levels"]))
                {
                    if (!double.TryParse((string)args["levels"],System.Globalization.NumberStyles.Float,
                        System.Globalization.CultureInfo.InvariantCulture,out var levels) || double.IsNaN(levels) || double.IsNegativeInfinity(levels)) levels=0;
                    if (!double.IsPositiveInfinity(levels)) p["levels"]=levels;
                }
                p["founding"]=D(bd,"foundingLevels"); p["base"]=BasePrice(w,bd);
                var rows=new JArray();
                foreach (var sh in shares)
                {
                    int m=(int)sh["id"]; var loans=new JArray();
                    foreach (var id in Loans(sh))
                    {
                        var l=LoanById(w,id);
                        loans.Add(new JArray(D(l,"principal"),D(l,"arrears")));
                    }
                    var row=new JObject {["lv"]=sh["lv"],["cash"]=sh["cash"],["book"]=sh["book"],["id"]=m,
                        ["private"]=(int)sh["type"]==3,["treasury"]=(int)sh["type"]==4,["held"]=Has(sh["heldBy"]),
                        ["loans"]=loans,["cut"]=m!=n && !NativeBlocs.SameBloc(w,n,m)?NativeBlocs.Fx(w,n,"natNonMember"):0};
                    if (rel!=null) row["relation"]=rel[n*count+m];
                    rows.Add(row);
                }
                p["shares"]=rows;
            }
            var r=OwnershipOrders.Run(p,tables);
            if (Rejected(r)) return;
            if (buy)
            {
                double price=(double)r["price"];
                SellHeldTo(w,reasons,scratch,b,4,n,price);
                int line=NativePublicFinance.LineOf(w,bd);
                if (line>=0) NativePublicFinance.BookSpend(w,n,line,price,(int)bd["state"]);
                return;
            }
            var purchase=bd;
            if (D(r,"bought")!=0)
            {
                purchase=(JObject)bd.DeepClone(); purchase["shares"]=new JArray(); purchase["levels"]=r["domestic"];
                purchase["foundingLevels"]=r["bought"]; bd["foundingLevels"]=D(bd,"foundingLevels")-D(r,"bought");
            }
            int index=(int)r["target"];
            var target=index<0?NewShare(4,n,0):(JObject)shares[index];
            if (index<0) shares.Add(target);
            var original=shares.OfType<JObject>().ToArray();
            foreach (var edit in r["edits"])
            {
                var sh=original[(int)edit["index"]];
                sh.Merge(edit["balance"]);
                if (!(bool)edit["remove"]) continue;
                foreach (var id in Loans(sh)) Loans(target).Add(id);
                sh.Remove();
            }
            target.Merge(r["balance"]);
            SyncOwner(bd,Week(w));
            foreach (var owner in r["owners"])
            {
                int m=(int)owner["m"]; double amount=D(owner,"pay");
                if (amount>0)
                {
                    PayOwners(w,reasons,scratch,n,m,purchase,amount,D(owner,"pool"));
                    NativePublicFinance.BookSpend(w,n,14,amount,(int)bd["state"]);
                }
                PushRadicals(w,m,purchase,D(owner,"rad"));
                if (Has(owner["relation"])) rel[n*count+m]=rel[m*count+n]=(double)owner["relation"];
                var reason=(JObject)owner["reason"];
                reason.AddFirst(new JProperty("week",Week(w))); reasons.Add(reason);
            }
        }
        static void PayOwners(NativeWorld w,JArray reasons,JObject scratch,int n,int m,JObject bd,double amount,double pool)
        {
            int from=4,id=n;
            if (m!=n)
            {
                double paid=NativeTrade.PayAcross(w,reasons,scratch,4,n,3,m,amount);
                pool=paid*pool/amount; amount=paid; from=3; id=m;
            }
            int np=w.Column(w.State["households"]["cash"]).Length/(int)w.State["dims"]["nStates"];
            var parts=(JArray)NativeDividends.Split(w,(string)bd["type"],(int)bd["state"],m,bd)["parts"];
            double weight=parts.Sum(pair=>(double)pair[1]),paidOut=0;
            if (weight>0) foreach (var pair in parts)
            {
                int g=(int)pair[0]; double x=(amount-pool)*(double)pair[1]/weight;
                if (x<=0) continue;
                NativeMoney.PayToGroup(w,from,id,g/np,g%np,x); paidOut+=x;
            }
            if (amount>paidOut && from==4) NativeMoney.Pay(w,4,n,3,m,amount-paidOut);
        }
        static void PushRadicals(NativeWorld w,int m,JObject bd,double frac)
        {
            if (!Has(w.State["politics"]?["unrest"]) || frac<=0) return;
            var own=NativeDividends.Ownership(w,bd,m,(string)bd["type"],(int)Col(w,w.State["nations"]["econ"],m,1));
            var fr=new double[Professions(w)];
            if ((int?)w.Data["professions"]?["index"]?["proprietors"] is int pr) fr[pr]=D(own,"capital");
            if ((int?)w.Data["professions"]?["index"]?["gentry"] is int ge) fr[ge]=D(own,"land");
            double amount=100*Math.Min(1,frac);
            for (int s=0;s<(int)w.State["dims"]["nStates"];s++)
                if (Col(w,w.State["states"]["nation"],s)==m) NativeMovements.AddUnrest(w,s,amount,fr);
            if (own["workers"] is JArray workers && workers.Count>0)
            {
                Array.Clear(fr,0,fr.Length);
                foreach (var pair in workers) fr[(int)pair[0]]=(double)pair[1];
                NativeMovements.AddUnrest(w,(int)bd["state"],amount,fr);
            }
        }
    }
}
