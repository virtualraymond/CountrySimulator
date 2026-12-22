using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BudgetViews
    {
        static string Percent(double v)=>Math.Floor(100*v+.5)+"%";
        static JObject Line(int i,double value)
        {
            string key=LineKeys[i],effect="",tone="neutral";
            bool under=value<1-1e-9;
            string Run(string name)=>name+(value<=0?" are shut: no money to run them":under?" run at "+Percent(value)+" at most":" run in full")
                +(value>1+1e-9?"; staff get a "+Percent(value-1)+" pay bonus":"");
            switch(key)
            {
                case "admin": case "education":
                    tone=under?(value>0?"warn":"neg"):"neutral";
                    effect=i==0?Run("Tax offices and ministries"):Run("Universities and trade schools")+"; research at "+Percent(.5+.5*Math.Min(1,value))+" speed";
                    break;
                case "infra":
                    string Loss(double d)=>Percent(1-Math.Pow(1-d*(1-value),12));
                    tone=under?"neg":"neutral";
                    effect=under?$"Unkept: telegraphs lose about {Loss(.004)} of capacity a year, railways and ports {Loss(.0025)}":"Railways, ports and telegraphs kept up in full";
                    break;
                case "relief":
                    tone=value<.5?"warn":"neutral";
                    effect=value>0?$"Pays {Percent(value)} of the welfare owed to the jobless and low paid":"No welfare paid to the jobless and low paid";
                    break;
                case "subsidies": effect="Pays the whole weekly loss of every building type you subsidise. The level does not change it: stop a subsidy in the breakdown below"; break;
            }
            return JObject.FromObject(new {key,label=LineLabels[i],effect,tone});
        }

        static string Note(double collect,double cap,double need)
        {
            string Fixed(double x)=>x.ToString("F1",CultureInfo.InvariantCulture);
            string P(double x)=>x*100<10 && x*100>=.05?Fixed(x*100)+"%":Percent(x);
            if(need<=0) return $"Collection {P(collect)}: no tax is on here that needs tax offices.";
            if(cap>=need-1e-9) return $"Collection {P(collect)}, the highest: tax offices give {Fixed(cap)} points, the taxes on need {Fixed(need)}.";
            return $"Collection {P(collect)} of 95% possible: tax offices give {Fixed(cap)} points of the {Fixed(need)} the taxes on need. Each point short costs {P(.35/need)} of every tax here.";
        }

        static readonly int[] TaxOfficeNeeds={1,2,0,3,5};
        static JObject StateBooks(NativeWorld w,int n,double taxTotal,double spendTotal,double[] duties)
        {
            var s=w.State; var f=s["fiscal"]; var flows=s["flows"];
            if(flows["taxState"]==null && flows["spendState"]==null && f["collect"]==null) return null;
            var rows=new JArray();
            double bookedTax=0,bookedSpend=0;
            double baseNeed=V(w,f["stamp"],2*n+1)>0?1:0;
            for(int k=0;k<5;k++)
                if(V(w,f["on"],5*n+k)!=0) baseNeed+=k==2?duties.Count(x=>x>0):TaxOfficeNeeds[k];
            var cc=(s["progress"] as JObject)?["svc"]?["collectCap"];
            var idx=(int?)w.Data["buildings"]?["index"]?["tax_offices"];
            int states=Count(w,"nStates");
            var owners=s["states"]["nation"] is JObject marker?w.Column(marker):null;
            bool Owned(int i)=>(owners==null?0:NativeWorld.NumberAt(owners,i))==n;
            double[] capacities=null;
            for(int i=0;i<states;i++)
            {
                if(!Owned(i)) continue;
                var state=w.Data["states"]["rows"][i];
                double need=baseNeed+(N(w,"tariffLevel",n)>0 && V(w,f["tariffState"],i)!=0?1:0);
                double cap=V(w,cc,i);
                if(cc==null && idx.HasValue)
                {
                    // Older saves lack collectCap. Sum each state's offices in save order.
                    if(capacities==null)
                    {
                        capacities=new double[states];
                        double jobs=(double?)w.Data["buildings"]["rows"][idx.Value]["jobsPerLevel"]??0;
                        double per=w.Data["methods"]!=null || jobs<=0?1:jobs;
                        foreach(var bd in s["buildings"])
                        {
                            int at=(int)bd["state"];
                            if((uint)at<(uint)states && Owned(at) && (string)bd["type"]=="tax_offices" &&
                                (bool?)bd["closed"]!=true && (bool?)bd["mothballed"]!=true)
                                capacities[at]+=(double)bd["capacity"]/per*(BuildingMetrics.Read(bd,BuildingMetrics.Field.Run)??0);
                        }
                    }
                    cap=capacities[i];
                }
                cap+=V(w,f["capBonus"],i);
                double collect=V(w,f["collect"],i), tax=V(w,flows["taxState"],i),spend=V(w,flows["spendState"],i);
                bookedTax+=tax; bookedSpend+=spend;
                rows.Add(new JObject {["s"]=i,["id"]=state["id"],["name"]=state["name"]??state["id"],["tax"]=tax,["spend"]=spend,
                    ["waste"]=V(w,flows["wasteState"],i),["owed"]=V(w,flows["owedState"],i),["collect"]=collect,
                    ["cap"]=cap,["need"]=need,["note"]=Note(collect,cap,need)});
            }
            return new JObject {["rows"]=rows,["rest"]=new JObject {
                ["tax"]=Math.Max(0,taxTotal-bookedTax),["spend"]=Math.Max(0,spendTotal-bookedSpend)}};
        }
        static JObject Levies(NativeWorld w,int n)
        {
            var s=w.State; var f=s["fiscal"];var date=Date(w); int quarter=4*date.Year+date.Month/3;
            var stamp=new JArray(); var nudges=new JArray(); var subsidised=new JArray();
            for(int i=0;i<2;i++)
            {
                string tech=i==0?"T-31":"T-36";
                stamp.Add(JObject.FromObject(new {kind=i==0?"shares":"building",rate=V(w,f["stamp"],2*n+i,i==0?.01:0),max=i==0?.05:.1,
                    open=w.Data["techs"]==null?i==1:Knows(w,n,tech),tech,quarter=V(w,f["stampQ"],2*n+i,-1)==quarter,collected=V(w,f["levyTotal"],3*n+i)}));
            }
            JToken Type(string type)=>(int?)w.Data["buildings"]["index"][type] is int index?w.Data["buildings"]["rows"][index]:null;
            foreach(var x in f["nudges"] as JArray??new JArray())
            {
                if((int)x["nation"]!=n) continue;
                var row=new JObject();
                foreach(string key in new[]{"id","kind","type","building","rate"}) if(x[key]!=null) row[key]=x[key];
                row["state"]=(int?)x["state"]>=0?w.Data["states"]["rows"][(int)x["state"]]["id"]:null;
                row["until"]=(double?)x["until"]>=1e8?null:x["until"];
                nudges.Add(row);
            }
            foreach(var bd in s["buildings"])
            {
                int state=(int)bd["state"];
                if((bool?)bd["subsidised"]!=true || V(w,s["states"]["nation"],state)!=n) continue;
                string type=(string)bd["type"]; var t=Type(type); var place=w.Data["states"]["rows"][state];
                double level=(double?)t?["levelSize"]??0;
                if(level<=0) level=t?["output"]?.Type==JTokenType.String?.1*Math.Max(0,(double?)bd["built"]??(double?)bd["capacity"]??0):1;
                subsidised.Add(JObject.FromObject(new {id=bd["id"],type,typeName=(string)t?["name"]??type,state=place["id"],
                    stateName=(string)place["name"]??"",level,paid=(double?)bd["subsidyWeek"]??0}));
            }
            var types=(f["fullSubsidy"] as JArray)?[n] as JArray??new JArray("wagonyard","railway","port");
            return JObject.FromObject(new {on=true,stamp,licenceTotal=V(w,f["levyTotal"],3*n+2),subsidyTotal=V(w,f["subsidyTotal"],n),
                subsidyTypes=types.Select(x=>new {type=x,typeName=Type((string)x)?["name"]??x}),subsidised,nudges,limits=new {rateMax=.1,licences=1}});
        }
        static JObject Outlook(NativeWorld w,int n,double spending)
        {
            double treasury=N(w,"treasury",n),bal=N(w,"revenueYear",n)/52-spending;
            if(bal<0 && treasury>0 && treasury/-bal<260)
            {
                int weeks=(int)Math.Floor(treasury/-bal),at=Week(w)+weeks;
                string month=CultureInfo.InvariantCulture.DateTimeFormat.AbbreviatedMonthNames[at%52*12/52];
                return JObject.FromObject(new {kind="runs-out",weeks,when=month+" "+(Date(w).Year-Week(w)/52+at/52)});
            }
            return JObject.FromObject(new {kind="cash",in5=treasury+260*bal});
        }
        void Budget(NativeWorld w,int n,JObject view,bool omitReturns=false)
        {
            var s=w.State; var f=s["fiscal"]; var flows=s["flows"];
            var taxWeek=Slice(w,flows["taxWeek"],n,6); var spendWeek=Slice(w,flows["spendWeek"],n,18);
            var duty=Slice(w,f["duty"],n,Count(w,"nGoods")); var level=Slice(w,f["level"],n,18);
            var fiscal=JObject.FromObject(new {cap=1+.25*N(w,"publicSpending",n),open=Enumerable.Range(0,5).Select(i=>TaxOpen(w,n,i)),
                autoBudget=V(w,(s["ai"] as JObject)?["autoBudget"],n),taxWeek,spendWeek,roadTolls=flows["roadTolls"] is JObject ? V(w,flows["roadTolls"],n) : 0,on=Slice(w,f["on"],n,5),
                rate=Slice(w,f["rate"],n,5),band=Slice(w,f["band"],n,3),duty,level});
            foreach(string k in new[]{"works","worksPaused","worksAutoPause","forced","pace"}) fiscal[k]=V(w,f[k],n);
            view["fiscal"]=fiscal;
            var held=((s["invest"] as JObject)?["held"] as JArray)?[n] as JObject;
            if(held!=null) { held=(JObject)held.DeepClone(); held["why"]??=JValue.CreateNull(); }
            double spendTotal=spendWeek.Sum();
            var books=JObject.FromObject(new {assetRate=NativeFinance.BankRateOf(w,n)+N(w,"premium",n),funding=BuildingViews.Plan(w,n,null),
                week=Week(w),growth=.03,hot=B(w,"phase",n)==2,returnsKnown=!omitReturns,history=History(w,n,taxWeek,spendWeek),
                states=StateBooks(w,n,taxWeek.Sum(),spendTotal,duty),forecast=Outlook(w,n,spendTotal),coming=omitReturns?null:Coming(w,n),
                mint=V(w,flows["mintWeek"],n),levy=V(w,flows["levyWeek"],n),levies=Levies(w,n),
                lines=Enumerable.Range(0,18).Select(i=>Line(i,level[i])),
                bands=new[]{"lower","middle","upper"}.Select((band,i)=>new {band,min=new[]{0,.03,.05}[i],max=new[]{.05,.1,.2}[i]}),
                duties=new[]{"sugar","tea","coffee","tobacco","liquor","wine"}.Select(good=>new {good,min=0,max=.5}),
                finance=Debt(w,n,omitCapital:omitReturns),pool=N(w,"ownersCash",n),held,types=omitReturns?null:Returns(w,n),sites=omitReturns?null:Sites(w,n)});
            if(s["politics"] is JObject p && p["taxPressure"]!=null)
            {
                int tier=(int)V(w,p["taxPressure"],n);
                books["pressure"]=new[]{"Very low","Low","Medium","High","Very high"}[tier];
                books["effect"]=new[]{10,5,0,-10,-20}[tier];
                books["legitimacy"]=V(w,p["legitimacy"],n);
            }
            if(omitReturns)
            {
                books.Remove("coming");
                books.Remove("sites");
            }
            view["books"]=books;
        }
    }
}
