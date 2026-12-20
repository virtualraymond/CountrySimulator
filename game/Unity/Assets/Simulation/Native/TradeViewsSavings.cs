using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class TradeViews
    {
        sealed partial class Report
        {
            sealed class Saving
            {
                public int Leg, Routes;
                public double Annual;
                public readonly Dictionary<int,double> Contributions = new Dictionary<int,double>();
            }

            JArray Savings()
            {
                if (new Recipes(t).ServiceIndex("railfreight") < 0 || book.ServicePrice == null) return new JArray();
                var graph = new RouteUnits(t);
                var costs = new RouteCosts(t,graph,book);
                var byLeg = new Dictionary<int,Saving>();
                var closed = w.State["legs"]?["closed"] is JObject marker ? w.Column<byte>(marker) : null;
                foreach (JObject route in trade["routes"])
                {
                    double flow=Num(route,"flow");
                    if(flow<=0 || route["legs"]==null) continue;
                    var path=NativeRoutes.Path(w,route);
                    int g=path.Good, freight=graph.ClassAt(g);
                    double bulk=graph.BulkAt(g);
                    var modes=path.LegMode ?? path.Modes;
                    for(int i=0;i<path.Legs.Length;i++)
                    {
                        int l=path.Legs[i];
                        if(l<0 || i>=modes.Length || modes[i]!=RouteUnits.Road || closed?[l]>0) continue;
                        var edge=graph.GetLeg(l);
                        if(!Own(edge.From) || !Own(edge.To) || double.IsNaN(edge.Rail) || book.RailCapacity?[l]>0) continue;
                        double road=graph.LegUnits(l,RouteUnits.Road,1,bulk,freight)*costs.ServicePrice(edge.From,RouteUnits.Road);
                        double rail=graph.LegUnits(l,RouteUnits.Rail,1,bulk,freight)*costs.ServicePrice(edge.From,RouteUnits.Rail);
                        if(!(road>rail) || double.IsInfinity(road)) continue;
                        if(!byLeg.TryGetValue(l,out var row)) byLeg[l]=row=new Saving { Leg=l };
                        double value=flow*(road-rail)*52;
                        row.Annual+=value; row.Routes++;
                        row.Contributions.TryGetValue(g,out double old);
                        row.Contributions[g]=old+value;
                    }
                }
                var result=new JArray();
                foreach(var row in byLeg.Values.OrderByDescending(r=>r.Annual).Take(5))
                {
                    var edge=graph.GetLeg(row.Leg);
                    string from=NativeRoutes.End(t,edge.From);
                    result.Add(new JObject { ["leg"]=row.Leg, ["from"]=from, ["to"]=NativeRoutes.End(t,edge.To),
                        ["perYear"]=row.Annual, ["routes"]=row.Routes,
                        ["goods"]=new JArray(row.Contributions.OrderByDescending(p=>p.Value).Take(3).Select(p=>goods[p.Key]["good"])),
                        ["order"]=BuildOrder(from,"railway",row.Leg) });
                }
                return result;
            }
        }
    }
}
