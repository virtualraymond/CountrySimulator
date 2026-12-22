using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static void Offers(NativeWorld w,int n,JObject b,JObject copy,bool saleOnly=false)
        {
            var x=w.State;
            var shares=b["shares"] as JArray;
            if(shares==null || shares.Count<2)
            {
                double levels=(double?)b["levels"]??0;
                if(levels<=0) levels=Math.Max(1,Math.Ceiling(Math.Max((double?)b["built"]??0,(double?)b["capacity"]??0)-1e-6));
                shares=new JArray(new JObject { ["type"]=(int?)b["ownerType"]??3,["id"]=(int?)b["ownerNation"]??n,
                    ["lv"]=levels,["loanIds"]=b["loanIds"]??new JArray(),["heldBy"]=Flag(b,"bankHeld")?b["heldBy"]:null });
            }
            string type=(string)b["type"];
            if((double?)b["capacity"]>0 && !(type is "construction" or "railway" or "port" or "wagons" or "wagonyard" or
                "canal" or "levee" or "harbour"))
            {
                var share=shares.FirstOrDefault(sh=>(int)sh["type"]==4 && (int)sh["id"]==n && !Has(sh["heldBy"]));
                double levels=(double?)share?["lv"]??0;
                bool forced=At(w,x["lawFx"]?["privatize"],n)>0;
                bool blocked=!(x["politics"] is JObject) || At(w,x["lawFx"]?["privateInvest"],n,1)==0;
                double price=levels>0?NativeFirms.PrivatizationPrice(w,b):0;
                string wait=levels<=0?"":share["loanIds"]?.HasValues==true && levels==1?"The last level secures a loan.":
                    !(BuildingMetrics.Read(b,BuildingMetrics.Field.Revenue)>BuildingMetrics.Read(b,BuildingMetrics.Field.Cost))?"Waiting for a profit.":
                    price<=0 || At(w,x["nations"]["ownersCash"],n)<price?"Waiting for investment funds.":"";
                copy["sale"]=new JObject { ["levels"]=levels,["price"]=price,["wait"]=wait,["forced"]=forced,
                    ["blocked"]=blocked,["on"]=!blocked && (forced || (int?)b["saleNation"]==n) };
            }
            if(saleOnly || !(x["politics"] is JObject)) return;
            var owners=shares.Where(sh=>(int)sh["type"]==3 && !Has(sh["heldBy"]) && (double)sh["lv"]>0)
                .OrderBy(sh=>sh["loanIds"]?.HasValues==true).ThenByDescending(sh=>(double)sh["lv"]).ThenBy(sh=>(int)sh["id"]).ToList();
            if(owners.Count==0) return;
            int econ=(int)At(w,x["nations"]["econ"],n,1);
            var lines=new JArray();
            double count=owners.Sum(sh=>(double)sh["lv"]);
            var offer=new JObject { ["levels"]=count,["code"]=econ==1?"law":null,["perLevel"]=0,["total"]=0,
                ["unpaid"]=econ==3,["lines"]=lines };
            copy["nat"]=offer;
            if(econ==1) return;
            string name=new[]{"Traditional Order","Market Economy","Mixed Economy","Command Economy"}[econ];
            double cost=new[]{1d,0,0,-.5}[econ], pool=new[]{.1,0,.5,0}[econ], basis=NativeFirms.BasePrice(w,b);
            var effects=Effects(w,n,"natNonMember").ToList();
            var members=Bloc(w,n)?["members"]?.Values<int>().ToList()??new List<int>();
            var order=new List<int>();
            var byOwner=new Dictionary<int,(double levels,double pay)>();
            bool reduced=false;
            double debt=0,one=0,left=1;
            foreach(var sh in owners)
            {
                int m=(int)sh["id"];
                if(!byOwner.ContainsKey(m)) { order.Add(m); byOwner[m]=(0,0); }
                double lv=(double)sh["lv"];
                double cut=m!=n && !members.Contains(m)?effects.Sum(e=>e.amount):0;
                reduced|=cut!=0;
                double price=basis*((1+cost)*(1+cut)),loans=0;
                foreach(var id in sh["loanIds"] as JArray ?? new JArray())
                {
                    var loan=NativeFirms.LoanById(w,id);
                    loans+=((double?)loan?["principal"]??0)+((double?)loan?["arrears"]??0);
                }
                debt+=loans;
                double k=Math.Min(lv,left);
                one+=Math.Max(0,k*price-(k==lv?loans:0));
                left-=k;
                var prior=byOwner[m];
                byOwner[m]=(prior.levels+lv,prior.pay+Math.Max(0,lv*price-loans));
            }
            double total=0;
            foreach(int m in order) total+=byOwner[m].pay;
            offer["perLevel"]=one;
            offer["total"]=total;
            void Line(string label,double value,string fmt="money",int? nation=null)
            {
                var line=new JObject { ["label"]=label,["value"]=value,["fmt"]=fmt };
                if(nation!=null) line["nation"]=nation;
                lines.Add(line);
            }
            Line("Price per level: half its build cost (500 a construction point)",basis);
            if(cost!=0) Line("Economic System: "+name,cost,"pct");
            if(reduced) foreach(var effect in effects) Line(effect.text+" (levels owned outside the bloc)",effect.amount,"pct");
            if(debt>0) Line("Bank loans the state takes over (cut from the compensation)",-debt);
            Line($"Total for {count} level"+(count==1?"":"s"),total);
            if(total>0 && pool!=0) Line($"Returned to the owners' investment pool ({name})",pool,"pct");
            foreach(int m in order)
            {
                double lv=byOwner[m].levels;
                Line("Owners"+(m!=n?" abroad":"")+" turned radical",.01*Math.Min(lv,20)*(econ==3?.25:1),"pct",m);
                if(m!=n) Line("Relations with the owners' nation",-lv,"add",m);
            }
        }
    }
}
