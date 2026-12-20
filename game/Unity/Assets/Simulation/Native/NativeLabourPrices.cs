using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        static double Scale(NativeWorld w,JObject b)
        {
            double levels=(double?)b["levels"]??0;
            string type=(string)b["type"];
            if(levels<=1 || type=="construction" || Flag(b["plot"])) return 1;
            var t=NativeData.Tables(w.Data);
            string group=(string)t.Find("buildings",type)?["group"]??"";
            if(type!="tenements" && type!="university" && type!="government_offices" &&
                !group.StartsWith("Mines",StringComparison.Ordinal) && !group.StartsWith("Land",StringComparison.Ordinal) &&
                !group.StartsWith("Works",StringComparison.Ordinal)) return 1;
            int n=Nation(w,(int)b["state"]),cap=20;
            if(n>=0)
            {
                bool Has(string tech)
                {
                    if(!t.Has("techs")) return false;
                    int k=t["techs"].IndexOf(tech);
                    return k>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+k)==1;
                }
                cap+=(Has("P-45")?10:0)+(Has("P-51")?20:0);
                var diplo=w.State["diplo"] as JObject;
                int leader=(int)At(w,diplo?["union"],n,-1);
                if(leader>=0)
                {
                    var bloc=diplo["blocs"].FirstOrDefault(x=>(int)x["leader"]==leader);
                    if((int?)(bloc?["principles"] as JObject)?["transport"]>=3) cap+=10;
                }
            }
            return 1+.01*(Math.Min(levels,cap)-1);
        }

        public static double SalesShare(NativeWorld w,JObject bd)
        {
            Price(w,bd,Staff(w,bd),(double?)bd["wage"]??0,false,true,out double sold);
            return sold;
        }

        public static JObject ExpectedWeek(NativeWorld w,JObject bd,double? wage=null)
        {
            var x=Price(w,bd,Staff(w,bd),wage??(double)bd["wage"],false,false,out _);

            return new JObject { ["rev"]=x.Revenue, ["cost"]=x.Cost };
        }

        static (double Revenue,double Cost) Price(NativeWorld w,JObject b,JobLine[] lines,double wage,bool shortage,bool sales,out double sold)
        {
            var r=Method(w,b);var state=w.State;int s=(int)b["state"];
            int ng=(int)state["dims"]["nGoods"];
            var services=state["services"] as JObject;
            int nk=services?["pe"] is JObject pe ? w.Column(pe).Length/(int)state["dims"]["nStates"] : 0;
            double cap=(double)b["capacity"],scale=Scale(w,b);
            var row=w.Data["states"]["rows"][s];
            double fertility=At(w,state["states"]["fertility"],s,(double?)row["farmYield"]??(double?)row["fertility"]??1);
            double rev=0,cost=0,low=1;
            int Index(Recipe.Flow f) => s*(f.IsService?nk:ng)+f.Index;
            double Pe(Recipe.Flow f) => At(w,f.IsService?services?["pe"]:state["markets"]["pe"],Index(f));
            sold=0;bool any=false;
            foreach(var f in r.Outputs)
            {
                double mult=f.IsService?1:At(w,state["mods"]["output"],Index(f));
                double qty=f.PerCapacity*mult;
                if(r.YieldApplies) qty*=fertility;
                rev+=qty*Pe(f);
                if(!sales || f.IsService) { sold=1;continue; }
                double full=f.PerCapacity*cap*scale*mult;
                if(r.YieldApplies) full*=fertility;
                if(!(full>0))continue;
                any=true;
                var g=w.Data["goods"]["rows"][f.Index];string id=(string)g["id"];
                if(!((b["soldAvg"] as JObject)?[id] is JValue sale) || sale.Type==JTokenType.Null) { sold=1;continue; }
                double cover=PriceCurve.ForGood(id,(string)g["spoil"],(double?)g["spoilWeek"]??0,(double?)g["cover"]??0).Cover;
                double held=(double?)(b["held"] as JObject)?[id]??0;
                double plan=Math.Max(0,Math.Min(full,(double)sale+(cover*(double)sale-held)/4));
                sold=Math.Max(sold,plan/full);
            }
            sold=any ? Math.Min(1,sold) : 1;
            foreach(var f in r.Inputs)
            {
                if(!shortage) {cost+=f.PerCapacity*Pe(f);continue;}
                if(f.PerCapacity<=0)continue;
                double fill=At(w,f.IsService?services?["fill"]:(state["invest"] as JObject)?["fillLast"],Index(f),1);
                fill=Math.Max(0,Math.Min(1,fill));low=Math.Min(low,fill);cost+=fill*f.PerCapacity*Pe(f);
            }
            if(shortage) rev*=.5+.5*low;
            foreach(var f in r.Running) cost+=f.PerCapacity*Pe(f);
            rev*=scale;cost*=scale;
            foreach(var x in lines) cost+=x.PerCap*wage*x.Ladder;
            return (rev*cap,cost*cap);
        }
    }
}
