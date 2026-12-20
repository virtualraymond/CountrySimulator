using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        // Evaluate each alternative against an isolated copy of the current campaign.
        public static JArray ScoreOptions(NativeWorld w, JObject card)
        {
            var scores = new JArray();
            int n = (int)card["nation"];
            var p = w.State["politics"];
            if (!(p["campaign"][n] is JObject c) || !(card["unit"] is JObject u) ||
                !JToken.DeepEquals(c["lg"], u["lg"]) || !JToken.DeepEquals(c["target"], u["target"]) ||
                !JToken.DeepEquals(c["start"], u["start"])) return scores;
            var ev = w.Data["enact_events"]["rows"].OfType<JObject>().FirstOrDefault(x => (string)x["id"] == (string)card["event"]);
            if (ev == null) return scores;
            int ruler = Convert.ToInt32(w.Column(p["ruling"]).GetValue(n));
            foreach (var option in ev["options"].OfType<JObject>())
            {
                var copy = (JObject)c.DeepClone();
                if (!(copy["mods"] is JArray)) copy["mods"] = new JArray();
                var mods = (JArray)copy["mods"];
                int phase = (int?)c["phase"] ?? 0, setbacks = (int?)c["setbacks"] ?? 0;
                bool loss = false;
                foreach (var effect in option["effects"])
                {
                    if (effect["enact"] is JObject enact)
                    {
                        var mod = new JObject { ["name"] = enact["name"], ["success"] = (double?)enact["success"] ?? 0, ["speed"] = (double?)enact["speed"] ?? 0 };
                        var old = mods.FirstOrDefault(x => (string)x["name"] == (string)mod["name"]);
                        if (old == null) mods.Add(mod); else old.Replace(mod);
                    }
                    else if (effect["phase"] != null) phase += (int)effect["phase"];
                    else if (effect["setback"] != null) setbacks += (int)effect["setback"];
                    else if (ruler >= 0 && effect["approval"] is JObject approval && (double)approval["value"] < 0 &&
                        WhoGroups(w, n, c, u["roles"] as JObject, approval["who"]).Contains(ruler)) loss = true;
                }
                var odds = Odds(w, n, c["lg"], (int)c["target"], copy);
                double win = phase >= 3 ? 1 : setbacks >= 3 ? 0 : Outlook((double)odds["pass"], (double)odds["adv"],
                    (double)odds["stall"], Math.Max(0, phase), Math.Max(0, setbacks)).win;
                scores.Add(new JObject
                {
                    ["id"] = ((char)('A' + scores.Count)).ToString(),
                    ["win"] = win,
                    ["loss"] = loss,
                    ["open"] = OptionOpen(w, ev, option, card)
                });
            }
            return scores;
        }
    }
}
