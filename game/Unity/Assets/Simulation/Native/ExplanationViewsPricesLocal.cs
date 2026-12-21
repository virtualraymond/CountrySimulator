#if !UNITY_5_3_OR_NEWER
using System;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        JObject PriceLocal(string[] args,string id)
        {
            int s=Idx("states",args[0]),g=Idx("goods",args[1]),i=s*PriceWidth+g;
            var good=Row("goods",g);
            string gid=(string)good["id"],sid=EndName(s);
            var m=w["markets"];
            double price=Get(m,"price",i),band=Get(m,"band",i),basis=Get(m,"base",i,(double?)good["basePrice"]??1);
            var e=PriceModel(id,$"{PriceLabel(good)} in {EndLabel(s)}","g-"+gid,"money",price,true,new JArray());
            e["spark"]=new JObject { ["field"]="price",["axis"]="C",["index"]=i };
            e["bandBar"]=new JObject { ["lo"]=.25*basis,["hi"]=1.75*basis,["at"]=price,["base"]=basis };
            var links=(JArray)e["links"];
            var incoming=LiveRoute(g,r=>(int)r["dst"]==s);
            var outgoing=LiveRoute(g,r=>(int)r["src"]==s);
            string ration=$"ration:{sid}:{gid}",glut=$"glut:{sid}:{gid}";
            JArray lines;
            string Money(double x)=>"£"+Fixed(x,x>=10?1:2).Replace(",","");
            string Share(double x)=>JsRound(x/price*100)+"%";
            if(incoming!=null || outgoing!=null)
            {
                bool import=incoming!=null && (outgoing==null || (double)incoming["flow"]>=(double)outgoing["flow"]);
                var r=import?incoming:outgoing;
                e["form"]=import?"importing":"exporting";
                e["route"]=r["key"];
                double freight=(double?)r["freightUnit"]??0;
                if(import)
                {
                    lines=Ledger(price,ImportParts(r,s),PriceResidual("above_landed","Above landed cost","Below landed cost"));
                    double tariff=(double?)lines.FirstOrDefault(x=>(string)x["key"]=="tariff")?["value"]??0;
                    if(price>0) e["hint"]=tariff>freight && tariff>.05*price
                        ? $"Your tariff adds {Money(tariff)} a unit ({Share(tariff)} of the price): a tariff exception on this good would take it off."
                        : freight>.1*price ? $"Freight is {Money(freight)} a unit ({Share(freight)} of the price): a railway or a better road on this route would cut it."
                        : "Most of the price is the source price: cheaper makers at the source, or your own, would bring it down.";
                }
                else
                {
                    int dst=(int)r["dst"],a=PriceNation(s),b=PriceNation(dst);
                    double fx=NativeTrade.Convert(world,1,b,a);
                    double dstPrice=dst<0?NativeTrade.BidPrice(world,~dst,g):Get(m,"price",dst*PriceWidth+g);
                    var parts=new JArray(Line("buyer",$"Buyer's price in {EndLabel(dst)}"+(Math.Abs(fx-1)>1e-9?", in our money":""),"coin",
                        dstPrice*fx,PriceExtra(null,dst<0?null:$"price:{EndName(dst)}:{gid}")),
                        Line("freight","Freight","wagon",-freight*fx,PriceExtra(null,"route:"+r["key"])));
                    if(a!=b) parts.Add(Line("tariff","Tariff","tax",-((double?)r["tariff"]??0)*((double?)r["border"]??0)*fx));
                    parts.Add(Line("margin","Traders' margin","trade",-.03*(double)r["srcPrice"]));
                    lines=Ledger(price,parts,PriceResidual("gap","Above export value","Below export value"));
                }
                if(lines[0]["link"]!=null) links.Add(lines[0]["link"]);
                links.Add("route:"+r["key"]);
                var tariffLink=lines.FirstOrDefault(x=>(string)x["key"]=="tariff")?["link"];
                if(import && tariffLink!=null) links.Add(tariffLink);
                int first=lines.Count;
                foreach(bool from in new[]{true,false})
                {
                    int k=0;
                    foreach(var route in PriceRoutes(g).Where(x=>PriceLive(x)&&(int)x[from?"dst":"src"]==s)
                        .OrderByDescending(x=>(double)x["flow"]).ThenBy(x=>(string)x["key"],StringComparer.InvariantCulture).Take(2))
                    {
                        int other=(int)route[from?"src":"dst"];
                        lines.Add(Info((from?"from":"to")+k++,(from?"Comes from ":"Goes to ")+EndLabel(other)+" (a week)",
                            from?"crate":"ship",route["flow"],PriceExtra("qty",other<0?null:$"price:{EndName(other)}:{gid}")));
                    }
                }
                if(import && band>0)
                {
                    lines.Add(Info("filled","Orders filled (rationing in effect)","warning",Get(m,"fill",i),PriceExtra("pct",ration)));
                    links.Add(ration);
                }
                if(!import && band<0) links.Add(glut);
                e["extraInfo"]=lines.Count-first;
            }
            else if((int)w["week"]==0)
            {
                e["form"]="start";
                lines=new JArray(Line("start","Start price","coin",price));
                e["hint"]="No week has run yet. Trade routes are priced in the first week; then this ledger shows their lines.";
            }
            else
            {
                e["form"]="local";
                lines=Ledger(price,new JArray(Line("last","Last week","coin",Get(m,"lastPrice",i))),
                    PriceResidual("change","Change this week ▲","Change this week ▼","trend"));
                double cover=PriceCurve.ForGood(gid,(string)good["spoil"],(double?)good["spoilWeek"]??0,(double?)good["cover"]??0).Cover;
                double flow=Get(m,"flowAvg",i);
                double? weeks=flow>1e-9?Get(w["stocks"],"qty",i)/flow:(double?)null;
                if(weeks.HasValue) lines.Add(Info("shelf",$"On the shelves: {Fixed(weeks.Value,1).Replace(",","")} weeks of normal sales (normal cover {cover})","pallet",weeks,PriceExtra("ratio")));
                lines.Add(Info("clearing","Clearing price this week (one price for every sale)","coin",price,PriceExtra("money")));
                lines.Add(Info("expected","Expected price (decisions read it; moves half way to the clearing price each week)","trend",Get(m,"pe",i,price),PriceExtra("money")));
                lines.Add(Info("buy","Wanted (buy orders)","demand",Get(m,"demand",i),PriceExtra("qty")));
                lines.Add(Info("sell","On the shelves for sale","supply",Get(m,"supply",i),PriceExtra("qty")));
                e["extraInfo"]=lines.Count-2;
                string why=weeks<cover?" The shelves are thinner than normal, so sellers ask more.":weeks>cover?" The shelves are fuller than normal, so sellers ask less.":"";
                string hint=price<=0?"":band>0?" Every shelf is empty: more makers here, or an import route, would bring it down.":
                    band<0?" The shelves are overfull: an export route or more local buyers would lift it.":
                    basis>0 && price>1.15*basis?" Dear against normal: more makers here, or an import route, would bring it down.":
                    basis>0 && price<.9*basis?" Cheap against normal: an export route or more local buyers would lift it.":"";
                e["hint"]="Made and used here: no freight."+why+hint;
                if(band!=0) links.Add(band>0?ration:glut);
            }
            e["lines"]=lines;
            if(m["localWait"]==null || (int)w["week"]==0) return e;
            double gap=Get(m,"localWait",i)+Get(m,"expWait",i),budget=Get(m,"budgetGap",i),bid=Get(m,"bidGap",i);
            var notes=new JArray();
            if(gap>1e-9) notes.Add(Info("rationedQty","Unfilled at this price","warning",gap,PriceExtra("qty","ration:"+string.Join(":",args))));
            if(budget>1e-9) notes.Add(Info("budgetGap","Beyond household budgets","people",budget,PriceExtra("qty")));
            if(bid>1e-9) notes.Add(Info("bidGap","Bid below the price","coin",bid,PriceExtra("qty")));
            double held=0,peak=0;
            string key=null;
            foreach(var route in PriceRoutes(g))
            {
                if((int)route["dst"]!=s || !((double?)route["freightWait"]>0)) continue;
                double wait=(double)route["freightWait"];
                held+=wait;
                if(wait>peak) { peak=wait; key=(string)route["key"]; }
            }
            int idle=0,capped=0;
            Recipes recipes=null;
            foreach(JObject b in w["buildings"])
            {
                if((int)b["state"]!=s || (bool?)b["closed"]==true || (bool?)b["mothballed"]==true || !((double?)b["capacity"]>0)) continue;
                bool stopped=BuildingMetrics.Read(b,BuildingMetrics.Field.IdleSales)>0,limited=BuildingMetrics.Read(b,BuildingMetrics.Field.Cap)<1;
                if(!stopped && !limited) continue;
                var recipe=(recipes??=Recipes.Shared(NativeData.Tables(t))).ForBuilding(b);
                if(stopped && recipe.Outputs.Any(o=>!o.IsService && o.Index==g)) idle++;
                if(limited && recipe.Running.Any(o=>!o.IsService && o.Index==g)) capped++;
            }
            if(held>1e-9) notes.Add(Info("freightWait","Imports delayed by freight","wagon",held,PriceExtra("qty","route:"+key)));
            if(capped>0) notes.Add(Info("budgetCap","Users limited by the state budget","coin",capped,PriceExtra("qty","balance:"+Row("nations",PriceNation(s))["id"])));
            if(idle>0) notes.Add(Info("idleSales","Makers limited by sales","factory",idle,PriceExtra("qty")));
            if(notes.Count==0) return e;
            int extra=(int?)e["extraInfo"]??0;
            foreach(var note in notes) lines.Insert(lines.Count-extra,note);
            e["extraInfo"]=extra+notes.Count;
            if(gap<=1e-9 && (bid>1e-9 || budget>1e-9)) e["hint"]="All orders at this price were filled. Lower prices could bring more buyers within reach.";
            else if(gap>1e-9 && held>1e-9) e["hint"]="Check freight on the delayed route before adding more production.";
            else if(idle>0 && gap<=1e-9) e["hint"]="Existing producers have room for more buyers. Check export routes before expanding.";
            return e;
        }
    }
}
#endif
