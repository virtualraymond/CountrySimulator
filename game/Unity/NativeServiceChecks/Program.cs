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
        }
        static class NativeTraders
        {
            public static void PostFreightBuys(NativeWorld w,JArray r,JObject a,OrderBook b,int s,int k) {}
        }
        static class NativeFinance
        {
            public static double Draw(NativeWorld w,JArray r,JObject a,int i,double amount) => throw new Exception("Funded fixture");
        }
        static class NativeOrderTally
        {
            public static void Observe(NativeWorld w,JObject scratch,OrderBook book)
            {
                if (!book.IsService || !book.OfferAtPrice.HasValue) throw new Exception("Expected cleared uniform service");
                scratch["books"] = ((int?)scratch["books"] ?? 0)+1;
            }
        }
        static class NativeClearing
        {
            public static RationPolicy Policy(NativeWorld w,JArray r,JObject a,OrderBook b) => new RationPolicy();
            public static void SettleBook(NativeWorld w,JArray r,JObject a,OrderBook b,double price)
            {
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
                if ((int)scratch["books"] != ordinary*(int)w.State["dims"]["nStates"]) throw new Exception("Order tally mismatch");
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
