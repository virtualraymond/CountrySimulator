#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        JObject PriceLevelEntry(string[] args,string id)
        {
            int n=Idx("nations",args[0]);
            var nat=Row("nations",n);
            int capital=Idx("states",(string)nat["capital"]);
            var m=w["markets"];
            if(m["base"]==null) throw new ArgumentException("explain plevel: no capital market");
            int width=PriceWidth;
            var want=new double[width];
            for(int s=0;s<(int)w["dims"]["nStates"];s++)
                if(PriceNation(s)==n) for(int g=0;g<width;g++) want[g]+=Get(m,"demand",s*width+g);
            double a=0,b=0;
            var rows=new List<(int g,double delta,double ratio)>();
            for(int g=0;g<width;g++)
            {
                if(want[g]<=0 || MarketOrder.ServiceSlot(NativeData.Tables(t),g)) continue;
                int i=capital*width+g;
                double price=Get(m,"price",i),basis=Get(m,"base",i);
                if(price<=0 || basis<=0) continue;
                a+=price*want[g]; b+=basis*want[g];
                rows.Add((g,(price-basis)*want[g],price/basis));
            }
            if(!(b>0)) throw new ArgumentException("explain plevel: nothing wanted");
            var sorted=rows.OrderByDescending(r=>Math.Abs(r.delta)).ToArray();
            var parts=new JArray(Line("base","At normal 1836 prices","calendar",1));
            foreach(var r in sorted.Take(8))
            {
                var row=Row("goods",r.g);
                string gid=(string)row["id"];
                parts.Add(Line("g_"+gid,$"{PriceLabel(row)} ({JsRound(r.ratio*100)}% of normal)","g-"+gid,r.delta/b,
                    PriceExtra(null,$"price:{EndName(capital)}:{gid}")));
            }
            if(rows.Count>8)
            {
                double rest=0;
                foreach(var r in sorted.Skip(8)) rest+=r.delta;
                parts.Add(Line("rest",$"{rows.Count-8} other goods","market",rest/b));
            }
            var e=PriceModel(id,"Price level: "+PriceLabel(nat),"scales","ratio",a/b,true,
                Ledger(a/b,parts,PriceResidual("rounding","rounding",null,"info")));
            e["hint"]=$"Prices at {EndLabel(capital)} against normal 1836 prices, each good weighted by how much your people and buildings want of it. Services are not in it.";
            return e;
        }

        JObject PriceOrders(string[] args,string id)
        {
            string side=args[0],gid=args[1];
            bool sell=side=="sell";
            var services=PriceServices();
            int k=Array.FindIndex(services,x=>(string)x["id"]==gid);
            bool service=k>=0;
            int i=service?k:Idx("goods",gid),width=service?services.Length:PriceWidth;
            string name=PriceLabel(service?services[k]:Row("goods",i));
            var states=new JArray();
            double total=0;
            for(int s=0;s<(int)w["dims"]["nStates"];s++)
            {
                if(PriceNation(s)!=me) continue;
                double q=Get(w[service?"services":"markets"],sell?"supply":"demand",s*width+i);
                if(!(q>0)) continue;
                states.Add(Line("state"+s,EndLabel(s),"state",q));
                total+=q;
            }
            var tally=NativeOrderTally.Rows(world,me,service?~i:i);
            bool detailed=tally["week"]?.Type==JTokenType.Integer &&
                Math.Abs((double)tally[side+"Total"]-total)<=1e-9*Math.Max(1,total);
            var parts=new JArray();
            if(!detailed) parts=new JArray(states.OrderByDescending(x=>(double)x["value"]));
            else foreach(var r in tally[side])
            {
                string type=(string)r["type"];
                var (label,icon)=((string)r["kind"]) switch
                {
                    "pops"=>("Pop Needs","people"), "sites"=>("Construction sites","crane"), "store"=>("State stores","basket"),
                    "imports"=>("Trade routes in","ship"), "exports"=>("Trade routes out","ship"), "freight"=>("Trade routes","wagon"),
                    "building"=>(type=="plots"?"Subsistence Farming":(string)NativeData.Tables(t).Find("buildings",type)?["name"]??type,"factory"),
                    _=>(((int?)r["holder"]) switch { 3=>"Owners",4=>"State stores",6=>"Construction sites",7=>"Overseas buyers",_=>"Other" },"crate")
                };
                parts.Add(Line(side+parts.Count,label,icon,(double)r["amount"]));
            }
            var lines=Ledger(total,parts,PriceResidual("rounding","Rounding",null,"info"));
            bool compare=detailed && sell && !service && Math.Abs((double)tally["normalTotal"]-total)>=.5;
            if(compare) lines.Add(Info("normal","Normal output","factory",tally["normalTotal"]));
            var e=PriceModel(id,name+(sell?" · Sell orders /wk":" · Buy orders /wk"),sell?"supply":"demand","qty",total,true,lines);
            e["extraInfo"]=compare?1:0;
            e["hint"]=total==0?"No orders this week.":!detailed?"Weekly orders by state.":sell?
                "Units offered at this week’s price, including unsold offers.":"Units wanted, including unfilled orders.";
            return e;
        }

        JObject PriceOverseas(string[] args,string id)
        {
            if(!(w["continent"]?["overseas"] is JObject o)) throw new ArgumentException("explain oprice: overseas trade is off in this game");
            int region=Idx("overseas_regions",args[0]),g=Idx("goods",args[1]),i=region*PriceWidth+g;
            double side=Get(o,"side",i);
            if(side==0) throw new ArgumentException($"explain oprice: {args[0]} does not trade {args[1]}");
            double par=Get(w["nations"],"par",me,1);
            if(par==0) par=1;
            double reference=Get(o,"ref",i), cycle=Get(o,"cycle",i),normal=Get(o,"normal",i),price=Get(o,"price",i);
            var lines=new JArray(Info("ref","Reference price","coin",reference/par,PriceExtra("money")),
                Info("cycle","Its own trade cycle","gauge",cycle,PriceExtra("ratio")));
            double volume=0,target;
            for(int j=0;j<52;j++) volume+=Get(o,side>0?"shipped":"bought",52*i+j);
            double percent=JsRound(normal>0?100*volume/normal:0);
            string hint="Its price sits at its reference times its own cycle.";
            if(side>0)
            {
                var gold=w["continent"]["bullion"];
                double now=(double?)gold?["goldStock"]??0,start=(double?)gold?["goldStock0"]??0;
                double yard=Get(o,"normalPurse",region)*(now>0 && start>0?now/start:1),purse=Get(o,"purse",region);
                double depth=Overseas.DepthFactor(volume,normal),pf=Overseas.PurseFactor(purse,yard);
                lines.Add(Info("depth",$"Depth: shipped {percent}% of normal in 52 weeks (−30% per 100% over, floor 0.4×)","ship",depth,PriceExtra("ratio")));
                lines.Add(Info("purse",$"Purse: {JsRound(yard>0?100*purse/yard:100)}% of normal (under 50% bids fall; under 20% it barters)","gold",pf,PriceExtra("ratio")));
                target=reference*cycle*depth*pf;
                if(pf<1) hint="Its purse is short of gold: the price recovers as your imports from it refill the purse.";
                else if(depth<1) hint="Aurelith shipped more than it normally takes: ship less there for a year and the price recovers.";
            }
            else
            {
                double factor=Overseas.AskFactor(volume,normal);
                lines.Add(Info("ask",$"Demand on it: bought {percent}% of normal in 52 weeks (+30% per 100% over, cap 1.75×)","crate",factor,PriceExtra("ratio")));
                target=reference*cycle*factor;
                if(factor>1) hint="Aurelith bought more than it normally sells: buy less there for a year and its asking price falls back.";
            }
            lines.Add(Info("target","Where the price is heading","up-arrow",target/par,PriceExtra("money")));
            lines.Add(Info("now","Price now (closes 1/13 of the gap a week)","coin",price/par,PriceExtra("money")));
            var e=PriceModel(id,$"{PriceLabel(Row("goods",g))}: {EndLabel(~region)} {(side>0?"buys":"sells")}","ship","money",price/par,false,lines);
            e["hint"]=hint;
            return e;
        }
    }
}
#endif
