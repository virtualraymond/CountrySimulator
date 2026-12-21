using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        struct ForeignTotals
        {
            double imports,exports,importValue,exportValue;

            public void Add(bool export,double quantity,double value)
            {
                if(export) { exports+=quantity; exportValue+=value; }
                else { imports+=quantity; importValue+=value; }
            }

            public JObject Json()=>new JObject {
                ["imports"]=imports,["exports"]=exports,["importValue"]=importValue,["exportValue"]=exportValue
            };
        }

        // The opening screen needs crossing shipments, not quotes or a route
        // catalogue. Sum in settlement order and create JSON only for totals.
        static JObject Overview(NativeWorld w,int n,JObject trade)
        {
            var t=NativeData.Tables(w.Data);
            var nations=w.State["nations"];
            string nation=(string)t["nations"][n]["id"];
            int width=t["goods"].Count;
            T[] Values<T>(JToken field)=>field is JObject?w.Column<T>(field):(field as JArray)?.ToObject<T[]>();
            var owner=Values<int>(w.State["states"]["nation"]);
            var prices=w.Column<double>(w.State["markets"]["price"]);
            var imports=Values<sbyte>(nations["tariffImp"]);
            var exports=Values<sbyte>(nations["tariffExp"]);
            int fallback=(Values<sbyte>(nations["tariffLevel"])?[n]??0)==0?0:1;

            // Nonnegative keys are nations. Negative keys are overseas
            // endpoints. Keep only observed pairs, including small partners.
            var totals=new ForeignTotals[width];
            var partners=new Dictionary<int,ForeignTotals>();
            var perGood=new Dictionary<int,ForeignTotals>[width];
            var native=trade["routes"]?.Annotation<TradeRows>();
            var legacy=native==null?trade["routes"] as JArray:null;
            int count=native?.Count??legacy?.Count??0;
            for(int i=0;i<count;i++)
            {
                var route=native?[i];
                var row=legacy?[i];
                int src=route?.Src??(int)row["src"], dst=route?.Dst??(int)row["dst"];
                bool from=src>=0 && owner[src]==n, to=dst>=0 && owner[dst]==n;
                if(from==to || !string.IsNullOrEmpty(route!=null?route.Blocked:(string)row["blocked"]))continue;
                double shipped=route!=null?route.Avg??0:(double?)row["avg"]??0;
                if(shipped==0)continue;
                int g=route?.Good??(int)row["good"];
                if(shipped<0)
                {
                    // The detailed report includes negative adjustments only
                    // in physical totals, never as a priced partner shipment.
                    totals[g].Add(from,shipped,0);
                    continue;
                }
                int other=from?dst:src, key=other<0?other:owner[other];
                // Match the full report: smoothed quantity at the domestic
                // endpoint price, even when current requested flow is zero.
                double value=shipped*prices[(from?src:dst)*width+g];
                totals[g].Add(from,shipped,value);
                void Accumulate(Dictionary<int,ForeignTotals> group)
                {
                    group.TryGetValue(key,out var total);
                    total.Add(from,shipped,value);
                    group[key]=total;
                }
                Accumulate(partners);
                Accumulate(perGood[g]??=new Dictionary<int,ForeignTotals>());
            }

            JArray Partners(Dictionary<int,ForeignTotals> group)
            {
                var result=new JArray();
                if(group==null)return result;
                foreach(var pair in group)
                {
                    int key=pair.Key;
                    bool sea=key<0;
                    var entry=sea?(t.Has("overseas_regions") && ~key<t["overseas_regions"].Count?
                        t["overseas_regions"][~key]:null):t["nations"][key];
                    string id=sea?NativeRoutes.End(t,key):(string)entry["id"];
                    var item=pair.Value.Json();
                    item["id"]=id;
                    item["panel"]=sea?"overseas":"diplomacy";
                    item["name"]=(string)entry?["name"]??(entry==null?"Overseas":id);
                    result.Add(item);
                }
                return result;
            }

            var goods=new JArray();
            for(int g=0;g<width;g++)
            {
                int index=n*width+g;
                var item=totals[g].Json();
                item["good"]=(string)t["goods"][g]["id"];
                item["partners"]=Partners(perGood[g]);
                item["import"]=new JObject { ["level"]=imports?[index]??fallback };
                item["export"]=new JObject { ["level"]=exports?[index]??fallback };
                goods.Add(item);
            }

            int pending=0;
            foreach(var command in w.Inbox)
            {
                if((string)command["nation"]!=nation)continue;
                string kind=(string)command["kind"];
                if(kind=="override" || kind=="tariffException")pending++;
                if(kind!="setTariffLevel")continue;
                pending++;
                var args=command["args"];
                int g=t["goods"].IndexOf((string)args["good"]??"");
                string dir=(string)args["dir"];
                if(g>=0 && (dir=="import" || dir=="export"))goods[g][dir]["pending"]=(int)args["level"];
            }
            double Money(string key)=>nations[key] is JObject col?w.Column<double>(col)[n]:0;
            var domestic=Domestic(w,n,out JArray domesticGoods);
            return new JObject {
                ["goods"]=goods,["partners"]=Partners(partners),["week"]=(int)w.State["week"],
                ["income"]=Money("tariffWeek"),["subsidy"]=Money("subsidyWeek"),["pending"]=pending,
                ["domestic"]=domestic,["domesticGoods"]=domesticGoods
            };
        }
    }
}
