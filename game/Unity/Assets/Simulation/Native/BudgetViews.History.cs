using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static readonly string[] TaxKeys={"head","land","duty","profit","income","tariffs"};
        static readonly string[] TaxLabels={"Head tax","Land tax","Duties","Profit tax","Income tax","Tariffs and road tolls"};
        static readonly string[] LineKeys={"admin","education","health","police","subsidies","infra","state_works","relief","works",
            "interest","repay","food_guarantee","export_subsidy","politics","buyout","bank_rescue","licences","embassies"};
        static readonly string[] LineLabels={"Administration","Universities and trade schools","Health","Police","Subsidies",
            "Infrastructure","Government Construction","Relief payments","Works programme","Interest on bonds","Debt repayment",
            "Food guarantees","Subventions","Politics: campaigns, patronage, press, settlements",
            "Nationalisation: compensation to private owners","Bank rescues","Past patent payments","Embassies"};
        static double[] Slice(NativeWorld w,JToken field,int n,int width)=>Enumerable.Range(0,width).Select(i=>V(w,field,n*width+i)).ToArray();
        static bool TaxOpen(NativeWorld w,int n,int i)=>w.Data["techs"]!=null?
            Knows(w,n,new[]{"S-AD1","S-AD1","T-28","T-36","T-42"}[i]):
            V(w,w.State["fiscal"]["testTech"],5*n+i,i<3?1:0)==1;
        sealed class Sample
        {
            public readonly int week;
            public readonly double? ratio;
            public readonly double treasury,pool;
            public readonly double[] tax,spend;
            public Sample(NativeWorld w,int n)
            {
                double output=N(w,"outputYear",n);
                ratio=output>0?(float)(N(w,"debt",n)/output):(double?)null;
                week=Week(w); treasury=(float)N(w,"treasury",n); pool=(float)N(w,"ownersCash",n);
                double[] Read(string key,int count)=>Slice(w,w.State["flows"][key],n,count).Select(x=>(double)(float)x).ToArray();
                tax=Read("taxWeek",6); spend=Read("spendWeek",18);
            }
        }
        static double Unit(NativeWorld w,int n,int t)
        {
            if(t!=0 && t!=1) return 0;
            var s=w.State; var f=s["fiscal"]; var h=s["households"]; var l=s["labour"]; var p=s["politics"] as JObject;
            int np=w.Column(l["wp"]).Length;
            int Prof(string id)=>(int?)w.Data["professions"]?["index"]?[id]??-1;
            int co=Prof("cottagers"),fm=Prof("farmers"),hands=Math.Max(0,Prof("hands"));
            double since=V(w,f["onWeek"],5*n+t);
            double ramp=since<0?1:Math.Min(1,.6+.4*(Week(w)-since)/52);
            double total=0;
            for(int i=0;i<Count(w,"nStates");i++)
            {
                if(V(w,s["states"]["nation"],i)!=n) continue;
                double e=Math.Min(V(w,f["collect"],i)*V(w,p?["stateTaxMult"],i,1),ramp);
                if(t==1) e*=V(w,p?["farmTaxMult"],n,1);
                e*=1-V(w,(s["bureau"] as JObject)?["d"],n);
                double unit=V(w,l["wage"],i*np+hands)/28.8;
                if(w.Data["methods"]==null)
                {
                    if(t==0) total+=e*(unit*V(w,h["adults"],i,V(w,h["pop"],i)));
                    continue;
                }
                if(t==1)
                {
                    if(co>=0) total+=e*(Math.Max(0,NativeLabour.Workers(w,i,co)-V(w,l["coOwnS"],i)-V(w,l["crewPeas"],i))/52);
                    if(fm>=0) total+=e*(V(w,h["employed"],i*np+fm)/52);
                    continue;
                }
                var pop=s["pop"] as JObject;
                for(int j=0;j<np;j++)
                {
                    if(j==co || j==fm) continue;
                    int g=i*np+j;
                    double adults=(bool?)pop?["on"]==true?V(w,pop["n"],g*3+1)+V(w,pop["n"],g*3+2):V(w,h["heads"],g);
                    if(adults>0) total+=e*(unit*adults);
                }
            }
            return total;
        }
        JObject History(NativeWorld w,int n,double[] tax,double[] spend)
        {
            var f=w.State["fiscal"]; var flows=w.State["flows"];
            var previous=samples.Count>=2?samples[samples.Count-2]:null;
            var recent=samples.Skip(Math.Max(0,samples.Count-9)).ToArray();
            double Balance(double t,double s)=>t+V(w,flows["levyWeek"],n)+V(w,flows["mintWeek"],n)-s;
            double? Mean(bool income)
            {
                if(recent.Length<4 || recent[recent.Length-4].week!=Week(w)-3) return null;
                double sum=(income?tax:spend).Sum();
                for(int i=recent.Length-4;i<recent.Length-1;i++) foreach(double value in income?recent[i].tax:recent[i].spend) sum+=value;
                return sum/4;
            }
            double? t4=Mean(true),s4=Mean(false);
            double cost=spend.Sum(),bal=Balance(tax.Sum(),cost),cash=N(w,"treasury",n);
            string arch=(string)w.Data["nations"]["rows"][n]["archetype"];
            double factor=(double?)w.Data["archetypes"]?["rows"]?.FirstOrDefault(x=>(string)x["id"]==arch)?["cashBand"]??1;
            double lo=13*factor,hi=26*factor;
            var result=JObject.FromObject(new {lo,hi,weeks=cost>0?cash/cost:(double?)null,lowCash=lo*(s4??cost),highCash=hi*(s4??cost),
                mean4=t4.HasValue && s4.HasValue?Balance(t4.Value,s4.Value):(double?)null,
                loss=V(w,flows["treasuryDepositLoss"],n),balance=bal,treasury=samples.Select(x=>x.treasury),
                cashChange=cash-previous?.treasury,poolChange=N(w,"ownersCash",n)-previous?.pool});
            if(bal>=0) return result;
            var off=new JArray(); var atMax=new JArray(); bool raisable=false;
            JObject suggestion=null;
            foreach(int i in new[]{0,1,3})
            {
                string label=TaxLabels[i]; int index=n*5+i;
                if(V(w,f["on"],index)==0) { if(TaxOpen(w,n,i)) off.Add(label); continue; }
                double rate=V(w,f["rate"],index), max=i==0?1.5:i==1?1:.2;
                if(rate>=max-1e-9) { atMax.Add(label); continue; }
                raisable=true;
                double unit=Unit(w,n,i),step=i==3?.005:.05;
                if(unit<=0) continue;
                double to=Math.Floor(Math.Min(max,Math.Ceiling((rate-bal/unit)/step-1e-9)*step)*1e4+.5)/1e4;
                double gain=(to-rate)*unit;
                if(to>rate+1e-9 && (suggestion==null || gain>(double)suggestion["gain"]))
                    suggestion=JObject.FromObject(new {key=TaxKeys[i],label,to,gain,covers=gain>=-bal-.005});
            }
            var changes=new List<JObject>();
            if(recent.Length>0) foreach(bool income in new[]{true,false})
            {
                var first=income?recent[0].tax:recent[0].spend;
                var last=income?recent.Last().tax:recent.Last().spend;
                for(int i=0;i<first.Length;i++)
                {
                    double d=last[i]-first[i];
                    if(Math.Abs(d)>1e-6) changes.Add(JObject.FromObject(new {label=(income?TaxLabels:LineLabels)[i],
                        side=income?"tax":"spend",first=first[i],last=last[i],d}));
                }
            }
            result["advice"]=JObject.FromObject(new {
                changes=changes.OrderByDescending(x=>Math.Abs((double)x["d"])).Take(4),
                costs=Enumerable.Range(0,18).Where(i=>spend[i]>0).OrderByDescending(i=>spend[i]).Take(2)
                    .Select(i=>new {label=LineLabels[i],share=spend[i]/cost}),
                elapsed=Math.Max(0,recent.Length-1),off,atMax,raisable,cuttable=spend.Take(8).Any(x=>x>0),suggestion
            });
            return result;
        }
    }
}
