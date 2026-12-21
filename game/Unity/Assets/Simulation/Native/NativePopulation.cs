using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Each invocation reads the live columns. Other stages can replace them between calls.
    public sealed partial class NativePopulation
    {
        internal sealed class MonthBuffers
        {
            internal NativeMigration.Geography Travel;
            internal JToken Metadata;
            internal string[] Ids;
            internal double[] Weights,Lodging,Births,Month,Year,Shadow;
            internal int[] Relief,Types,Destinations;
            internal MigrationLimits.Exit[] Exits;
            internal double[] City,Slum,Crowd,Pressure,Caps;
            internal static T[] Size<T>(ref T[] buffer,int length)
            {
                if(buffer?.Length!=length) buffer=new T[length];
                return buffer;
            }
            internal PopulationInputs.Result Inputs;
            internal Vital.State[] States;
            internal Vital.Group[] Groups;
            internal double[] Ages;
        }
        readonly MonthBuffers buffers;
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
            buffers=w.Demography??new MonthBuffers();
            if(!ReferenceEquals(meta,buffers.Metadata))
            {
                buffers.Ids=meta["ids"].ToObject<string[]>();
                buffers.Weights=meta["pw"].ToObject<double[]>();
                buffers.Types=null;
                buffers.Metadata=meta;
            }
            ids=buffers.Ids;
            P = ids.Length;
            G = S * P;
            R = Scalar.Integer(meta["nR"]);
            pw=buffers.Weights;
            K = Scalar.Integer(meta["nK"]);
            lodging = Scalar.Integer(meta["lodging"]);
            var owners=world["states"]["nation"];
            nation=owners is not JArray && w.Column(owners) is int[] current
                ? current : Values(owners).Select(x => (int)x).ToArray();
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
            var result=MonthBuffers.Size(ref buffers.Lodging,S);
            for(int i=0;i<S;i++) result[i]=source[i*K+lodging];
            return result;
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
        void Ensure(string key, int length)
        {
            if (p[key] == null || w.Column(p[key]).Length != length) p[key] = w.AddColumn(new byte[length]);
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
                Ensure("subWeeks",G);
                if (p["distress"] == null || w.Column(p["distress"]).Length != S*R)
                {
                    p["distress"] = w.AddColumn(new double[S*R]);
                    p["distressCash"] = w.AddColumn(new double[S*R]);
                }
            }
            Ensure("famState",S);
            var famine=w.Column<byte>(p["famState"]);
            var relief=Values(world["nations"]?["poorRelief"]);
            var steps=relief==null?Array.Empty<int>():MonthBuffers.Size(ref buffers.Relief,relief.Length);
            for(int i=0;i<steps.Length;i++) steps[i]=Convert.ToInt32(relief[i]);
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
