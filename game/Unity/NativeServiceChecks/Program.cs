using System;
using System.Linq;
using System.IO;
using System.IO.Compression;
using Ledger.Simulation.Markets;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Isolate the service stage from producer and payment adapters. The same
    // fixed offers and funded sites are passed to the browser by check.mjs.
    public static partial class NativeServices
    {
        static class NativePosting
        {
            public sealed class Week
            {
                public NativeWorld World;
                public Week Plan => this;
                public JArray[] ServiceSellers,ServiceBuyers;
            }
            public static Week Active(NativeWorld w,JArray r,JObject a)
            {
                int cells=w.Column(w.State["services"]["price"]).Length;
                var present=Enumerable.Repeat(new JArray(1),cells).ToArray();
                return new Week { World=w,ServiceSellers=present,ServiceBuyers=present };
            }
            public static void PostServiceSells(Week week,OrderBook b,int s,int k) =>
                PostServiceSells(week.World,null,null,b,s,k);
            public static void PostBuys(Week week,OrderBook b,int s,int k,bool service) =>
                PostBuys(week.World,null,null,b,s,k,service);
            public static void PostServiceSells(NativeWorld w,JArray r,JObject a,OrderBook b,int s,int k)
            {
                if (s % 3 != 1) b.AddSell(Holder.Building,0,3+s%4);
            }
            public static void PostBuys(NativeWorld w,JArray r,JObject a,OrderBook b,int s,int k,bool service)
            {
                if (k != ServiceOf(w) && s % 3 != 2)
                    b.AddBuy(Holder.Building,0,.5,s % 3 == 0 ? 100000 : 0,BuyerClass.Building);
            }
        }
        static class NativeHouseholds
        {
            public static void PostServiceBuys(NativeWorld w,JArray r,JObject a,OrderBook b,int s,int k) {}
            public sealed class Orders {}
            public static Orders OrdersFor(NativeWorld w,JObject a) => new Orders();
            public static void Post(NativeWorld w,Orders orders,OrderBook b,int s,int k,bool service) {}
        }
        static class NativeTraders
        {
            public static void PostFreightBuys(NativeWorld w,JArray r,JObject a,OrderBook b,int s,int k) {}
            public sealed class FreightOrders {}
            public static void PostFreightBuys(NativeWorld w,OrderBook b,FreightOrders freight,double[] prices,int cell) {}
        }
        static class NativeFinance
        {
            public struct DrawLookup {}
            public static double Draw(NativeWorld w,JArray r,JObject a,int i,double amount,ref DrawLookup lookup) => throw new Exception("Funded fixture");
        }
        static class NativeOrderTally
        {
            public static Action<OrderBook> ForPlayer(NativeWorld w,int player) => book =>
            {
                if(w.Column<int>(w.State["states"]["nation"])[book.State]!=player)
                    throw new Exception("Tally includes a foreign order");
            };
        }
        static class NativeClearing
        {
            public static global::Ledger.Simulation.NativeClearing.Workspace Buffers(NativeWorld w,JObject scratch) =>
                global::Ledger.Simulation.NativeClearing.Buffers(w,scratch);
            public static RationPolicy Policy(NativeWorld w,JArray r,JObject a,OrderBook b) =>
                global::Ledger.Simulation.NativeClearing.Policy(w,r,a,b);
            public static void SettleBook(NativeWorld w,JArray r,JObject a,OrderBook b,double price)
            {
                if(b.Item!=ServiceOf(w))
                {
                    if(!b.IsService || !b.OfferAtPrice.HasValue)throw new Exception("Expected cleared uniform service");
                    a["books"]=((int?)a["books"]??0)+1;
                }
                foreach (var buyer in b.Buyers)
                    if (buyer.Type == Holder.Site && buyer.Got > 0) NoteSiteService(w,r,a,buyer.Id,buyer.Got);
            }
        }
        public static void Main(string[] args)
        {
            foreach(double speed in new[]{.05,.10,.20})
            {
                // Independent supply schedule S=10P, demand=100. The unique
                // equilibrium is 10 before and after the eight-week shock.
                double price=8;
                for(int week=0;week<164;week++)
                {
                    double offer=price*(week>=104 && week<112 ? 5 : 10);
                    double next=FreightRates.Step(price,offer,100,2.5,17.5,speed);
                    if((week>=78 && week<104 || week>=151) &&
                       (Math.Abs(next-10)>.5 || Math.Abs(next-price)>.02*price))
                        throw new Exception("Carrier price recovery");
                    price=next;
                }
            }
            if(FreightRates.Step(10,0,0,7,17.5)!=10 || FreightRates.Step(10,20,0,7,17.5)!=9 ||
               FreightRates.Step(10,0,1,7,17.5)!=11 || FreightRates.Step(17,0,1,7,17.5)!=17.5)
                throw new Exception("Idle, missing or capped service");
            var empty=new OrderBook();
            empty.Reset(0,0,true);
            empty.ClearUniform(10,new PriceCurve(.2,4,true),default,bookedPrice:10);
            var scarce=new FreightRates.Schedule(empty,7,17.5);
            scarce.Extra.Add((5,10.25));
            if(Math.Abs(scarce.Next(5)-10.25)>1e-10)throw new Exception("Marginal freight limit");
            var spare=new OrderBook();
            spare.Reset(0,0,true);
            spare.AddSell(Holder.Building,0,5,sales:0);
            spare.ClearUniform(10,new PriceCurve(.2,4,true),default,bookedPrice:10);
            var late=new FreightRates.Schedule(spare,7,17.5);
            late.Extra.Add((10,12));
            if(Math.Abs(late.Next(10)-10.5)>1e-10)throw new Exception("Residual demand exceeds opening spare");
            string directory = args[0];
            foreach (var map in args.Skip(1))
            {
                using var file = File.OpenRead(Path.Combine(directory,map+".opening.gz"));
                using var zip = new GZipStream(file,CompressionMode.Decompress);
                using var reader = new StreamReader(zip);
                var w = new NativeWorld(new SaveEnvelope(reader.ReadToEnd()),NativeData.Load(directory,map));
                var scratch = new JObject();
                var reasons = new JArray();
                w.State["sites"] = JArray.Parse(Console.ReadLine());
                MonthEnd(w,reasons,scratch);
                Run(w,reasons,scratch);
                var sv = (JObject)w.State["services"];
                int ordinary = Names(NativeData.Tables(w.Data)).Count(id => id != "construction");
                if ((int)scratch["books"] != ordinary*(int)w.State["dims"]["nStates"]) throw new Exception("Service book count mismatch");
                var result = new JObject();
                foreach (string field in new[]{"price","base","pe","lastPrice","band","floor","sellOrd","demand","supply","sold","fill"})
                    result[field] = JArray.FromObject(w.Column(sv[field]));
                result["sites"] = w.State["sites"];
                result["reasons"] = reasons;
                Console.WriteLine(result.ToString(Formatting.None));
            }
        }
    }
}
