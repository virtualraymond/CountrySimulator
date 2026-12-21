using System;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class CampaignOverview
    {
        public static JObject Read(NativeWorld w, int n, string result, bool earth, bool typedActivity=false, Dictionary<string,int> categories=null)
        {
            var state = w.State;
            var states = new JArray();
            var population = new JArray();
            var owner = w.Column<int>(state["states"]["nation"]);
            var pop = w.Column(state["households"]["pop"]);
            for (int s = 0; s < owner.Length; s++)
            {
                if (owner[s] != n) continue;
                states.Add(w.Data["states"]["rows"][s]["id"]);
                population.Add(pop.GetValue(s));
            }
            object National(string key) => w.Column(state["nations"][key]).GetValue(n);
            var view = new JObject {
                ["nation"] = w.Nation, ["week"] = state["week"],
                ["states"] = states, ["population"] = population,
                ["treasury"] = new JValue(National("treasury")),
                ["debt"] = state["nations"]["debt"] == null ? 0 : new JValue(National("debt")),
                ["econ"] = new JValue(National("econ")), ["result"] = result, ["alerts"] = new JArray()
            };
            if (state["progress"]?["over"] is JObject over) view["ended"] = over["kind"];
            if (earth)
            {
                var frame = Activity(w,typedActivity,categories);
                // Freeze ownership alongside the settled activity. This local annotation
                // keeps the version 2 wire format identical to the browser snapshot.
                frame.AddAnnotation(owner.Clone());
                view["earth"] = frame;
            }
            return view;
        }

        static string Encode(float[] values)
        {
            var bytes = new byte[values.Length * sizeof(float)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        // The atlas reads seven Float32 values per state, with rounding
        // after each building addition, just like the worker snapshot.
        static JObject Activity(NativeWorld w,bool typed,Dictionary<string,int> categories)
        {
            var state = w.State;
            int size = (int)state["dims"]["nStates"];
            var landscape = new float[checked(size * 7)];
            var heads = w.Column<double>(state["households"]["heads"]);
            int professions = heads.Length / size;
            for (int s = 0; s < size; s++)
            {
                double total = 0;
                for (int p = 0; p < professions; p++) total += heads[s * professions + p];
                landscape[7 * s] = (float)total;
            }
            categories??=new Dictionary<string,int>(StringComparer.Ordinal);
            foreach (JObject b in state["buildings"])
            {
                if (BuildingMetrics.Plot(b) || !(Scalar.OptionalReal(b["built"])>0)) continue;
                int i=7*BuildingMetrics.StateOf(b);
                string type=BuildingMetrics.KindOf(b);
                if(!categories.TryGetValue(type,out int category))
                {
                    category=type=="port"?2:type.EndsWith("mine",StringComparison.Ordinal)?3:
                        Regex.IsMatch(type,"^(farm|stock|cottonp|sugarp|timbercamp|coffee|tea|vineyard)")?1:
                        Regex.IsMatch(type,"^(construction|government_offices|fishery)")?6:4;
                    categories.Add(type,category);
                }
                landscape[i + category] = (float)(landscape[i + category] + (Scalar.OptionalReal(b["levels"]) ?? 0));
                if (category == 4) landscape[i + 5] = (float)(landscape[i + 5] + (WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Made) ?? 0));
            }
            float[] Channel(string key)
            {
                var marker = state["legs"]?[key];
                if (marker == null || marker.Type == JTokenType.Null) return Array.Empty<float>();
                var arr = w.Column(marker);
                var values = new float[arr.Length];
                for (int i = 0; i < arr.Length; i++) values[i] = (float)NativeWorld.NumberAt(arr,i);
                return values;
            }
            var rails=Channel("railLevels");
            var ports=Channel("portUsed");
            if (typed)
            {
                var frame=new JObject { ["version"]=2 };
                frame.AddAnnotation(new[] { landscape,rails,ports });
                return frame;
            }
            return new JObject { ["version"] = 2, ["landscape"] = Encode(landscape),
                ["rails"] = Encode(rails), ["ports"] = Encode(ports) };
        }
    }
}
