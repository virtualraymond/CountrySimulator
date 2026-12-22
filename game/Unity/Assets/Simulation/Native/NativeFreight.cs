using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeFreight
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            foreach (var _ in Days(w,reasons,scratch)) { }
        }

        public static IEnumerable<string> Days(NativeWorld w, JArray reasons, JObject scratch)
        {
            bool end = new GameDate(Scalar.Integer(w.State["week"])).MonthEnd;
            NativeTrade.Expire(w,reasons,scratch);
            if (w.State["continent"]?["overseas"] is JObject) NativeTrade.Overseas(w,reasons,scratch);
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.Land);
            Land(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.Land);
            scratch["inventory"] = NativeTraders.Inventory(w,true);
            if (!end) yield return "routes";
            global::LedgerProfiling.Stage.Mark("routes");
            global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.PoolPlanner_Run);
            PoolPlanner.Run(w,reasons,scratch);
            global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.PoolPlanner_Run);
            scratch.Remove("openingPacket");
            if (end) yield return "shipments"; else yield return "needs";
            if (end) { global::LedgerProfiling.Stage.Begin(global::LedgerProfiling.Timer.NativeServices_MonthEnd); NativeServices.MonthEnd(w,reasons,scratch); global::LedgerProfiling.Stage.End(global::LedgerProfiling.Timer.NativeServices_MonthEnd); }
        }

        public static void Dispatch(NativeWorld w,JArray reasons,JObject scratch) =>
            FlatDispatch.Run(w,reasons,scratch);

        internal static void Land(NativeWorld w,JArray reasons,JObject scratch)
        {
            var s=w.State;
            var trade=s["trade"];
            var lots=(JArray)trade["lots"];
            int G=Scalar.Integer(s["dims"]["nGoods"]), S=Scalar.Integer(s["dims"]["nStates"]);
            double[] A(JToken marker) => w.Column<double>(marker);
            var transit=A(s["stocks"]["inTransit"]);
            var cargo=w.Dispatched;
            bool delivering=lots.Count>0 || cargo?.Count>0;
            void Deliver(int g,int dst,int n,double q,string key)
            {
                if (dst<0)
                {
                    if (q>0) NativeTrade.SellTo(w,reasons,scratch,~dst,g,q,n);
                    return;
                }
                int i=dst*G+g, t=n*S*G+i;
                transit[i]-=q;
                if (q<=0) return;
                w.TradeValues(trade["held"])[t]+=q;
                A(s["stocks"]["qty"])[i]+=q;
                if (trade["landed"] is JObject landed) w.TradeValues(landed)[t]+=q;
            }
            int week=Scalar.Integer(s["week"]);
            var remaining=new List<JToken>(lots.Count);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.TransitLots, lots.Count);
            foreach(var lot in lots)
            {
                if(Scalar.Integer(lot["arrive"])>week){remaining.Add(lot);continue;}
                Deliver(Scalar.Integer(lot["good"]),Scalar.Integer(lot["dst"]),Scalar.Integer(lot["nation"]),
                    Scalar.Real(lot["qty"]),lot["route"]?.Type==JTokenType.String ? Scalar.Text(lot["route"]) : null);
            }
            if(cargo!=null)
            {
                int keep=0;
                global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.TransitCargo, cargo.Count);
                for(int k=0;k<cargo.Count;k++)
                {
                    var lot=cargo[k];
                    if(lot.Arrival>week) cargo[keep++]=lot;
                    else Deliver(lot.Good,lot.Destination,lot.Nation,lot.Quantity,lot.Route);
                }
                global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.DeliveredCargo, cargo.Count - keep);
                cargo.RemoveRange(keep,cargo.Count-keep);
            }
            // Detach survivors before reinsertion so long voyages do not copy their lots each week.
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.DeliveredLots, lots.Count - remaining.Count);
            if(remaining.Count!=lots.Count)
            {
                lots.Clear();
                foreach(var lot in remaining) lots.Add(lot);
            }
        }
    }
}
