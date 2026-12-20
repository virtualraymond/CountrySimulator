using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One state-by-good snapshot shared by route search and import allocation.
    public static class Inventory
    {
        const double RouteHorizon = 8;
        internal static readonly ConditionalWeakTable<GameTables, Catalog> Catalogs = new ConditionalWeakTable<GameTables, Catalog>();

        // levelLimit(tables,{type,state}) has no occupied-building subtraction.
        static bool HasRoom(GameTables tables, JObject limits, string type, JObject state)
        {
            if (tables.Find("buildings", type)?["output"]?.Type == JTokenType.String) return true;
            if (type == "port" || type == "shipyard") return (double?)state["harbour"] > 0;
            if (!(limits[type] is JArray limit) || (string)limit[0] == "none") return true;
            if (limit.Count > 2 && !(state["crops"]?.Values<string>().Contains((string)limit[2]) ?? false)) return false;
            string key = (string)limit[1];
            if ((string)limit[0] == "slot") return (double?)state["slots"]?[key] > 0;
            var deposit = state["deposits"]?.FirstOrDefault(d => (string)d["good"] == key);
            return (double?)deposit?["known"] > 0;
        }

        sealed class Maker
        {
            public int[] States, Goods, Needs;
            public string Principle;
            public int Minimum;

            public bool Open(int nation, int techCount, byte[] tech, JObject[] principles)
            {
                if (Principle != null)
                {
                    var bloc = nation >= 0 && nation < principles.Length ? principles[nation] : null;
                    if (((int?)bloc?[Principle] ?? 0) < Minimum) return false;
                }
                foreach (int id in Needs)
                {
                    int index = nation * techCount + id;
                    if (id < 0 || id >= techCount || index < 0 || index >= tech.Length || tech[index] != 1) return false;
                }
                return true;
            }
        }

        internal sealed class Catalog
        {
            internal readonly Recipes Recipes;
            internal readonly double[] Cover, Fertility;
            readonly int techCount,nationCount;
            readonly List<Maker> makers = new List<Maker>();

            internal Catalog(GameTables t, JObject limits)
            {
                Recipes = global::Ledger.Simulation.Recipes.Shared(t);
                nationCount=t.Has("nations")?t["nations"].Count:0;
                Cover = t.Rows("goods").Select(g => PriceCurve.ForGood((string)g["id"], (string)g["spoil"],
                    (double?)g["spoilWeek"] ?? 0, (double?)g["cover"] ?? 0).Cover).ToArray();
                Fertility = t.Rows("states").Select(s => (double?)s["farmYield"] ?? (double?)s["fertility"] ?? 1).ToArray();
                var room = new Dictionary<string, int[]>();
                bool research = t.Has("techs");
                techCount = research ? t["techs"].Count : 0;
                foreach (var recipe in Recipes.All)
                {
                    var goods = recipe.Outputs.Where(o => !o.IsService && o.PerCapacity > 0).Select(o => o.Index).ToArray();
                    if (goods.Length == 0) continue;
                    var method = t.Find("methods", recipe.Id);
                    if (t.Has("methods") && method == null) continue;
                    if (research && (bool?)method?["openTech"] == true) continue;
                    if (!room.TryGetValue(recipe.Type, out var states))
                    {
                        states = Enumerable.Range(0, Fertility.Length).Where(s =>
                            HasRoom(t, limits, recipe.Type, t["states"][s])).ToArray();
                        room.Add(recipe.Type, states);
                    }
                    var needs = Array.Empty<int>();
                    if (research && (bool?)method?["start"] != true && method?["needs"] is JArray ids)
                        needs = ids.Select(id => id.Type == JTokenType.Integer ? (int)id : t["techs"].IndexOf((string)id)).ToArray();
                    var principle = method?["principle"] as JObject;
                    makers.Add(new Maker { States = states, Goods = goods, Needs = needs,
                        Principle = (string)principle?["group"], Minimum = (int?)principle?["level"] ?? 0 });
                }
            }

            internal byte[] MakerStates(int[] nations, byte[] tech, JObject[] principles,byte[] result=null)
            {
                int size=nations.Length*Cover.Length;
                if(result==null || result.Length!=size)result=new byte[size];
                else Array.Clear(result,0,size);
                var open=new sbyte[nationCount];
                foreach (var maker in makers)
                {
                    Array.Clear(open,0,open.Length);
                    foreach (int s in maker.States)
                    {
                        int nation = nations[s];
                        bool available;
                        if((uint)nation>=(uint)open.Length) available=maker.Open(nation,techCount,tech,principles);
                        else
                        {
                            if(open[nation]==0)open[nation]=maker.Open(nation,techCount,tech,principles)?(sbyte)1:(sbyte)-1;
                            available=open[nation]>0;
                        }
                        if (available) foreach (int g in maker.Goods) result[s * Cover.Length + g] = 1;
                    }
                }
                return result;
            }
        }

        public static JObject Compute(JObject packet, GameTables tables)
        {
            var catalog = Catalogs.GetValue(tables, t => new Catalog(t, (JObject)packet["limits"]));
            int states = catalog.Fertility.Length, goods = catalog.Cover.Length, cells = states * goods;
            bool includeIdle = (bool?)packet["includeIdle"] == true;
            var recipes = ((JArray)packet["types"]).Select(b => catalog.Recipes.ForBuilding((JObject)b)).ToArray();
            using var input = new BinaryReader(new MemoryStream(Convert.FromBase64String((string)packet["data"])));
            var nations = new int[states];
            bool hasYield = (bool)packet["fertility"];
            var fertility = hasYield ? new double[states] : catalog.Fertility;
            for (int s = 0; s < states; s++)
            {
                nations[s] = input.ReadInt16();
                if (hasYield) fertility[s] = input.ReadDouble();
            }
            var makers = catalog.MakerStates(nations, Convert.FromBase64String((string)packet["tech"]), packet["principles"]?.Select(p=>p as JObject).ToArray()??Array.Empty<JObject>());
            var flow = new double[cells];
            var exports = new double[cells];
            var seedWait = new double[cells];
            var mods = new double[cells];
            for (int i = 0; i < cells; i++)
            {
                int flags = input.ReadByte();
                if ((flags & 1) != 0) flow[i] = input.ReadDouble();
                if ((flags & 2) != 0) exports[i] = input.ReadDouble();
                if ((flags & 4) != 0) seedWait[i] = input.ReadDouble();
                mods[i] = (flags & 8) != 0 ? input.ReadDouble() : 1;
            }
            var shelf = new double[cells];
            var own = new double[cells];
            var idle = new double[cells];
            while (input.BaseStream.Position < input.BaseStream.Length)
            {
                int code = input.ReadByte(), index = input.ReadInt32();
                if (code == 0) shelf[index] += input.ReadDouble();
                else if (code == 1) own[index] += input.ReadDouble();
                else if (code == 2)
                {
                    var recipe = recipes[input.ReadInt32()];
                    double capacity = input.ReadDouble(), moth = input.ReadDouble(), share = input.ReadDouble();
                    if (moth > 0) capacity -= moth;
                    foreach (var output in recipe.Outputs)
                    {
                        if (output.IsService) continue;
                        int i = index * goods + output.Index;
                        double full = output.PerCapacity * capacity * mods[i];
                        if (recipe.YieldApplies) full *= fertility[index];
                        idle[i] += full * share;
                    }
                }
                else throw new InvalidDataException("Unknown inventory observation");
            }

            using var buffer = new MemoryStream();
            using var writer = new BinaryWriter(buffer);
            for (int i = 0; i < cells; i++)
            {
                double gap = flow[i] - seedWait[i] - own[i];
                double excess = Math.Max(0, shelf[i] - catalog.Cover[i % goods] * flow[i]) / RouteHorizon;
                double spare = excess + Math.Max(0, own[i] - Math.Max(0, flow[i] - exports[i])) + idle[i];
                int flags = (makers[i] != 0 ? 1 : 0) | (shelf[i] != 0 ? 2 : 0) | (own[i] != 0 ? 4 : 0) |
                    (spare != 0 ? 8 : 0) | (gap != 0 ? 16 : 0) | (includeIdle && idle[i] != 0 ? 32 : 0);
                writer.Write((byte)flags);
                if ((flags & 2) != 0) writer.Write(shelf[i]);
                if ((flags & 4) != 0) writer.Write(own[i]);
                if ((flags & 8) != 0) writer.Write(spare);
                if ((flags & 16) != 0) writer.Write(gap);
                if ((flags & 32) != 0) writer.Write(idle[i]);
            }
            return new JObject { ["cells"] = cells, ["includeIdle"] = includeIdle,
                ["data"] = Convert.ToBase64String(buffer.GetBuffer(), 0, (int)buffer.Length) };
        }
    }
}
