using System;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Fixed geography and goods classes of one map, shared by every week.
    internal sealed class TradeMap
    {
        // Local goods never travel. Self-propelled goods travel without bulk.
        internal const int Bulk=0,General=1,Fine=2,Local=3,Self=4;

        static readonly ConditionalWeakTable<GameTables,Lazy<TradeMap>> maps=new();
        internal static TradeMap For(GameTables tables) =>
            maps.GetValue(tables,t=>new Lazy<TradeMap>(()=>new TradeMap(t))).Value;

        readonly (int From,int To)[] legs;
        readonly int[][] connected;
        readonly int[] classes,zones;
        readonly double[] bulk;
        readonly double[,] sailing;

        internal (int From,int To) Leg(int index) => legs[index];
        internal int[] Connected(int state) => connected[state];
        internal int ClassAt(int good) => classes[good];
        internal double BulkAt(int good) => bulk[good];
        internal double SeaHopWeeks(int a,int b) =>
            sailing==null || a<0 || b<0 || zones[a]<0 || zones[b]<0 ? 1 : sailing[zones[a],zones[b]];

        static double? Number(JToken token) => token?.Type==JTokenType.Integer || token?.Type==JTokenType.Float ?
            (double?)token : null;

        internal static int BulkClassOf(JObject good)
        {
            switch ((string)good["bulkClass"])
            {
                case "bulk": return Bulk;
                case "general": return General;
                case "fine": return Fine;
                case "local": return Local;
                case "self": return Self;
            }
            string kind=(string)good["kind"],id=(string)good["id"];
            if((bool?)good["local"]==true || kind=="freight" || kind=="service")return Local;
            if(id=="clippers" || id=="steamers")return Self;
            if(!(Number(good["bulk"]) is double size))return Local;
            return size>=.8 ? Bulk : size<=.1 ? Fine : General;
        }

        TradeMap(GameTables tables)
        {
            var states=tables.Has("states") ? tables["states"] : null;
            legs=tables.Rows("legs").Select(row =>
            {
                int from=states.IndexOf((string)row["from"]),to=states.IndexOf((string)row["to"]);
                if(from<0 || to<0)throw new ArgumentException("Unknown state on leg "+row["id"]);
                return (from,to);
            }).ToArray();
            // Incident legs in table order. A self-loop is a single option.
            connected=new int[states?.Count??0][];
            var counts=new int[connected.Length];
            foreach(var (a,b) in legs)
            {
                counts[a]++;
                if(b!=a)counts[b]++;
            }
            for(int s=0;s<counts.Length;s++)connected[s]=new int[counts[s]];
            for(int i=legs.Length-1;i>=0;i--)
            {
                var (a,b)=legs[i];
                connected[a][--counts[a]]=i;
                if(b!=a)connected[b][--counts[b]]=i;
            }
            classes=tables.Rows("goods").Select(BulkClassOf).ToArray();
            bulk=tables.Rows("goods").Select((r,i)=>classes[i]>=Local ? 0 : (double)r["bulk"]).ToArray();
            if(!tables.Has("sea_zones") || !tables.Has("sea_legs"))return;
            var seas=tables["sea_zones"];
            zones=tables.Rows("states").Select(r=>Number(r["seaZone"]) is double n ?
                (int)n : seas.IndexOf((string)r["seaZone"]??"")).ToArray();
            sailing=new double[seas.Count,seas.Count];
            foreach(var x in tables.Rows("sea_legs"))
            {
                int a=seas.IndexOf((string)x["from"]),b=seas.IndexOf((string)x["to"]);
                sailing[a,b]=sailing[b,a]=(double)x["sailWeeks"];
            }
        }
    }
}
