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
            int width=t["goods"].Count;
            bool Own(int s) => (uint)s<(uint)owners.Length && owners[s]==n;
            var sent=new double[width];
            var transit=new double[width];
            var list=ShipmentList.Get(w);
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                if(r.Bought>0 && Own(r.Src) && Own(r.Dst)) sent[r.Good]+=r.Bought;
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
                    ["transit"]=transit[g],
                    ["demand"]=demand==null?(double?)null:totalDemand });
            }
            if(supply==null||demand==null) return rows;
            // Only shown rows ask what keeps the goods out.
            var shortage=new Shortage(w);
            for(int s=0;s<owners.Length;s++)
            {
                if(!Own(s)) continue;
                for(int g=0;g<width;g++)
                {
                    int i=s*width+g;
                    if(ids[g]==null||demand[i]<=supply[i]) continue;
                    double shortfall=demand[i]-supply[i];
                    var why=shortage.Find(s,g);
                    rows.Add(new JObject { ["state"]=(string)t["states"][s]["id"],["good"]=ids[g],
                        ["demand"]=demand[i],["available"]=supply[i],["shortfall"]=shortfall,
                        ["price"]=price?[i],
                        ["shortfallValue"]=price==null?(double?)null:shortfall*price[i],
                        ["source"]=source[g],["surplus"]=source[g]==null?(double?)null:best[g],
                        ["cause"]=why.Cause,
                        ["missing"]=why.Build==null||why.At<0?null:new JObject { ["state"]=(string)t["states"][why.At]["id"],
                            ["build"]=why.Build,["mine"]=owners[why.At]==n },
                        ["sent"]=sent[g],["transit"]=transit[g] });
                }
            }
            return rows;
        }
    }
}
