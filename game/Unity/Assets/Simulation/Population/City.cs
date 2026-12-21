using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class City
    {
        static readonly ConditionalWeakTable<GameTables, City> Cache = new ConditionalWeakTable<GameTables, City>();
        static readonly string[] SlumOrder = { "hands", "operatives", "bookkeepers", "bureaucrats", "clergymen",
            "merchants", "mechanics", "officers", "professionals", "proprietors" };
        readonly GameTables tables;
        readonly Recipes recipes;
        readonly int[] order;
        readonly bool[] urban;
        readonly double[] beds;
        readonly int servants, lodging, professions;

        City(GameTables tables)
        {
            this.tables = tables;
            recipes = Recipes.Shared(tables);
            lodging = recipes.ServiceIndex("lodging");
            var ids = tables.Rows("professions").Select(x => (string)x["id"]).ToArray();
            professions = Math.Max(1, ids.Length);
            servants = Array.IndexOf(ids, "servants");
            order = SlumOrder.Select(id => Array.IndexOf(ids, id)).Where(p => p >= 0).ToArray();
            urban = new bool[professions];
            foreach (int p in order) urban[p] = true;
            beds = new double[professions];
            for (int p = 0; p < ids.Length; p++)
                beds[p] = ids[p] switch
                {
                    "merchants" or "professionals" => .04, "proprietors" => 1d / 6, "gentry" => .25, _ => 0
                };
        }

        public static JObject Run(JObject packet, GameTables tables) =>
            Cache.GetValue(tables, t => new City(t)).Update(packet);

        static byte[] Encode(double[] values)
        {
            var bytes = new byte[values.Length * 8];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }

        double[] Places(JObject packet, int states)
        {
            var places = new double[states];
            if (lodging < 0) return places;
            var types = packet["types"].Cast<JObject>().Select(recipes.ForBuilding).ToArray();
            using var stream = new MemoryStream((byte[])packet["buildings"]);
            using var reader = new BinaryReader(stream);
            while (stream.Position < stream.Length)
            {
                var recipe = types[reader.ReadInt32()];
                int state = reader.ReadInt32();
                double capacity = reader.ReadDouble();
                foreach (var output in recipe.Outputs)
                    if (output.IsService && output.Index == lodging)
                        places[state] += capacity * output.PerCapacity * 52 / 12;
            }
            return places;
        }

        JObject Update(JObject packet)
        {
            double[] Read(string key)
            {
                var bytes = (byte[])packet[key];
                var result = new double[bytes.Length / 8];
                Buffer.BlockCopy(bytes, 0, result, 0, bytes.Length);
                return result;
            }
            int states = (int)packet["states"];
            double mf = (double)packet["mf"], weeks = (double)packet["weeks"];
            var people = Read("people");
            var fed = Read("fed");
            var traffic = Read("traffic");
            var lodgingSales = Read("lodged");
            var rent = Read("rent");
            var prices = lodging >= 0 ? Read("prices") : new double[states];
            var places = Places(packet, states);
            var values=Calculate(states,mf,weeks,people,fed,traffic,lodgingSales,rent,prices,places,
                (bool)packet["first"],packet["owners"].ToObject<int[]>(),packet["housing"].ToObject<int[]>(),packet["pins"]);
            var result=new JObject();
            foreach(var pair in values)result[pair.Key]=Encode(pair.Value);
            return result;
        }

        internal static City For(GameTables tables)=>Cache.GetValue(tables,t=>new City(t));

        internal Dictionary<string,double[]> Calculate(int states,double mf,double weeks,double[] people,
            double[] fed,double[] traffic,double[] lodgingSales,double[] rent,double[] prices,double[] places,
            bool first,int[] owners,int[] housing,JToken pins,NativePopulation.MonthBuffers buffers=null,double[] smoke=null)
        {
            buffers??=new NativePopulation.MonthBuffers();
            static double[] Clear(ref double[] data,int size)
            {
                var result=NativePopulation.MonthBuffers.Size(ref data,size);
                Array.Clear(result,0,size);
                return result;
            }
            int groups=states*professions;
            var city = Clear(ref buffers.City,groups);
            var slum = Clear(ref buffers.Slum,groups);
            var crowd = Clear(ref buffers.Crowd,states);
            var pressure = Clear(ref buffers.Pressure,states);
            var caps = Clear(ref buffers.Caps,states);
            var svCity = new double[states];
            var pc = new double[states];
            var pr = new double[states];
            var ps = new double[states];
            var cityShare = new double[states];
            var heads = new double[professions];
            double mean = 0;
            for (int s = 0; s < states; s++) mean += traffic[s];
            mean /= states;

            for (int s = 0; s < states; s++)
            {
                double? Pin(string key)
                {
                    if (!(pins?[key] is JObject values)) return null;
                    return (double?)(values[(string)tables["states"][s]["id"]] ?? values["*"]);
                }
                int offset = s * professions;
                double urbanBeds = 0, allBeds = 0, population = 0;
                for (int p = 0; p < professions; p++)
                {
                    int i = (offset + p) * 3;
                    double count = heads[p] = people[i] + people[i + 1] + people[i + 2];
                    population += count;
                    if (beds[p] > 0)
                    {
                        allBeds += count * beds[p];
                        if (urban[p]) urbanBeds += count * beds[p];
                    }
                }
                // Servants contribute to the urban population in proportion to
                // their employers' urban beds. They do not pay their own rent.
                svCity[s] = allBeds > 0 ? urbanBeds / allBeds : 0;
                double fedWeight = 0;
                for (int p = 0; p < professions; p++)
                {
                    int g = offset + p;
                    double count = urban[p] ? heads[p] : p == servants ? svCity[s] * heads[p] : 0;
                    pc[s] += count;
                    fedWeight += count * fed[g];
                    city[g] = urban[p] ? heads[p] : 0;
                    pr[s] += city[g];
                }
                cityShare[s] = population > 0 ? pc[s] / population : 0;
                double? pinned = Pin("places"), housed = Pin("housed");
                bool active = lodging >= 0 || pinned.HasValue || housed.HasValue;
                places[s] = pinned ?? places[s];
                if (active)
                {
                    double occupied = housed ?? lodgingSales[s] / (.3 * (weeks > 0 ? weeks : 1) * 12 / 52);
                    double remaining = ps[s] = Math.Max(0, Math.Min(pr[s], pr[s] - occupied));
                    foreach (int p in order)
                    {
                        if (remaining <= 0) break;
                        int g = offset + p;
                        slum[g] = Math.Min(remaining, city[g]);
                        remaining -= slum[g];
                    }
                }
                crowd[s] = !active ? 1 : pr[s] > 0
                    ? Math.Min(4, .5 * (pr[s] + ps[s]) / Math.Max(places[s], .05 * pr[s])) : 0;
                double fedCity = pc[s] > 0 ? fedWeight / pc[s] : 1;
                double bonus = Math.Max(0, Math.Min(1, (fedCity - .8) / .2));
                double flow = Pin("traffic") ?? (mean > 0 ? 10 * Math.Min(2, traffic[s] / mean) : 0);
                pressure[s] = Pin("pressure") ?? Math.Max(0, Math.Min(100, 60 * crowd[s] * (1 - .5 * bonus) + flow + 10 * (population > 0 ? smoke?[s] ?? 0 : 0)));
                double price = Pin("rent") ?? prices[s];
                rent[s] = first ? price : rent[s] + (price - rent[s]) * mf / 60;
                int owner = owners[s];
                caps[s] = housing[owner] == 2 ? 1.2 * rent[s] : 0;
            }
            return new Dictionary<string,double[]>
            {
                ["city"] = city, ["slum"] = slum, ["places"] = places,
                ["crowd"] = crowd, ["pressure"] = pressure, ["rentAvg"] = rent, ["rentCap"] = caps,
                ["svCity"] = svCity, ["Pc"] = pc, ["Pr"] = pr, ["Ps"] = ps, ["cityShare"] = cityShare
            };
        }
    }
}
