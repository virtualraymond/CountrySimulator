#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        int PriceWidth => (int)w["dims"]["nGoods"];
        int PriceNation(int s) => s < 0 ? -1 : (int)Get(w["states"],"nation",s);
        static string PriceLabel(JObject row) => (string)row?["name"] ?? (string)row?["id"];
        static JObject PriceExtra(string unit,string link=null)
        {
            var o = new JObject();
            if(unit!=null) o["unit"]=unit;
            if(link!=null) o["link"]=link;
            return o;
        }
        static JObject PriceResidual(string key,string text,string neg,string icon="scales") =>
            new JObject { ["key"]=key, ["label"]=text, ["labelNeg"]=neg, ["icon"]=icon };
        static JObject PriceModel(string id,string title,string icon,string unit,double value,bool sum,JArray lines) =>
            new JObject { ["id"]=id, ["title"]=title, ["icon"]=icon, ["unit"]=unit, ["value"]=value,
                ["sum"]=sum, ["lines"]=lines, ["links"]=new JArray() };
        public string EndName(int x) => x<0 ? (string)Row("overseas_regions",~x)?["id"] ?? $"region {~x}" : (string)Row("states",x)["id"];
        public string EndLabel(int x) => PriceLabel(Row(x<0?"overseas_regions":"states",x<0?~x:x)) ?? EndName(x);
        IEnumerable<JObject> PriceRoutes(int g) =>
            (NativeWorld.RouteView((w["trade"] as JObject)?["routes"],good:g) as JArray ?? new JArray()).OfType<JObject>().Where(r=>(int)r["good"]==g);
        static bool PriceLive(JObject r) => (double?)r["flow"]>0 && string.IsNullOrEmpty((string)r["blocked"]);
        public JObject LiveRoute(int g,Func<JObject,bool> test) =>
            PriceRoutes(g).Where(r=>PriceLive(r) && (double?)r["srcPrice"]>0 && test(r))
                .OrderByDescending(r=>(double)r["flow"]).ThenBy(r=>(string)r["key"],StringComparer.Ordinal).FirstOrDefault();

        public JArray ImportParts(JObject r,int s)
        {
            int src=(int)r["src"], a=PriceNation(src), b=PriceNation(s);
            string good=(string)Row("goods",(int)r["good"])["id"];
            double fx=NativeTrade.Convert(world,1,a,b), price=(double)r["srcPrice"], border=(double?)r["border"]??0;
            var modes=r["modes"] is JObject obj ? JArray.FromObject(world.Column(obj)) : r["modes"] as JArray ?? new JArray();
            var parts=new JArray(
                Line("source",$"Source price in {EndLabel(src)}"+(Math.Abs(fx-1)>1e-9?", in our money":""),"coin",price*fx,
                    PriceExtra(null,src<0?null:$"price:{EndName(src)}:{good}")),
                Line("freight","Freight","wagon",(double?)r["freightUnit"]??0,
                    new JObject { ["link"]="route:"+r["key"], ["modes"]=modes }));
            if(a!=b)
            {
                parts.Add(Line("fx_fee","Exchange fee","coin",border*.005));
                parts.Add(Line("tariff","Tariff","tax",((double?)r["tariff"]??0)*border,
                    PriceExtra(null,$"tariff:{Row("nations",b)["id"]}:{good}")));
            }
            if(((double?)r["subsidy"]??0)!=0) parts.Add(Line("subsidy","Export subvention","coin",-(double)r["subsidy"]*price*fx));
            if(((double?)r["expTariff"]??0)!=0) parts.Add(Line("exp_tariff","Export tariff","tax",(double)r["expTariff"]*price*fx));
            if(((double?)r["impSub"]??0)!=0) parts.Add(Line("imp_subsidy","Import subvention","coin",-(double)r["impSub"]*border));
            parts.Add(Line("margin","Traders' margin","trade",.03*price*fx));
            return parts;
        }

        partial void Prices(string kind,string[] args,string id,ref JObject entry)
        {
            switch(kind)
            {
                case "price": entry=PriceLocal(args,id); break;
                case "plevel": entry=PriceLevelEntry(args,id); break;
                case "marketorders": entry=PriceOrders(args,id); break;
                case "oprice": entry=PriceOverseas(args,id); break;
                case "sprice": entry=PriceService(args,id); break;
                case "glut": case "ration":
                    int s=Idx("states",args[0]),g=Idx("goods",args[1]),i=s*PriceWidth+g;
                    var m=w["markets"];
                    string name=PriceLabel(Row("goods",g));
                    double d=Get(m,"demand",i),fill=Get(m,"fill",i),supply=Get(m,"supply",i);
                    if(kind=="glut")
                    {
                        double value=Math.Max(0,supply-Math.Min(supply,fill*d));
                        entry=PriceModel(id,"Unsold "+name,"pallet","qty",value,true,
                            Ledger(value,new JArray(Line("supply","Offered","supply",supply)),PriceResidual("sold","Sold",null,"demand")));
                        break;
                    }
                    var rules=new[]{"Traditionalism: the crown first, then the Aristocrats, then the rest","Laissez-Faire: highest bidders first",
                        "Interventionism: staples to pops first, then highest bidders","Command Economy: the plan order"};
                    int law=(int)Get(w["nations"],"econ",PriceNation(s),-1);
                    entry=PriceModel(id,"Rationing: "+name,"warning","pct",fill,false,new JArray(
                        Info("orders","Orders","demand",d,PriceExtra("qty")),Info("filled","Filled","supply",fill*d,PriceExtra("qty")),
                        Info("rule",rules.ElementAtOrDefault(law)??"Rule","scales",null,new JObject { ["word"]=true })));
                    entry["open"]=new JObject { ["screen"]="laws", ["tab"]="economic_system" };
                    entry["hint"]="When orders at this price exceed offers, the economic system law decides who gets the available goods.";
                    break;
            }
        }

        JObject[] PriceServices() => ((t["services"]?["rows"] as JArray)?.OfType<JObject>() ??
            t["goods"]["rows"].OfType<JObject>().Where(r=>(string)r["kind"]=="service" || (string)r["kind"]=="freight")).ToArray();

        JObject PriceService(string[] args,string id)
        {
            var rows=PriceServices();
            int s=Idx("states",args[0]);
            if(!int.TryParse(args[1],out int k)) k=Array.FindIndex(rows,r=>(string)r["id"]==args[1]);
            if(k<0) throw new ArgumentException($"explain: unknown service \"{args[1]}\"");
            int i=s*rows.Length+k;
            var sv=w["services"];
            double value=Get(sv,"price",i);
            string key=(string)rows[k]["id"];
            var lines=Ledger(value,new JArray(Line("last","Last week","coin",Get(sv,"lastPrice",i))),
                PriceResidual("change","Change this week ▲","Change this week ▼","trend"));
            lines.Add(Info("expected","Expected price (decisions read it)","trend",Get(sv,"pe",i,value),PriceExtra("money")));
            if(sv["floor"] is JObject) lines.Add(Info("floor","Lowest ask (running cost)","pallet",Get(sv,"floor",i)*Get(sv,"base",i)));
            var e=PriceModel(id,$"{key} in {EndLabel(s)}","s-"+key,"money",value,true,lines);
            e["extraInfo"]=lines.Count-2;
            e["spark"]=new JObject { ["field"]="sPrice",["axis"]="SV",["index"]=i };
            e["hint"]=Get(sv,"band",i)<0?"Running below cost: the carriers sell at their running cost.":
                "Set here, not traded: carriers with spare capacity ask less, those running full ask more.";
            return e;
        }
    }
}
#endif
