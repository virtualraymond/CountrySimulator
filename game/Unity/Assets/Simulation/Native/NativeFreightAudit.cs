using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per observed week. Nothing here belongs to a save or a fork.
    internal sealed class NativeFreightAudit
    {
        readonly HashSet<string> samples;
        readonly JArray stages=new JArray();
        internal readonly JObject Result;
        double[] opening;

        internal NativeFreightAudit(string run,IEnumerable<string> routes)
        {
            samples=new HashSet<string>(routes,StringComparer.Ordinal);
            Result=new JObject { ["run"]=run,["stages"]=stages };
        }

        internal bool Selected(string key) => samples.Contains(key);

        // Capture before road alternatives are folded into their parent.
        internal void Preview(TradeRows rows,NativeTraders.FreightOrders freight,double[] fills,bool final)
        {
            var plan=freight.Reservations;
            var records=new JArray();
            var legs=new Dictionary<int,JArray>();
            for(int k=0;k<rows.Count;k++)
            {
                var r=rows[k];
                string parent=plan.Alternatives.TryGetValue(k,out var pair)?rows[pair.Main].Key:r.Key;
                if(!Selected(parent) && !Selected(r.Key))continue;
                double booked=r.Booked??0;
                var row=new JObject {
                    ["route"]=r.Key,["parent"]=parent,["owner"]=r.Nation,["good"]=r.Good,
                    ["source"]=r.Src,["destination"]=r.Dst,["desired"]=plan.Desired[k],
                    ["award"]=booked,["fill"]=fills[k],["released"]=booked-fills[k],
                    ["waitingPaid"]=Math.Max(0,r.Waiting-r.Unpaid),["sourceLimit"]=r.OriginBid,
                    ["unitPrincipal"]=plan.UnitCash?[k],["gainGold"]=plan.Gain?[k],
                    ["legs"]=legs[k]=new JArray()
                };
                if(plan.Margins!=null && plan.Margins[k].SourceShare>0)
                {
                    var m=plan.Margins[k];
                    row["eligible"]=m.Source.Available;
                    row["use"]=m.Destination.Use;
                    row["inbound"]=m.Destination.Inbound;
                    row["normalSales"]=m.Destination.Sales;
                    row["ask"]=m.Ask(fills[k]);
                    row["bid"]=m.Value(fills[k]);
                    row["cash"]=m.Cash;
                    row["fx"]=m.Cost.Fx;
                }
                records.Add(row);
            }
            for(int j=0;j<freight.Cells.Length;j++)
            {
                if(freight.Cells[j]==null)continue;
                int cell=j%freight.Width;
                foreach(var o in freight.Cells[j])
                {
                    if(!legs.TryGetValue(o.Route,out var list))continue;
                    double work=o.Share*o.Units;
                    list.Add(new JObject { ["cell"]=cell,["tag"]=o.Tag,["work"]=work,
                        ["requested"]=work*plan.Desired[o.Route],["booked"]=work*(rows[o.Route].Booked??0),
                        ["confirmed"]=work*fills[o.Route],["rate"]=opening[cell],
                        ["charge"]=work*fills[o.Route]*opening[cell] });
                }
            }
            Result[final?"finalPreview":"firstPreview"]=records;
            Result["omittedItineraries"]=rows.Count-records.Count;
        }

        internal static bool Equal(double left,double right) =>
            Math.Abs(left-right)<=1e-12+1e-9*Math.Max(Math.Abs(left),Math.Abs(right))
            && Math.Abs(left)<=double.MaxValue && Math.Abs(right)<=double.MaxValue;

        internal void Investment(JObject report)
        {
            if(Result["investment"] is not JArray reports)
                Result["investment"]=reports=new JArray();
            reports.Add(report.DeepClone());
        }

        void Carriers(NativeWorld w)
        {
            var rows=new JArray();
            int id=-1;
            foreach(var b in w.State["buildings"])
            {
                id++;
                string type=BuildingMetrics.KindOf(b);
                if(type!="port" && type!="wagonyard" && type!="railway")continue;
                var account=b["acct"] as JObject;
                double Amount(WeeklyAccount.Field field)=>WeeklyAccount.Optional(account,field)??0;
                int state=BuildingMetrics.StateOf(b);
                rows.Add(new JObject {
                    ["id"]=id,["state"]=w.Data["states"]["rows"][state]["id"],["type"]=type,
                    ["levels"]=b["levels"],["capacity"]=b["capacity"],["staff"]=b["staff"],
                    ["closed"]=b["closed"],["inputFactor"]=b["inputFactor"],
                    ["made"]=Amount(WeeklyAccount.Field.Made),["sold"]=Amount(WeeklyAccount.Field.Sold),
                    ["receipts"]=Amount(WeeklyAccount.Field.Revenue),["inputs"]=Amount(WeeklyAccount.Field.Inputs),
                    ["wages"]=Amount(WeeklyAccount.Field.Wages),["profit"]=Amount(WeeklyAccount.Field.Profit)
                });
            }
            Result["carriers"]=rows;
            Result["projects"]=w.State["sites"]?.DeepClone();
            Result["opportunities"]=w.State["services"]?["freightOpportunities"]?.DeepClone();
        }

        internal void Capture(NativeWorld w,string stage,NativeClearing.Bookings bookings=null)
        {
            var s=w.State;
            double[] Copy(JToken marker) => marker is JObject
                ? (double[])w.Column<double>(marker).Clone() : Array.Empty<double>();
            JArray Values(JToken marker) => new JArray(Copy(marker));
            var sv=s["services"];
            var trade=s["trade"];
            var balances=new JObject {
                ["stage"]=stage,["qty"]=Values(s["stocks"]["qty"]),
                ["inTransit"]=Values(s["stocks"]["inTransit"]),
                ["treasury"]=Values(s["nations"]["treasury"]),
                ["ownersIncludingTraders"]=Values(s["nations"]["ownersCash"]),
                ["goldNet"]=Values(s["nations"]["goldNet"]),
                ["par"]=Values(s["nations"]["par"]),
                ["region"]=Values(s["continent"]?["overseas"]?["purse"]),
                ["households"]=Values(s["households"]?["cash"]),
                ["traderIn"]=Values(trade["moneyIn"]),["traderOut"]=Values(trade["moneyOut"]),
                ["spendWeek"]=Values(s["flows"]?["spendWeek"]),
                ["bankCross"]=Values(s["flows"]?["bankCross"])
            };
            foreach(string group in new[]{"buildings","sites"})
                if(s[group] is JArray rows)
                    balances[group]=new JArray(rows.Select(row=>(double?)row["cash"]??0));
            if(trade["held"] is JObject held)
            {
                var column=w.TradeValues(held);
                double total=0;
                for(int i=0;i<column.Length;i++) total+=column[i];
                balances["held"]=total;
            }
            stages.Add(balances);
            if(stage=="freight")
            {
                Result["week"]=Scalar.Integer(s["week"]);
                opening=Copy(sv["price"]);
            }
            if(stage!="dispatch")return;
            Carriers(w);
            var detail=new JArray();
            var totals=new JObject();
            var causes=new JObject();
            foreach(var r in TradeRows.Get(w))
            {
                double shipped=r.Shipped??0;
                double priorPaid=r.Src<0?0:Math.Max(0,r.Waiting+shipped-r.Bought-r.Unpaid);
                double eligible=Math.Min(r.Order,Math.Max(0,(r.Booked??double.PositiveInfinity)-priorPaid));
                double rationed=r.Src<0?0:Math.Max(0,eligible-r.Bought);
                string cause=r.Blocked??(rationed>0?"goods":r.Unpaid>0?"cash":
                    r.Booked>shipped?"dispatch":r.Booked.HasValue && r.Booked.Value<priorPaid+r.Order?"capacity":"none");
                causes[cause]=((int?)causes[cause]??0)+1;
                void Sum(string name,double value) => totals[name]=((double?)totals[name]??0)+value;
                Sum("fundedOrders",r.Order);
                Sum("goodsShortfall",rationed);
                Sum("unpaidWaiting",r.Unpaid);
                Sum("arrivedIncludingSeed",r.Arrived);
                Sum("shipped",shipped);
                if(r.Order>0)Sum("activeOrders",1);
                if(shipped>0)Sum("deliveredRoutes",1);
                if(r.Dst>=0)Sum("delivered",shipped);
                if(r.Confirmed.HasValue)Sum("confirmed",r.Confirmed.Value);
                if(r.Booked.HasValue)Sum("accepted",r.Booked.Value);
                if(samples.Contains(r.Key))detail.Add(new JObject {
                    ["route"]=r.Key,["source"]=r.Src,["destination"]=r.Dst,["good"]=r.Good,
                    ["trader"]=r.Nation,["cause"]=cause,["slot"]=r.Bottleneck,
                    ["order"]=r.Order,["bought"]=r.Bought,["accepted"]=r.Booked,["confirmed"]=r.Confirmed,
                    ["shipped"]=shipped,["waiting"]=r.Waiting,["unpaid"]=r.Unpaid,
                    ["arrived"]=r.Arrived,["receiptUnitCost"]=r.ReceiptCost
                });
            }
            Result["retainedRoutes"]=TradeRows.Get(w).Count;
            Result["omittedRoutes"]=TradeRows.Get(w).Count-detail.Count;
            Result["routes"]=detail;
            Result["totals"]=totals;
            Result["causes"]=causes;
            var cells=new JArray();
            var price=Copy(sv["price"]);
            var next=Copy(sv["nextFreightPrice"]);
            var supply=Copy(sv["supply"]);
            var sold=Copy(sv["sold"]);
            int width=price.Length/Scalar.Integer(s["dims"]["nStates"]);
            for(int i=0;i<price.Length;i++)
            {
                var cell=new JObject { ["state"]=i/width,["service"]=i%width,
                    ["opening"]=opening[i],["next"]=i<next.Length && next[i]>0?next[i]:price[i],
                    ["supply"]=supply[i],["sold"]=sold[i],["unsold"]=supply[i]-sold[i] };
                if(bookings!=null)
                {
                    cell["requested"]=bookings.Demand[i];
                    cell["granted"]=bookings.Grant[i];
                }
                cells.Add(cell);
            }
            Result["services"]=cells;
        }
    }
}
