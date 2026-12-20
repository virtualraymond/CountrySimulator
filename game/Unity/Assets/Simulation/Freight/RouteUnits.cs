using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One per map. Routes retain their own immutable path arrays until repathed.
    public sealed class RouteUnits
    {
        public const int Road = 0, River = 1, Canal = 2, Rail = 3, Coast = 4, Sea = 5;
        public const int Bulk = 0, General = 1, Fine = 2, Local = 3, Self = 4;

        public sealed class Voyage
        {
            public int Port;
            public int? Region;
            public double SailWeeks;
            public bool Steam;
        }

        public sealed class Route
        {
            public int Good;
            public int[] Legs = Array.Empty<int>(), Modes = Array.Empty<int>(), Dir = Array.Empty<int>(), LegMode;
            public double[] LegShare;
            public Voyage Sea;
            internal Steps Cached;

            public static Route FromJson(JObject row)
            {
                var sea = row["sea"] as JObject;
                return new Route {
                    Good = (int)row["good"], Legs = row["legs"].ToObject<int[]>(),
                    Dir = row["dir"].ToObject<int[]>(), Modes = row["modes"].ToObject<int[]>(),
                    LegMode = (row["legMode"] as JArray)?.ToObject<int[]>(),
                    LegShare = (row["legShare"] as JArray)?.ToObject<double[]>(),
                    Sea = sea == null ? null : new Voyage {
                        Port = (int)sea["port"], Region = (int?)sea["region"],
                        SailWeeks = (double)sea["sailWeeks"], Steam = (bool?)sea["steam"] == true
                    }
                };
            }
        }

        public sealed class Steps
        {
            public double[] Plan { get; private set; }
            public double[] Road { get; private set; }
            public int[] Start { get; private set; }
            public int[] Land { get; internal set; } = Array.Empty<int>();
            public int Count { get; internal set; }
            internal RouteUnits Graph;
            internal int[] Legs, Modes, Dir;
            internal int Good;
            internal Voyage Sea;
            internal bool Free;
            internal byte[] Steam;

            public Steps(int capacity = 0)
            {
                Plan = new double[capacity];
                Road = new double[capacity];
                Start = new int[capacity];
            }

            internal void Size(int count)
            {
                Count = count;
                if (Plan.Length >= count) return;
                Plan = new double[count];
                Road = new double[count];
                Start = new int[count];
            }
        }

        public readonly struct Leg
        {
            public readonly int From, To, River;
            public readonly double Length, Road, Rail;
            internal Leg(GameTables tables, JObject row)
            {
                var states = tables["states"];
                From = states.IndexOf((string)row["from"]);
                To = states.IndexOf((string)row["to"]);
                if (From < 0 || To < 0) throw new ArgumentException("Unknown state on leg " + row["id"]);
                Length = Number(row["length"]) ?? 1;
                var modes = row["modes"] as JArray;
                (Road, Rail) = Terrain(row);
                if (modes != null && !modes.Values<string>().Contains("rail")) Rail = double.NaN;
                int dir = (int?)row["riverDir"] ?? 0;
                if (modes != null || row["navigable"]?.Type == JTokenType.Boolean)
                {
                    bool navigable = modes != null ? modes.Values<string>().Contains("river") : (bool)row["navigable"];
                    River = !navigable ? 0 : dir == -1 ? -1 : 1;
                }
                else if (((string)row["river"] ?? "").IndexOf("(navigable)", StringComparison.OrdinalIgnoreCase) >= 0)
                    River = dir == 1 || dir == -1 ? dir : (string)states[From]["seaZone"] != null &&
                        (string)states[To]["seaZone"] == null ? -1 : 1;
                else River = 0;
            }
        }

        static double? Number(JToken token) => token?.Type == JTokenType.Integer || token?.Type == JTokenType.Float ?
            (double?)token : null;

        static (double, double) Terrain(JObject row)
        {
            string terrain = (string)row["terrain"] ?? "";
            if (Number(row["roadFactor"]) is double road)
            {
                bool barred = terrain.IndexOf("mountain", StringComparison.OrdinalIgnoreCase) >= 0 && (bool?)row["pass"] == false;
                return (road, barred ? double.NaN : (double?)row["railFactor"] ?? double.NaN);
            }
            if (Number(row["terrain"]) is double factor) return (factor, factor);
            return terrain switch {
                "Forest" => (1.3, 1.3), "Wetlands" => (1.8, 2), "Hills" => (1.5, 1.7),
                "Highlands" => (2.5, 3), "MountainPass" => (2.5, 3.5),
                "MountainNoPass" => (4, double.NaN), _ => (1, 1)
            };
        }

        public static int BulkClassOf(JObject good)
        {
            switch ((string)good["bulkClass"])
            {
                case "bulk": return Bulk;
                case "general": return General;
                case "fine": return Fine;
                case "local": return Local;
                case "self": return Self;
            }
            string kind = (string)good["kind"], id = (string)good["id"];
            if ((bool?)good["local"] == true || kind == "freight" || kind == "service") return Local;
            if (id == "clippers" || id == "steamers") return Self;
            if (!(Number(good["bulk"]) is double bulk)) return Local;
            return bulk >= .8 ? Bulk : bulk <= .1 ? Fine : General;
        }

        readonly Leg[] legs;
        readonly int[][] connected;
        internal int[] Connected(int state) => connected[state];
        readonly int[] classes, zones;
        readonly double[] bulk;
        readonly double[,] sailing;
        public Leg GetLeg(int index) => legs[index];
        public int ClassAt(int good) => classes[good];
        public double BulkAt(int good) => bulk[good];

        // Only static geography and good definitions are shared. All per-week
        // costs, closures, steam access and path searches stay on the caller.
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,Lazy<RouteUnits>> maps=new();
        internal static RouteUnits For(GameTables tables)=>
            maps.GetValue(tables,t=>new Lazy<RouteUnits>(()=>new RouteUnits(t,true))).Value;

        public RouteUnits(GameTables tables)
        {
            var map=For(tables);
            legs=map.legs; connected=map.connected; classes=map.classes; bulk=map.bulk; zones=map.zones; sailing=map.sailing;
        }

        RouteUnits(GameTables tables,bool build)
        {
            legs = tables.Rows("legs").Select(r => new Leg(tables, r)).ToArray();
            // Incident legs in table order. A self-loop is a single option.
            connected=new int[tables.Has("states")?tables["states"].Count:0][];
            var counts=new int[connected.Length];
            for(int i=0;i<legs.Length;i++)
            {
                int a=legs[i].From,b=legs[i].To;
                if((uint)a<(uint)counts.Length)counts[a]++;
                if(b!=a && (uint)b<(uint)counts.Length)counts[b]++;
            }
            for(int s=0;s<counts.Length;s++)connected[s]=new int[counts[s]];
            for(int i=legs.Length-1;i>=0;i--)
            {
                int a=legs[i].From,b=legs[i].To;
                if((uint)a<(uint)counts.Length)connected[a][--counts[a]]=i;
                if(b!=a && (uint)b<(uint)counts.Length)connected[b][--counts[b]]=i;
            }
            classes = tables.Rows("goods").Select(BulkClassOf).ToArray();
            bulk = tables.Rows("goods").Select((r, i) => classes[i] >= Local ? 0 : (double)r["bulk"]).ToArray();
            if (!tables.Has("sea_zones") || !tables.Has("sea_legs")) return;
            var z = tables["sea_zones"];
            zones = tables.Rows("states").Select(r => Number(r["seaZone"]) is double n ?
                (int)n : z.IndexOf((string)r["seaZone"] ?? "")).ToArray();
            sailing = new double[z.Count, z.Count];
            foreach (var x in tables.Rows("sea_legs"))
            {
                int a = z.IndexOf((string)x["from"]), b = z.IndexOf((string)x["to"]);
                sailing[a,b] = sailing[b,a] = (double)x["sailWeeks"];
            }
        }

        internal int SailingZone(int state) => sailing==null ? 0 : zones[state];

        public double SeaHopWeeks(int a, int b) =>
            sailing == null || a < 0 || b < 0 || zones[a] < 0 || zones[b] < 0 ? 1 : sailing[zones[a], zones[b]];

        public double LegUnits(int leg, int mode, int direction, double weight, int cls, bool steam = false, double sailWeeks = 1)
        {
            if (cls == Local) return double.PositiveInfinity;
            if (cls == Self) return 0;
            if (mode == Coast) return weight * (steam ? .010 : .015);
            if (mode == Sea) return weight * sailWeeks * (steam ? .0033 : .006);
            var l = legs[leg];
            double load = weight * l.Length;
            return mode switch {
                Road => load * l.Road * .100,
                River => load * l.Road * (l.River * direction > 0 ? .025 : .040),
                Canal => load * l.Road * .020,
                Rail => double.IsNaN(l.Rail) ? double.PositiveInfinity : load * l.Rail * .0125,
                _ => throw new ArgumentOutOfRangeException(nameof(mode))
            };
        }

        public double SeaUnitsOf(double weight, int cls, Voyage sea) => sea == null ? 0 :
            LegUnits(-1, Coast, 1, weight, cls, sea.Steam) + LegUnits(-1, Sea, 1, weight, cls, sea.Steam, sea.SailWeeks);
        public double SeaUnitsOf(int good, Voyage sea) => SeaUnitsOf(bulk[good], classes[good], sea);

        public int LegStart(Route r, int i)
        {
            if (r.Modes[i] == Coast) return r.Legs[i];
            if (r.Modes[i] == Sea) return r.Legs[i - 1];
            var leg = legs[r.Legs[i]];
            return r.Dir[i] > 0 ? leg.From : leg.To;
        }

        public int LagOf(Route r)
        {
            int road = 0, water = 0, rail = 0;
            double sail = r.Sea?.SailWeeks ?? 0;
            var modes = r.LegMode ?? r.Modes;
            for (int i = 0; i < r.Legs.Length; i++)
            {
                if (r.Modes[i] == Sea) sail += SeaHopWeeks(r.Legs[i - 1], r.Legs[i + 1]);
                if (i >= modes.Length) continue;
                switch (modes[i])
                {
                    case Road: road++; break;
                    case River: case Canal: water++; break;
                    case Rail: rail++; break;
                }
            }
            int weeks = sail > 0 ? (int)Math.Ceiling(r.Sea?.Steam == true ? sail / 2 : sail) : 0;
            return Math.Max(1, road + (water + 1) / 2 + (rail + 3) / 4 + weeks);
        }

        void Fill(Route r, byte[] steam, bool free, Steps result, bool candidate)
        {
            result.Size(r.Legs.Length);
            double weight = bulk[r.Good];
            int cls = classes[r.Good];
            for (int i = 0; i < result.Count; i++)
            {
                int mode = r.Modes[i], leg = r.Legs[i], start = LegStart(r, i);
                result.Start[i] = start;
                bool road = mode <= Rail && (!candidate || (!free && mode != Road && r.LegShare != null));
                result.Road[i] = !road ? double.NaN : free ? 0 : LegUnits(leg, Road, r.Dir[i], weight, cls);
                if (free) { result.Plan[i] = 0; continue; }
                byte port = mode >= Coast ? steam[start] : (byte)0;
                if (!candidate && mode >= Coast) result.Steam[i] = port;
                double weeks = mode == Sea ? SeaHopWeeks(r.Legs[i - 1], r.Legs[i + 1]) : 1;
                result.Plan[i] = LegUnits(leg, mode, r.Dir[i], weight, cls, port == 1, weeks);
            }
        }

        // A reusable buffer avoids per-candidate allocations during route search.
        public Steps StepUnitsNow(Route route, byte[] steam, bool free = false, Steps buffer = null)
        {
            var result = buffer ?? new Steps(route.Legs.Length);
            if (result.Graph != null) throw new ArgumentException("Cannot reuse a cached route as a candidate buffer");
            Fill(route, steam, free, result, true);
            return result;
        }

        public Steps UnitsOf(Route r, byte[] steam, bool free = false)
        {
            var u = r.Cached;
            if (u != null && u.Graph == this && u.Legs == r.Legs && u.Modes == r.Modes &&
                u.Dir == r.Dir && u.Good == r.Good && u.Sea == r.Sea && u.Free == free)
            {
                int i = 0;
                while (i < u.Count && (free || r.Modes[i] < Coast || u.Steam[i] == steam[u.Start[i]])) i++;
                if (i == u.Count) return u;
            }
            // Keep the land subset independent of the route's original legs.
            // Inland trips never consult steam flags in Fill or the cache check.
            int count=0;
            bool ports=false;
            for(int i=0;i<r.Legs.Length;i++)
            {
                if(r.Modes[i]<=Rail)count++;
                if(r.Modes[i]>=Coast)ports=true;
            }
            var land=count==0 ? Array.Empty<int>() : new int[count];
            if(count==r.Legs.Length)Array.Copy(r.Legs,land,count);
            else if(count>0)
                for(int i=0,j=0;i<r.Legs.Length;i++)if(r.Modes[i]<=Rail)land[j++]=r.Legs[i];
            u = new Steps(r.Legs.Length) {
                Graph = this, Legs = r.Legs, Modes = r.Modes, Dir = r.Dir, Good = r.Good,
                Sea = r.Sea, Free = free, Steam = ports && !free ? new byte[r.Legs.Length] : Array.Empty<byte>(),
                Land = land
            };
            Fill(r, steam, free, u, false);
            return r.Cached = u;
        }

        public static double StepUnits(Steps u, Route r, int index, int mode) =>
            mode == r.Modes[index] ? u.Plan[index] : u.Road[index];
    }
}
