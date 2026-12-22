using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The three ordered shipment checks of core/trade/checks.js and overseas.js.
    public sealed class ShipmentLedger
    {
        double[] openingPool, openingInbound;

        internal struct Shipment
        {
            internal int Nation,Good,Source,Destination,Arrival;
            internal string Route;
            internal double Quantity,Cost;
            internal JObject Export()=>new JObject { ["route"]=Route, ["nation"]=Nation, ["good"]=Good,
                ["src"]=Source, ["dst"]=Destination, ["qty"]=Quantity, ["arrive"]=Arrival, ["unitCost"]=Cost };
        }

        internal sealed class Columns
        {
            internal double[] Pool, Inbound, Refill, Bought, Sent, Sold;
            internal double[] Transit, Incoming, Outgoing, Scratch;
            internal JArray Lots;
            internal System.Collections.Generic.List<Shipment> Dispatched;
        }

        static double[] Dense(JToken data)
        {
            byte[] bytes = (byte[])data;
            var values = new double[bytes.Length / sizeof(double)];
            Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
            return values;
        }

        static double[] Grid(JToken grid)
        {
            if (!(grid is JObject column)) return Array.Empty<double>();
            if (column["dense"] != null) return Dense(column["dense"]);
            var values = new double[(int)column["length"]];
            var bytes = (byte[])column["sparse"];
            using var reader = new BinaryReader(new MemoryStream(bytes));
            while (reader.BaseStream.Position < bytes.Length)
            {
                int i = reader.ReadInt32();
                values[i] = reader.ReadDouble();
            }
            return values;
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.AggressiveInlining)]
        static bool Near(double a, double b)
        {
            double delta=Math.Abs(a-b);
            return delta<=1e-6 || delta<=1e-6*Math.Max(1,Math.Max(Math.Abs(a),Math.Abs(b)));
        }

        static JObject Break(string check, int week, double expected, double actual, string holder) =>
            new JObject {
                ["check"] = check, ["week"] = week, ["expected"] = expected,
                ["actual"] = actual, ["holder"] = holder
            };

        public void Begin(JToken packet, GameTables tables)
        {
            if (packet.Annotation<Columns>() is Columns live)
            {
                openingPool=(double[])live.Pool?.Clone();
                openingInbound=(double[])live.Inbound?.Clone();
                return;
            }
            var overseas = packet["overseas"] as JObject;
            openingPool = overseas == null ? null : Dense(overseas["pool"]);
            openingInbound = overseas == null ? null : Dense(overseas["inbound"]);
        }

        public JArray End(JToken packet, GameTables tables)
        {
            int week = (int)packet["week"], goods = (int)packet["nGoods"], states = (int)packet["nStates"];
            var breaks = new JArray();
            string Good(int g) => "good:" + (string)tables["goods"][g]["id"];

            var live=packet.Annotation<Columns>();
            var want=live?.Scratch;
            if(want==null || want.Length!=states*goods)want=new double[states*goods];
            else Array.Clear(want,0,want.Length);
            if (live!=null)
            {
                if (live.Lots!=null) foreach (var lot in live.Lots)
                {
                    int destination=(int)lot["dst"];
                    long cell=(long)destination*goods+(int)lot["good"];
                    if (destination>=0 && cell>=0 && cell<want.Length) want[cell]+=(double)lot["qty"];
                }
                if(live.Dispatched!=null)foreach(var lot in live.Dispatched)
                {
                    long cell=(long)lot.Destination*goods+lot.Good;
                    if(lot.Destination>=0 && cell>=0 && cell<want.Length)want[cell]+=lot.Quantity;
                }
            }
            else
            {
                byte[] lots = (byte[])packet["lots"];
                using (var reader = new BinaryReader(new MemoryStream(lots)))
                {
                    while (reader.BaseStream.Position < lots.Length)
                    {
                        int destination = reader.ReadInt32(), good = reader.ReadInt32();
                        double quantity = reader.ReadDouble();
                        // Negative endpoints are overseas regions, never state stocks.
                        long cell = (long)destination * goods + good;
                        if (destination >= 0 && cell >= 0 && cell < want.Length) want[cell] += quantity;
                    }
                }
            }
            double[] have = live?.Transit ?? Grid(packet["inTransit"]);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.ShipmentLedgerChecks, have.Length);
            for (int i = 0; i < have.Length; i++)
                if (!Near(want[i], have[i]))
                    breaks.Add(Break("transit",week,want[i],have[i],
                        "state:" + (string)tables["states"][i / goods]["id"] + " " + Good(i % goods)));

            var overseas = packet["overseas"] as JObject;
            double[] incoming = live?.Incoming ?? Grid(packet["shippedIn"]), outgoing = live?.Outgoing ?? Grid(packet["shippedOut"]);
            int regions = overseas == null ? 0 : (int)overseas["regions"];
            var bought = overseas == null ? Array.Empty<double>() : live?.Bought ?? Dense(overseas["wkBought"]);
            var sent = overseas == null ? Array.Empty<double>() : live?.Sent ?? Dense(overseas["wkSent"]);
            for (int g = 0; g < goods; g++)
            {
                double land = 0, sea = 0;
                for (int s = 0; s < states; s++)
                {
                    int i = s * goods + g;
                    land += (i < incoming.Length ? incoming[i] : 0) - (i < outgoing.Length ? outgoing[i] : 0);
                }
                for (int r = 0; r < regions; r++)
                {
                    int i = r * goods + g;
                    sea += bought[i] - sent[i];
                }
                if (!Near(land,sea)) breaks.Add(Break("shipments",week,sea,land,Good(g)));
            }

            if (overseas == null || openingPool == null) return breaks;
            var pool = live?.Pool ?? Dense(overseas["pool"]);
            var inbound = live?.Inbound ?? Dense(overseas["inbound"]);
            var refill = live?.Refill ?? Dense(overseas["wkRefill"]);
            var sold = live?.Sold ?? Dense(overseas["wkSold"]);
            string RegionGood(int i)
            {
                int r = i / goods;
                string region = tables.Has("overseas_regions") && r < tables["overseas_regions"].Count
                    ? (string)tables["overseas_regions"][r]["id"] : "#";
                return "region:" + region + " " + Good(i % goods);
            }
            for (int i = 0; i < pool.Length; i++)
            {
                double expectedPool = openingPool[i] + refill[i] - bought[i];
                if (!Near(expectedPool,pool[i]))
                    breaks.Add(Break("overseas-goods",week,expectedPool,pool[i],RegionGood(i) + " pool"));
                double expectedInbound = openingInbound[i] + sent[i] - sold[i];
                if (!Near(expectedInbound,inbound[i]))
                    breaks.Add(Break("overseas-goods",week,expectedInbound,inbound[i],RegionGood(i) + " inbound"));
            }
            return breaks;
        }
    }
}
