using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Each invocation reads the live columns. Other stages can replace them between calls.
    public sealed partial class NativePopulation
    {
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
            R = (int)meta["nR"];
            pw = meta["pw"].ToObject<double[]>();
            K = (int)meta["nK"];
            lodging = (int)meta["lodging"];
            nation = Values(world["states"]["nation"]).Select(x => (int)x).ToArray();
        }

        static bool IsOn(JToken v) => v != null && v.Type != JTokenType.Null && (bool)v;
        double[] Values(JToken a)
        {
            if (a == null || a.Type == JTokenType.Null) return null;
            if (a is JArray list) return list.ToObject<double[]>();
            var raw = w.Column(a);
            return raw as double[] ?? raw.Cast<object>().Select(Convert.ToDouble).ToArray();
        }
        double[] Lodging(string key)
        {
            if (lodging < 0) return null;
            var source = Values(world["services"][key]);
            return Enumerable.Range(0,S).Select(i => source[i*K+lodging]).ToArray();
        }
        string Id(int s) => (string)t["states"][s]["id"];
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
        static string Encode(Array a)
        {
            if (a == null) return null;
            var b = new byte[Buffer.ByteLength(a)];
            Buffer.BlockCopy(a,0,b,0,b.Length);
            return Convert.ToBase64String(b);
        }
        static BinaryReader Read(JObject output) =>
            new BinaryReader(new MemoryStream(Convert.FromBase64String((string)output["data"])));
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
            string Data(JToken token) => Encode(Values(token));
            var packet = new JObject {
                ["owners"]=Encode(nation.Select(n => (short)n).ToArray()), ["weeks"]=p["weeksAcc"], ["pins"]=(p["pin"] as JObject)?["fed"],
                ["n"]=Data(p["n"]), ["heads"]=Data(h["heads"]), ["food"]=Data(h["foodFill"]), ["fed"]=Data(p["fedSum"]),
                ["smoothed"]=Data(h["fE"]), ["wealth"]=Data(h["wl"]), ["bonus"]=Data(world["health"]?["solAdd"]),
                ["health"]=Data(world["health"]?["food"]), ["size"]=Data(world["socsec"]?["size"]),
                ["relief"]=new JArray(Values(world["nations"]?["poorRelief"]) ?? Array.Empty<double>()),
                ["distress"]=h["wl"] != null ? Encode(w.Column(p["subWeeks"])) : null,
                ["famine"]=Encode(w.Column(p["famState"])), ["lodging"]=Data(p["lodgAcc"]), ["traffic"]=Data(p["trafficAcc"]),
                ["ports"]=Data(p["portAcc"]), ["sold"]=Encode(Lodging("sold")), ["used"]=Data(legs?["used"]), ["portUsed"]=Data(legs?["portUsed"])
            };
            using var r = Read(WeeklyPopulation.Run(packet,t));
            if (h["wl"] != null) Copy(r,p["subWeeks"]);
            int changes = r.ReadInt32(), next = 0;
            var fed = Values(p["fedSum"]);
            for (int i=0;i<changes;i++)
            {
                int s = r.ReadInt32();
                while (next<(s+1)*P) fed[next++] = r.ReadDouble();
                byte on = r.ReadByte();
                double starving = r.ReadDouble(), severe = r.ReadDouble();
                w.Column<byte>(p["famState"])[s] = on;
                Reason(new JObject { ["kind"]="pop", ["actor"]=Actor(s), ["act"]=on!=0?"famine":"fed", ["target"]=Actor(s),
                    ["amount"]=starving, ["because"]=new JArray(Factor("starving",starving),Factor("severe",severe)) });
                if (on!=0) Alert(new JObject { ["kind"]="famine", ["state"]=Id(s), ["starving"]=starving, ["severe"]=severe, ["fed"]=1-starving });
            }
            while (next<G) fed[next++] = r.ReadDouble();
            foreach (string key in new[]{"lodgAcc","trafficAcc","portAcc"}) Copy(r,p[key]);
            p["weeksAcc"]=r.ReadInt32();
            Check(r);
        }
    }
}
