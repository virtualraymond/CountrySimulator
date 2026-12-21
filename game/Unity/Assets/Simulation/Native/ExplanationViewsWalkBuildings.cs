#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        static string WalkPct(double x) => Math.Floor(100*x+.5).ToString(CultureInfo.InvariantCulture)+"%";
        static string WalkNumber(double x) => (Math.Floor(x*10+.5)/10).ToString(CultureInfo.InvariantCulture);
        static double WalkClamp(double x) => Math.Max(0,Math.Min(1,x));
        static double Throughput(JToken b) => WalkClamp((BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1));
        static bool WalkFlag(JToken x) => x!=null && x.Type!=JTokenType.Null &&
            (x.Type==JTokenType.String?!string.IsNullOrEmpty((string)x):(bool)x);
        static double WalkOpen(JToken b) => WalkFlag(b["mothballed"])?0:
            Math.Max(0,(double)b["capacity"]-Math.Max(0,(double?)b["moth"]??0));
        string WalkName(JToken b) => WhyName("buildings",(string)b["type"])+" in "+WhyState((int)b["state"]);
        string WalkGood(int g) => (string)Row("goods",g)["id"];
        string WalkState(int s) => (string)Row("states",s)?["id"];
        int WalkCell(int s,int g) => s*(int)w["dims"]["nGoods"]+g;
        double WalkBase(int s,int g) => Get(w["markets"],"base",WalkCell(s,g),(double?)Row("goods",g)["basePrice"]??1);
        int DearestStaple(int s)
        {
            int best=-1;
            double high=double.NegativeInfinity;
            for(int g=0;g<(int)w["dims"]["nGoods"];g++)
            {
                int i=WalkCell(s,g);
                if((string)Row("goods",g)["category"]!="staple" || Get(w["markets"],"demand",i,1)<=0) continue;
                double basis=WalkBase(s,g),price=Get(w["markets"],"price",i)/(basis>0?basis:1);
                if(price>high) { best=g;high=price; }
            }
            return best;
        }

        static bool WalkAdd(JObject trail,JObject link)
        {
            if(WhyLinks(trail).Count>=5) { trail["stop"]="depth";return false; }
            WhyLinks(trail).Add(link);
            return true;
        }

        bool StepLink(JObject trail,string icon,string label,JToken value,string unit,string reference) =>
            WalkAdd(trail,WhyLink(WhyWeek,icon,label,value,unit,reference));

        void WalkService(int s,string id,JObject trail,bool known=true)
        {
            string sid=WalkState(s);
            StepLink(trail,"coin",id+" price"+(sid!=null?" in "+sid:""),null,"word",
                sid!=null && known?$"explain:sprice:{sid}:{id}":null);
            trail["stop"]="start";
        }

        void CauseStep(JObject b,JObject trail)
        {
            var tables=NativeData.Tables(t);
            var recipe=Recipes.Shared(tables).ForBuilding(b);
            int s=(int)b["state"],low=-1;
            double fill=1,staff=WalkClamp(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1);
            for(int i=0;i<recipe.Inputs.Length;i++)
            {
                double x=Get(b,"inFill",i,1);
                if(recipe.Inputs[i].PerCapacity>0 && x<fill) { low=i;fill=x; }
            }
            if(low>=0 && fill<.95 && 1-(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1)>=1-staff)
            {
                var it=recipe.Inputs[low];
                var services=tables.Has("services")?tables.Rows("services"):tables.Rows("goods").Where((_,i)=>MarketOrder.ServiceSlot(tables,i));
                string id=it.IsService?(string)services.ElementAt(it.Index)["id"]:WalkGood(it.Index);
                if(!StepLink(trail,it.IsService?"crate":"g-"+id,$"{id} delivered: {WalkPct(fill)}",fill,"pct",
                    $"explain:{(it.IsService?"sprice":"price")}:{WalkState(s)}:{id}")) return;
                if(!it.IsService) { WalkPrice(s,it.Index,trail);return; }
            }
            else if(staff<.95) StepLink(trail,"worker","Staffed at "+WalkPct(staff),staff,"pct","explain:bstaff:"+b["id"]);
            trail["stop"]="start";
        }

        bool RunLink(JObject b,JObject trail,string label=null,bool cause=true)
        {
            double use=Throughput(b);
            if(!StepLink(trail,"b-"+b["type"],label??$"{WalkName(b)} runs at {WalkPct(use)} of capacity",
                use,"pct","explain:buse:"+b["id"])) return false;
            if(cause) CauseStep(b,trail);
            return true;
        }

        void WalkBuilding(JObject b,JObject trail)
        {
            var a=WeeklyAccount.View(b["acct"])??new JObject();
            if(!StepLink(trail,"b-"+b["type"],"Profit of "+WalkName(b),a["profit"]??0,"money","explain:bprofit:"+b["id"])) return;
            trail["acts"]=new JArray();
            if(WalkFlag(b["plot"])) { trail["stop"]="start";return; }
            var r=Recipes.Shared(NativeData.Tables(t)).ForBuilding(b);
            int s=(int)b["state"];
            double rev=(double?)a["revenue"]??0,inputs=(double?)a["inputs"]??0,wages=(double?)a["wages"]??0;
            var terms=new List<(string kind,int g,double v)>();
            double Price(int g) => Get(w["markets"],"price",WalkCell(s,g));
            void Weigh(Recipe.Flow[] rows,bool sell)
            {
                var flows=rows.Where(x=>!x.IsService && x.PerCapacity>0).ToList();
                double total=0;
                foreach(var x in flows) total+=x.PerCapacity*Price(x.Index);
                foreach(var x in flows)
                {
                    int g=x.Index;
                    double p=Price(g),basis=WalkBase(s,g);
                    if(!(p>0 && total>0)) continue;
                    if(sell && p<basis) terms.Add(("sell",g,rev*(x.PerCapacity*p/total)*(basis/p-1)));
                    if(!sell && p>basis) terms.Add(("input",g,inputs*(x.PerCapacity*p/total)*(1-basis/p)));
                }
            }
            Weigh(r.Outputs,true);
            Weigh(r.Inputs,false);
            double thr=Throughput(b),staff=WalkClamp(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1);
            if(thr>0 && thr<.95)
            {
                bool shortage=1-(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1)>=1-staff;
                terms.Add(("thr",-1,(shortage?rev-inputs:rev-inputs-wages)*(1-thr)/thr));
            }
            var pos=terms.Where(x=>x.v>0).OrderByDescending(x=>x.v).ToList();
            if(pos.Count==0)
            {
                bool pay=wages>=inputs;
                double cost=Math.Max(inputs,wages);
                if(rev>0 && cost>0) StepLink(trail,pay?"worker":"crate",(pay?"Wages":"Inputs")+" take "+WalkPct(cost/rev)+" of sales",
                    -cost,"money",(pay?"explain:bwage:":"explain:bprofit:")+b["id"]);
                else StepLink(trail,"gauge","It sold nothing this week",rev,"money","explain:buse:"+b["id"]);
                trail["stop"]="start";
                return;
            }
            double sum=0;
            foreach(var x in pos) sum+=x.v;
            foreach(var x in pos.Skip(1).Where(x=>x.v/sum>=.2))
            {
                bool use=x.kind=="thr";
                string word=use?$"Running at {WalkPct(thr)} of capacity":x.kind=="sell"?$"Selling {WalkGood(x.g)} below normal":"Dear input "+WalkGood(x.g);
                WhyAlso(trail).Add(WhyLink(WhyWeek,use?"gauge":"g-"+WalkGood(x.g),word,-x.v,"money",
                    use?"explain:buse:"+b["id"]:$"explain:price:{WalkState(s)}:{WalkGood(x.g)}"));
            }
            if(pos[0].kind=="thr") RunLink(b,trail);
            else WalkPrice(s,pos[0].g,trail);
        }
    }
}
#endif
