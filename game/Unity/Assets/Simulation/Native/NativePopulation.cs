using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Each invocation reads the live columns. Other stages can replace them between calls.
    public sealed partial class NativePopulation
    {
        internal sealed class MonthBuffers
        {
            internal PopulationInputs.Result Inputs;
            internal Vital.State[] States;
            internal Vital.Group[] Groups;
            internal double[] Ages;
        }
        readonly NativeWorld w;
        readonly GameTables t;
        readonly JObject world, p, h;
        readonly JArray reasons;
        readonly int S, P, G, lodging, K, R;
        readonly int[] nation;
        readonly string[] ids;
        readonly double[] pw;
        NativePopulation(NativeWorld worldState, JArray log)
        {
            w = worldState;
            t = NativeData.Tables(w.Data);
            world = w.State;
            p = (JObject)world["pop"];
            h = (JObject)world["households"];
            reasons = log;
            S = t["states"].Count;
            var meta = w.Data["populationMeta"];
            ids = meta["ids"].ToObject<string[]>();
            P = ids.Length;
            G = S * P;
            R = Scalar.Integer(meta["nR"]);
            pw = meta["pw"].ToObject<double[]>();
            K = Scalar.Integer(meta["nK"]);
            lodging = Scalar.Integer(meta["lodging"]);
            nation = Values(world["states"]["nation"]).Select(x => (int)x).ToArray();
        }

        static bool IsOn(JToken v) => v != null && v.Type != JTokenType.Null && Scalar.Flag(v);
        double[] Values(JToken a)
        {
            if (a == null || a.Type == JTokenType.Null) return null;
            if (a is JArray list) return list.ToObject<double[]>();
            var raw = w.Column(a);
            return NativeWorld.Numbers(raw);
        }
        double[] Lodging(string key)
        {
            if (lodging < 0) return null;
            var source = Values(world["services"][key]);
            return Enumerable.Range(0,S).Select(i => source[i*K+lodging]).ToArray();
        }
        string Id(int s) => Scalar.Text(t["states"][s]["id"]);
        JObject Actor(int s) => new JObject { ["type"]="state", ["id"]=Id(s) };
        static JObject Factor(string name, JToken value) => new JObject { ["factor"]=name, ["value"]=value };
        void Alert(JObject item)
        {
            item.AddFirst(new JProperty("week",world["week"]));
            ((JArray)world["alerts"]).Add(item);
        }
        void Reason(JObject item)
        {
            item.AddFirst(new JProperty("week",world["week"]));
            reasons.Add(item);
        }
        static byte[] Encode(Array a)
        {
            if (a == null) return null;
            var b = new byte[Buffer.ByteLength(a)];
            Buffer.BlockCopy(a,0,b,0,b.Length);
            return b;
        }
        static BinaryReader Read(JObject output) =>
            new BinaryReader(new MemoryStream((byte[])output["data"]));
        static void Check(BinaryReader reader)
        {
            if (reader.BaseStream.Position != reader.BaseStream.Length) throw new InvalidDataException("Population column length");
        }
        void Copy(BinaryReader reader, JToken marker)
        {
            var a = w.Column(marker);
            int size = Buffer.ByteLength(a);
            Buffer.BlockCopy(reader.ReadBytes(size),0,a,0,size);
        }
        void Ensure(string key, Array a)
        {
            if (p[key] == null || w.Column(p[key]).Length != a.Length) p[key] = w.AddColumn(a);
        }

        public static void Weekly(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (IsOn(w.State["pop"]?["on"])) new NativePopulation(w,reasons).Accumulate();
        }

        void Accumulate()
        {
            var legs = world["legs"];
            if (h["wl"] != null)
            {
                Ensure("subWeeks",new byte[G]);
                if (p["distress"] == null || w.Column(p["distress"]).Length != S*R)
                {
                    p["distress"] = w.AddColumn(new double[S*R]);
                    p["distressCash"] = w.AddColumn(new double[S*R]);
                }
            }
            Ensure("famState",new byte[S]);
            var famine=w.Column<byte>(p["famState"]);
            var relief=Values(world["nations"]?["poorRelief"]);
            var steps=relief==null?Array.Empty<int>():Array.ConvertAll(relief,v=>Convert.ToInt32(v));
            WeeklyPopulation.Accumulate(t,Values(p["n"]),Values(h["heads"]),Values(h["foodFill"]),
                w.Column<double>(p["fedSum"]),Values(h["fE"]),Values(h["wl"]),Values(world["health"]?["solAdd"]),
                Values(world["socsec"]?["size"]),Values(world["health"]?["food"]),steps,nation,famine,
                (p["pin"] as JObject)?["fed"] as JObject,w.Column<double>(p["lodgAcc"]),w.Column<double>(p["trafficAcc"]),
                w.Column<double>(p["portAcc"]),Lodging("sold"),Values(legs?["used"]),Values(legs?["portUsed"]),
                h["wl"]!=null?w.Column<byte>(p["subWeeks"]):null,Change);
            p["weeksAcc"]=Scalar.Integer(p["weeksAcc"])+1;

            void Change(int s,byte on,double starving,double severe)
            {
                famine[s]=on;
                Reason(new JObject { ["kind"]="pop", ["actor"]=Actor(s), ["act"]=on!=0?"famine":"fed", ["target"]=Actor(s),
                    ["amount"]=starving, ["because"]=new JArray(Factor("starving",starving),Factor("severe",severe)) });
                if (on!=0) Alert(new JObject { ["kind"]="famine", ["state"]=Id(s), ["starving"]=starving, ["severe"]=severe, ["fed"]=1-starving });
            }
        }
    }
}
