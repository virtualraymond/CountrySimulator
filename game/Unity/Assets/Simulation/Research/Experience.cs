using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class Experience
    {
        static readonly ConditionalWeakTable<GameTables, Experience> Cache = new ConditionalWeakTable<GameTables, Experience>();
        const double Lag = 1.0 / 24, Full = 40, LoansPerLevel = 10000;

        sealed class Source
        {
            public readonly List<int> Types = new List<int>();
            public bool Steam, Bank;
        }

        sealed class Method
        {
            public int Type, Index, Level;
            public double Order;
            public string Principle;
            public readonly List<int> Needs = new List<int>();

            public bool Open(JObject principles, byte[] known, int offset, int count)
            {
                if (Principle != null && ((int?)principles?[Principle] ?? 0) < Level) return false;
                foreach (int t in Needs)
                    if (t < 0 || t >= count || offset + t >= known.Length || known[offset + t] != 1) return false;
                return true;
            }
        }

        readonly List<Method> methods = new List<Method>();
        readonly Source[] sources;
        readonly bool[] hasMethod;
        readonly int width, lab, professions;

        Experience(GameTables tables)
        {
            var types = tables.Has("buildings") ? tables["buildings"] : null;
            width = types?.Count ?? 0;
            lab = types?.IndexOf("research_laboratory") ?? -1;
            professions = Math.Max(1, tables.Has("professions") ? tables["professions"].Count : 0);
            hasMethod = new bool[width];
            var techs = tables.Has("techs") ? tables["techs"] : null;
            sources = new Source[techs?.Count ?? 0];
            if (techs == null) return;
            int index = -1;
            foreach (var row in tables.Rows("methods"))
            {
                index++;
                int type = types?.IndexOf((string)row["building"] ?? "") ?? -1;
                if (type < 0) continue;
                hasMethod[type] = true;
                if ((bool?)row["openTech"] == true || row["order"] == null) continue;
                var m = new Method { Type = type, Index = index, Order = (double)row["order"] };
                if (row["principle"] is JObject gate)
                {
                    m.Principle = (string)gate["group"];
                    m.Level = (int)gate["level"];
                }
                if ((bool?)row["start"] != true && row["needs"] is JArray needs)
                    foreach (var need in needs)
                        m.Needs.Add(need.Type == JTokenType.Integer ? (int)need : techs.IndexOf((string)need));
                methods.Add(m);
            }
            var tiers = new HashSet<string> { "I", "II", "III", "IV", "V", "VI" };
            for (int i = 0; i < sources.Length; i++)
            {
                var row = techs[i];
                if (!tiers.Contains((string)row["tier"])) continue;
                var source = sources[i] = new Source();
                string[] tokens = row["expFrom"] is JArray list ? list.ToObject<string[]>()
                    : ((string)row["expFrom"] ?? "").Split(',');
                foreach (var text in tokens)
                {
                    string token = text?.Trim();
                    if (string.IsNullOrEmpty(token) || token == "null" || token == "-" || token == "—") continue;
                    if (token == "any building on a steam method") { source.Steam = true; continue; }
                    if (token == "bank loans") { source.Bank = true; continue; }
                    if (types == null) continue;
                    int type = types.IndexOf(token);
                    if (type < 0) type = types.IndexOf(Regex.Replace(token, @"\s+", "_"));
                    if (type < 0)
                        for (int j = 0; j < width; j++)
                            if (string.Equals((string)types[j]["name"], token, StringComparison.OrdinalIgnoreCase))
                            { type = j; break; }
                    if (type >= 0 && !source.Types.Contains(type)) source.Types.Add(type);
                }
            }
        }

        static double[] Read(JObject packet, string key)
        {
            if ((packet[key] == null || packet[key].Type==JTokenType.Null)) return null;
            var bytes = (byte[])packet[key];
            var values = new double[bytes.Length / sizeof(double)];
            Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
            return values;
        }

        static byte[] Encode(double[] values)
        {
            var bytes = new byte[values.Length * sizeof(double)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }

        void Literacy(JObject packet, JObject result, int states)
        {
            var lit = Read(packet, "lit");
            if (lit == null) return;
            int stride = (int)packet["stride"];
            var heads = Read(packet, "heads");
            var group = Read(packet, "groupLit");
            var initial = Read(packet, "lit0");
            Literacy(states,stride,lit,heads,group,initial);
            result["lit"]=Encode(lit);
        }

        internal void Literacy(int states,int stride,double[] lit,double[] heads,double[] group,double[] initial)
        {
            for (int s = 0; s < states; s++)
            {
                double total = 0, readers = 0;
                for (int p = 0; p < professions; p++)
                {
                    int i = s * stride + p;
                    double weight = heads[i];
                    total += weight;
                    readers += weight * (group?[i] ?? (initial != null && s < initial.Length ? initial[s] : 0.30));
                }
                if (total > 0) lit[s] = readers / total;
            }
        }

        double[] Update(JObject packet, int states)
        {
            int nations = (int)packet["nations"], count = sources.Length;
            var values = Read(packet, "exp");
            if (count == 0) return values;
            var owners = packet["owners"].ToObject<int[]>();
            var known = (byte[])packet["tech"];
            var loans = Read(packet, "loans");
            var policies=new JObject[nations];
            for(int n=0;n<nations;n++)policies[n]=packet["principles"][n] as JObject;
            var buildings=new List<Plant>();
            using var stream=new MemoryStream((byte[])packet["buildings"],false);
            using var rows=new BinaryReader(stream);
            while(stream.Position<stream.Length)
                buildings.Add(new Plant { State=rows.ReadInt32(),Type=rows.ReadInt32(),Method=rows.ReadInt32(),
                    Size=rows.ReadDouble(),Powered=rows.ReadBoolean() });
            return Update(states,nations,owners,known,loans,policies,buildings,values);
        }

        internal struct Plant
        {
            internal int State,Type,Method;
            internal double Size;
            internal bool Powered;
        }

        internal static Experience For(GameTables tables)=>Cache.GetValue(tables,t=>new Experience(t));

        internal sealed class Workspace
        {
            internal readonly List<Plant> Plants=new List<Plant>();
            internal int[] Best,LabSlot;
            internal double[] Order,Capacity,Steam,Largest,LargestSteam;
            internal static T[] Reset<T>(ref T[] row,int size)
            {
                if(row==null || row.Length<size)row=new T[size];
                else Array.Clear(row,0,size);
                return row;
            }
        }

        internal double[] Update(int states,int nations,int[] owners,byte[] known,double[] loans,JObject[] policies,
            List<Plant> buildings,double[] values,Workspace scratch=null)
        {
            int count=sources.Length;
            if(count==0)return values;
            scratch??=new Workspace();
            var best=Workspace.Reset(ref scratch.Best,nations * width);
            var order=Workspace.Reset(ref scratch.Order,width);
            for (int n = 0; n < nations; n++)
            {
                var principles=policies[n];
                for (int t = 0; t < width; t++)
                {
                    best[n * width + t] = -1;
                    order[t] = double.NegativeInfinity;
                }
                foreach (var m in methods)
                    if (m.Order > order[m.Type] && m.Open(principles, known, n * count, count))
                    {
                        order[m.Type] = m.Order;
                        best[n * width + m.Type] = m.Index;
                    }
            }

            var capacity=Workspace.Reset(ref scratch.Capacity,nations * width);
            var steam=Workspace.Reset(ref scratch.Steam,nations);
            // Discover every lab before processing plants, then reduce lab slots in state order.
            var labSlot=Workspace.Reset(ref scratch.LabSlot,states);
            int labCount=0;
            foreach(var plant in buildings)
                if(plant.Type==lab && plant.Size>0 && (uint)owners[plant.State]<(uint)nations && labSlot[plant.State]==0)
                    labSlot[plant.State]=++labCount;
            var largest=Workspace.Reset(ref scratch.Largest,labCount * width);
            var largestSteam=Workspace.Reset(ref scratch.LargestSteam,labCount);
            foreach(var building in buildings)
            {
                int s=building.State,type=building.Type,method=building.Method;
                double size=building.Size;
                bool powered=building.Powered;
                int n = owners[s];
                if (n < 0 || n >= nations) continue;
                int slotIndex=labSlot[s]-1;
                int cell = n * width + type;
                if (!hasMethod[type] || (best[cell] >= 0 && best[cell] == method))
                {
                    capacity[cell] += size;
                    int slot = slotIndex * width + type;
                    if(slotIndex>=0)largest[slot] = Math.Max(largest[slot], size);
                }
                if (powered)
                {
                    steam[n] += size;
                    if(slotIndex>=0)largestSteam[slotIndex] = Math.Max(largestSteam[slotIndex], size);
                }
            }

            var labs = new List<int>[nations];
            for (int s = 0; s < states; s++)
                if (labSlot[s]>0) (labs[owners[s]] ??= new List<int>()).Add(labSlot[s]-1);
            for (int n = 0; n < nations; n++)
            {
                double bank = loans != null && n < loans.Length ? loans[n] / LoansPerLevel : 0;
                for (int t = 0; t < count; t++)
                {
                    var source = sources[t];
                    double x = 0;
                    if (source != null)
                    {
                        foreach (int type in source.Types) x += capacity[n * width + type];
                        if (source.Steam) x += steam[n];
                        if (source.Bank) x += bank;
                        if (labs[n] != null)
                            foreach (int s in labs[n])
                            {
                                double max = 0;
                                foreach (int type in source.Types) max = Math.Max(max, largest[s * width + type]);
                                if (source.Steam) max = Math.Max(max, largestSteam[s]);
                                if (max >= 5) x += max;
                            }
                    }
                    int i = n * count + t;
                    values[i] += (Math.Min(1, x / Full) - values[i]) * Lag;
                }
            }
            return values;
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            var rules = Cache.GetValue(tables, t => new Experience(t));
            int states = (int)packet["states"];
            var result = new JObject();
            rules.Literacy(packet, result, states);
            result["exp"] = Encode(rules.Update(packet, states));
            return result;
        }
    }
}
