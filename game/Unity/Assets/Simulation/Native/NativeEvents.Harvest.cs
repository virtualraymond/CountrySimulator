using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static double HarvestIncome(NativeWorld w,int state,string profession,int weeks)
        {
            var h=w.State["households"];
            int count=w.Column(h["cash"]).Length/Scalar.Integer(w.State["dims"]["nStates"]);
            if(!(w.Data["professions"]?["index"]?[profession] is JToken p)) return 0;
            int i=state*count+Scalar.Integer(p);
            double heads=Value(w,h,"heads",i);
            return heads>0?weeks*heads*(Value(w,h,"incomeLast",i)/heads):0;
        }

        // Treasury transfers use household group order, including the fallback
        // to the first group if a state has no positive population.
        static void PayHouseholds(NativeWorld w,int n,int state,double amount,bool cottagers)
        {
            var s=w.State; var h=s["households"];
            var cash=w.Column<double>(h["cash"]);
            int count=cash.Length/Scalar.Integer(s["dims"]["nStates"]),offset=state*count;
            var income=w.Column<double>(h["incomeAcc"]);
            var treasury=w.Column<double>(s["nations"]["treasury"]);
            var flow=s["flows"]?["treasuryOut"] is JObject marker?w.Column<double>(marker):null;
            int target=cottagers?((JArray)s["labour"]["profIds"]).Values<string>().ToList().IndexOf("cottagers"):-1;
            double[] weights=new double[count];
            double total=0;
            for(int p=0;p<count;p++)
            {
                weights[p]=target>=0 && target<count?(p==target?1:0):Math.Max(0,Value(w,h,"heads",offset+p));
                total+=weights[p];
            }
            if(total<=0) { weights[0]=1; total=1; }
            for(int p=0;p<count;p++)
            {
                double part=amount*(weights[p]/total);
                if(!(part>0)) continue;
                treasury[n]-=part;
                cash[offset+p]+=part;
                if(flow!=null) flow[n]+=part;
                income[offset+p]+=part;
            }
        }

        public static double SeedLoans(NativeWorld w,int n,IEnumerable<int> states,int modState,string code)
        {
            if(!(w.State["politics"] is JObject p)) return 0;
            double lent=0;
            foreach(int state in states)
            {
                double amount=HarvestIncome(w,state,"cottagers",2);
                if(!(amount>0)) continue;
                PayHouseholds(w,n,state,amount,true);
                lent+=amount;
                ((JArray)p["queue"]).Add(new JObject { ["kind"]="seedRepay",["nation"]=n,["state"]=state,
                    ["perWeek"]=amount/156,["weeks"]=156 });
            }
            ((JArray)p["mods"]).Add(new JObject { ["nation"]=n,["state"]=modState,["field"]="outMult",
                ["cls"]=0,["mult"]=1.05,["until"]=Scalar.Integer(w.State["week"])+52,["code"]=code });
            return lent;
        }

        static partial void HarvestChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied)
        {
            int state=Scalar.Integer(card["unit"]),n=Scalar.Integer(card["nation"]);
            string id=Scalar.Text(card["event"]);
            applied=true;
            if(id=="H02") { SeedLoans(w,n,new[]{state},state,id); return; }
            var s=w.State; var f=s["fiscal"];
            int nations=Scalar.Integer(s["dims"]["nNations"]),states=Scalar.Integer(s["dims"]["nStates"]);
            bool Missing(JToken root,string key,int count) => !(root[key] is JObject marker)||w.Column(marker).Length!=count;
            void Budget(string act,double amount,params JObject[] factors) => reasons.Add(new JObject {
                ["week"]=s["week"],["kind"]="budget",["actor"]=new JObject { ["type"]="nation",["id"]=NationId(w,n) },
                ["act"]=act,["where"]=new JObject { ["state"]=state },["amount"]=amount,["because"]=new JArray(factors) });
            if(choice=="C")
            {
                if(!(f["queue"] is JArray)) f["queue"]=new JArray();
                if(!(f["projects"] is JArray)) f["projects"]=new JArray();
                if(Missing(f,"statePaid",nations)) f["statePaid"]=w.AddColumn(new double[nations]);
                if(Missing(f,"stateStarted",nations)) f["stateStarted"]=w.AddColumn(new int[nations]);
                foreach(string key in new[]{"levee","irrigation"})
                    if(Missing(f,key,states)) f[key]=w.AddColumn(new byte[states]);
                foreach(string key in new[]{"worksPaused","worksAutoPause"})
                    if(Missing(f,key,nations)) f[key]=w.AddColumn(new byte[nations]);
                string kind=id=="H09"?"irrigation":"levee";
                int weeks=id=="H09"?52:26;
                const double full=28.8/52;
                double wage=Value(w,f,"wf",state);
                double cost=(id=="H09"?300000:100000)*(wage>0?wage:full)/full;
                ((JArray)f["projects"]).Add(new JObject { ["nation"]=n,["state"]=state,["kind"]=kind,
                    ["weeks"]=weeks,["perWeek"]=cost/weeks,["cost"]=cost });
                Budget(kind,cost,Factor("weeks",weeks),Factor("wage_farmhand",wage));
                return;
            }
            double loss=1-Value(w,s["harvest"],"dMult",state,1);
            double farm=HarvestIncome(w,state,"cottagers",1)+HarvestIncome(w,state,"hands",1)+HarvestIncome(w,state,"farmers",1);
            double amount=.5*loss*13*farm;
            if(!(amount>0)) return;
            PayHouseholds(w,n,state,amount,false);
            var flows=s["flows"];
            if(Missing(flows,"spendState",states)) flows["spendState"]=w.AddColumn(new double[states]);
            if(Missing(f,"lineMonth",nations))
            {
                f["lineMonth"]=w.AddColumn(new double[nations]);
                f["siteMonth"]=w.AddColumn(new double[nations]);
            }
            w.Column<double>(flows["spendWeek"])[18*n+7]+=amount;
            w.Column<double>(flows["spendState"])[state]+=amount;
            w.Column<double>(f["spendTotal"])[18*n+7]+=amount;
            w.Column<double>(f["spendMonth"])[n]+=amount;
            w.Column<double>(f["lineMonth"])[n]+=amount;
            Budget("flood_relief",amount,Factor("loss",loss),Factor("farm_income_week",amount/Math.Max(1e-12,.5*loss*13)));
        }
    }
}
