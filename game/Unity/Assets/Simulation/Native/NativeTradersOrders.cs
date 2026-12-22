using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeTraders
    {
        // Stable through goods clearing. The next transaction gets a fresh scratch object.
        internal sealed class Orders
        {
            public readonly Dictionary<int, double> Plan = new Dictionary<int, double>();
            public readonly int[] FirstRoute,NextRoute;
            public readonly NativeWorld.TradeColumn Held, Inflow, Landed, Sold;
            internal readonly int[] FirstSeller;
            internal (int Key,int Next)[] Sellers;
            internal double[] Prices,Worth;
            public readonly int Stride, Goods;
            public Orders(NativeWorld w)
            {
                int width = Width(w), area = Area(w);
                var trade = w.State["trade"];
                Goods = width;
                Stride = area;
                Held = w.TradeValues(trade["held"]);
                Inflow = w.TradeValues(trade["inAvg"]);
                Landed = w.TradeValues(trade["landed"]);
                Sold = w.TradeValues(trade["soldAvg"]);
                // Only the order within a market matters. Merge sparse sources
                // into short sorted chains, without sorting the whole world.
                FirstSeller = new int[area];
                Sellers = new (int,int)[256];
                int count=0;
                void Include(int key)
                {
                    int cell=key%area, previous=0, next=FirstSeller[cell];
                    while(next!=0 && Sellers[next].Key<key)
                    {
                        previous=next;
                        next=Sellers[next].Next;
                    }
                    if(next!=0 && Sellers[next].Key==key)return;
                    if(++count==Sellers.Length)Array.Resize(ref Sellers,count*2);
                    Sellers[count]=(key,next);
                    if(previous==0)FirstSeller[cell]=count;
                    else Sellers[previous].Next=count;
                }
                if(Held.ZeroDefault && (Inflow==null || Inflow.ZeroDefault && Landed.ZeroDefault))
                {
                    foreach(int k in Held.Keys)if(Held[k]>0)Include(k);
                    if(Inflow!=null)
                    {
                        foreach(int k in Inflow.Keys)if(Inflow[k]!=0)Include(k);
                        foreach(int k in Landed.Keys)if(Landed[k]>0)Include(k);
                    }
                }
                else
                {
                    for(int k=Held.Length-1;k>=0;k--)
                        if(Held[k]>0 || Inflow!=null && (Inflow[k]!=0 || Landed[k]>0))Include(k);
                }
                // Goods landing within a week stand in for the old routes' pace.
                int week=Scalar.Integer(w.State["week"]);
                void Coming(int nation,int dst,int good,double quantity,int arrival)
                {
                    if(dst<0 || arrival>week+1)return;
                    int key=nation*area+dst*width+good;
                    Plan.TryGetValue(key,out double amount);
                    Plan[key]=amount+quantity;
                }
                foreach(var lot in trade["lots"])
                    Coming(Scalar.Integer(lot["nation"]),Scalar.Integer(lot["dst"]),Scalar.Integer(lot["good"]),
                        Scalar.Real(lot["qty"]),Scalar.Integer(lot["arrive"]));
                if(w.Dispatched!=null)foreach(var lot in w.Dispatched)
                    Coming(lot.Nation,lot.Destination,lot.Good,lot.Quantity,lot.Arrival);
                var list=ShipmentList.Get(w);
                FirstRoute=list.First;
                NextRoute=list.Next??System.Array.Empty<int>();
                if (Inflow != null && Sold != null)
                    foreach (int k in Plan.Keys)
                        if (!(Sold[k] >= 0)) Include(k);
            }
        }

        internal static Orders OrdersFor(NativeWorld w,JObject scratch)
        {
            var orders=scratch.Annotation<Orders>();
            if (orders==null) scratch.AddAnnotation(orders=new Orders(w) { Worth=scratch.Annotation<TradeModel.Values>()?.Worth });
            return orders;
        }

        public static void PostSells(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => PostSells(OrdersFor(w,scratch),book);

        internal static void PostSells(Orders orders,OrderBook book)
        {
            int first = orders.FirstSeller[book.State * orders.Goods + book.Item];
            if (first == 0) return;
            var sellers=orders.Sellers;
            var plan = orders.Plan;
            var held = orders.Held;
            var inflow = orders.Inflow;
            var landed = orders.Landed;
            var sold = orders.Sold;
            int area = orders.Stride;
            for(int i=first;i!=0;i=sellers[i].Next)
            {
                int k=sellers[i].Key;
                double normal = -1;
                if (inflow != null)
                {
                    plan.TryGetValue(k, out double scheduled);
                    double flow=inflow[k], arrived=landed[k];
                    double amount = Math.Max(flow, scheduled);
                    if (amount > 0) normal = amount;
                    if (arrived > 0 || flow > 0)
                    {
                        flow += (arrived - flow) / 13;
                        inflow[k]=flow;
                        landed[k] = 0;
                    }
                    if (flow < 1e-12) inflow[k] = 0;
                }
                double sales = normal;
                if (sold != null)
                {
                    double average=sold[k];
                    if (!(average >= 0) && normal >= 0) sold[k] = average = normal;
                    if (average >= 0) sales = average;
                }
                double stock=held[k];
                if (stock > 0) book.AddSell(Holder.Trader, k / area, stock, -3, sales, 0, 0, normal);
            }
        }

        internal static void NoteSold(Orders orders, int id, int state, int good, double got)
        {
            var sold = orders.Sold;
            if (sold == null) return;
            int k = id * orders.Stride + state * orders.Goods + good;
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
        }

        public static void NoteSold(NativeWorld w, int id, int state, int good, double got)
        {
            var sold = w.TradeValues(w.State["trade"]["soldAvg"]);
            if (sold == null) return;
            int k = id * Area(w) + state * Width(w) + good;
            sold[k] = sold[k] >= 0 ? sold[k] + (got - sold[k]) / 13 : got;
        }

        internal static void TakeHeld(Orders orders, double[] stock, int id, int state, int good, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * orders.Goods + good, j = id * orders.Stride + i;
            var held = orders.Held;
            double left = held[j] - qty;
            if (left < -1e-9 * Math.Max(1, qty)) throw new InvalidOperationException("Trader stock underflow");
            held[j] = Math.Max(0, left);
            stock[i] -= qty;
        }

        public static void TakeHeld(NativeWorld w, int id, int state, int good, double qty)
        {
            if (!(qty > 0)) return;
            int i = state * Width(w) + good, j = id * Area(w) + i;
            var held = w.TradeValues(w.State["trade"]["held"]);
            double left = held[j] - qty;
            if (left < -1e-9 * Math.Max(1, qty)) throw new InvalidOperationException("Trader stock underflow");
            held[j] = Math.Max(0, left);
            Values(w, w.State["stocks"]["qty"])[i] -= qty;
        }

        static double Destination(NativeWorld w, Orders orders, int dst, int g)
        {
            if (dst >= 0)
            {
                if(orders.Worth!=null)return orders.Worth[dst*orders.Goods+g];
                // Read the live price at posting time, even for repeated destinations.
                var prices=orders.Prices;
                if(prices==null)
                {
                    prices=Values(w,w.State["markets"]["pe"]);
                    if(w.LiveAccounts)orders.Prices=prices;
                }
                return prices[dst*orders.Goods+g];
            }
            int region = -1 - dst, i = region * orders.Goods + g;
            var continent = w.State["continent"];
            if (!(continent["overseas"] is JObject o) || w.Column<sbyte>(o["side"])[i] != 1) return 0;
            var bullion = continent["bullion"] as JObject;
            double initial = Scalar.OptionalReal(bullion?["goldStock0"]) ?? 0, current = Scalar.OptionalReal(bullion?["goldStock"]) ?? 0;
            double normal = Values(w, o["normalPurse"])[region] * (initial > 0 && current > 0 ? current / initial : 1);
            if (normal > 0 && Values(w, o["purse"])[region] / normal < .2) return 0;
            return Values(w, o["price"])[i];
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => PostBuys(w,OrdersFor(w,scratch),book);

        internal static void PostBuys(NativeWorld w,Orders orders,OrderBook book)
        {
            int first=orders.FirstRoute[book.State*orders.Goods+book.Item];
            if(first==0)return;
            var list=ShipmentList.Get(w);
            for(int i=first-1;i>=0;i=orders.NextRoute[i]-1)
            {
                ref var s=ref list.Rows[i];
                if (!(s.Order > 0)) continue;
                double offer = (Destination(w, orders, s.Dst, book.Item) - s.Fixed) / s.Conv;
                if (offer > 0) book.AddBuy(Holder.Trader, s.Nation, s.Order, offer, BuyerClass.Trader, tag: i);
            }
        }

        internal sealed class Purchases
        {
            internal readonly ShipmentList Shipments;
            internal readonly int[] Nation;
            internal readonly double[] Par,Spent;
            internal double[] Stocks;
            internal int Width;
            internal Purchases(NativeWorld w,JObject scratch)
            {
                Shipments=ShipmentList.Get(w);
                Nation=w.Column<int>(w.State["states"]["nation"]);
                Par=Values(w,w.State["nations"]["par"]);
                var spent=scratch["tradeSpent"]??=w.AddColumn(new double[Scalar.Integer(w.State["dims"]["nNations"])]);
                Spent=Values(w,spent);
            }
        }

        internal static Purchases PurchasesFor(NativeWorld w,JObject scratch)
        {
            var data=w.LiveAccounts?scratch.Annotation<Purchases>():null;
            if(data!=null)return data;
            data=new Purchases(w,scratch);
            if(w.LiveAccounts)scratch.AddAnnotation(data);
            return data;
        }

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int tag, double qty,
            double units, double cost, int state)
        {
            NoteBuy(w,PurchasesFor(w,scratch),id,tag,units,cost);
        }

        internal static void NoteBuy(NativeWorld w,Purchases data,int id,int tag,
            double units,double cost)
        {
            ref var s=ref data.Shipments.Rows[tag];
            int state=s.Src;
            int good=s.Good;
            s.Bought+=units;
            if(data.Stocks==null)
            {
                data.Stocks=Values(w,w.State["stocks"]["qty"]);
                data.Width=Width(w);
            }
            data.Stocks[state*data.Width+good]+=units;
            NoteSpent(data,id,state,cost);
        }

        static void NoteSpent(Purchases data,int id,int state,double cost)
        {
            int from=data.Nation[state];
            data.Spent[id]+=cost*(from==id || data.Par==null ? 1 : data.Par[from]/data.Par[id]);
        }
    }
}
