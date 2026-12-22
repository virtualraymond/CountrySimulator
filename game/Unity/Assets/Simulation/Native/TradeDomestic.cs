using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        static JArray Domestic(NativeWorld w,int n,out JArray domesticGoods)
        {
            var t=NativeData.Tables(w.Data);
            var trade=w.State["trade"];
            var owners=w.Column<int>(w.State["states"]["nation"]);
            int width=t["goods"].Count, count=0;
            var offset=new int[owners.Length];
            for(int s=0;s<owners.Length;s++) if(owners[s]==n) offset[s]=count++*width;
            bool Own(int s) => (uint)s<(uint)owners.Length && owners[s]==n;
            var sent=new double[width];
            var arrived=new double[width];
            var transit=new double[width];
            var dispatched=new double[count*width];
            var held=new double[count*width];
            var worst=new TradeRow[count*width];

            // FreightWait is what merchants wanted to move and no carrier could take.
            // A shared leg has no dedicated capacity for an individual destination.
            var native=trade["routes"]?.Annotation<TradeRows>();
            var legacy=native==null?NativeWorld.RouteView(trade["routes"]):null;
            int routes=native?.Count??legacy.Count;
            for(int k=0;k<routes;k++)
            {
                var route=native?[k];
                var r=legacy?[k];
                int src=route?.Src??(int)r["src"],dst=route?.Dst??(int)r["dst"];
                if(!Own(src)||!Own(dst)) continue;
                int g=route?.Good??(int)r["good"],i=offset[dst]+g;
                double q=route!=null?(route.Shipped??0):((double?)r["shipped"]??0);
                sent[g]+=q;
                arrived[g]+=route?.Arrived??((double?)r["arrived"]??0);
                dispatched[i]+=q;
                double turned=route?.FreightWait??((double?)r["freightWait"]??0);
                held[i]+=turned;
                if(route!=null && turned>(worst[i]?.FreightWait??0)) worst[i]=route;
            }
            // Live accounts append native lots alongside outstanding saved lots.
            if(trade["lots"] is JArray lots)
                foreach(var lot in lots)
                    if(lot["src"] is JValue src && Own((int)src) && Own((int)lot["dst"]))
                        transit[(int)lot["good"]]+=(double)lot["qty"];
            if(w.Dispatched!=null)
                foreach(var lot in w.Dispatched)
                    if(Own(lot.Source)&&Own(lot.Destination)) transit[lot.Good]+=lot.Quantity;

            var rows=new JArray();
            domesticGoods=new JArray();
            var supply=w.State["markets"]["supply"] is JObject a?w.Column<double>(a):null;
            var demand=w.State["markets"]["demand"] is JObject b?w.Column<double>(b):null;
            var price=w.State["markets"]["price"] is JObject p?w.Column<double>(p):null;
            var best=new double[width];
            var source=new string[width];
            var ids=new string[width];
            for(int g=0;g<width;g++)
            {
                if(RouteUnits.BulkClassOf((JObject)t["goods"][g])==RouteUnits.Local) continue;
                ids[g]=(string)t["goods"][g]["id"];
                // Demand includes satisfied states, even when the shortage table is empty.
                double totalDemand=0;
                for(int s=0;demand!=null && s<owners.Length;s++)
                {
                    if(!Own(s)) continue;
                    int i=s*width+g;
                    totalDemand+=demand[i];
                    if(supply==null) continue;
                    double surplus=supply[i]-demand[i];
                    if(surplus<=best[g] || surplus<=1e-9*System.Math.Max(1,supply[i])) continue;
                    best[g]=surplus;
                    source[g]=(string)t["states"][s]["id"];
                }
                domesticGoods.Add(new JObject { ["good"]=ids[g],["sent"]=sent[g],
                    ["arrived"]=arrived[g],["transit"]=transit[g],
                    ["demand"]=demand==null?(double?)null:totalDemand });
            }
            if(supply==null||demand==null) return rows;
            // Only shown rows need the leg that stops them.
            var graph=RouteUnits.For(t);
            RouteCosts.Book book=null;
            FreightGap carriers=null;
            JObject Missing(TradeRow route)
            {
                if(route==null) return null;
                if(book==null) { book=NativeRoutes.Book(w); carriers=FreightGap.Read(w,graph,book,n); }
                return carriers?.Report(t,carriers.Weakest(route.Path,graph.StepUnitsNow(route.Path,book.Steam,book.Free),route.SeaUnits,true));
            }
            for(int s=0;s<owners.Length;s++)
            {
                if(!Own(s)) continue;
                for(int g=0;g<width;g++)
                {
                    int i=s*width+g,j=offset[s]+g;
                    if(ids[g]==null||demand[i]<=supply[i]) continue;
                    double cargo=dispatched[j]+held[j],shortfall=demand[i]-supply[i];
                    rows.Add(new JObject { ["state"]=(string)t["states"][s]["id"],["good"]=ids[g],
                        ["demand"]=demand[i],["available"]=supply[i],["shortfall"]=shortfall,
                        ["price"]=price?[i],
                        ["shortfallValue"]=price==null?(double?)null:shortfall*price[i],
                        ["source"]=source[g],["surplus"]=source[g]==null?(double?)null:best[g],
                        ["turned"]=held[j],["missing"]=Missing(worst[j]),
                        ["freight"]=cargo>0?dispatched[j]/cargo:(double?)null,
                        ["sent"]=sent[g],["arrived"]=arrived[g],["transit"]=transit[g] });
                }
            }
            return rows;
        }
    }
}
