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
            public sealed class FreightOrders : ITiedServiceOrders
            {
                public struct Ready {}
                public Ready[] PrepareServices(NativeWorld w) => null;
                public double AddTo(double prefix) => throw new Exception("Unexpected freight sum in isolated service fixture");
                public bool TryCompact(NativeWorld w,OrderBook book,int key,double bid) =>
                    throw new Exception("Unexpected compact freight in isolated service fixture");
                public (double Got,double Min,double Max) Allocate(double supply,double demand) =>
                    throw new Exception("Unexpected freight ration in isolated service fixture");
                public IDisposable BeginReceipts(NativeWorld w) => null;
                public void PostPrepared(OrderBook b,Ready[] rows,double[] prices,int cell) =>
                    throw new Exception("Unexpected freight in isolated service fixture");
            }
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
            public static RationPolicy Policy(NativeWorld w,JArray r,JObject a,OrderBook b) => new RationPolicy();
            public static void SettleFreight(NativeWorld w,JArray r,JObject a,OrderBook b,NativeTraders.FreightOrders freight) =>
                throw new Exception("Unexpected freight settlement in isolated service fixture");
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
