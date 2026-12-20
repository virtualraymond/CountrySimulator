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
            int n = Scalar.Integer(card["nation"]);
            var p = w.State["politics"];
            if (!(p["campaign"][n] is JObject c) || !(card["unit"] is JObject u) ||
                !JToken.DeepEquals(c["lg"], u["lg"]) || !JToken.DeepEquals(c["target"], u["target"]) ||
                !JToken.DeepEquals(c["start"], u["start"])) return scores;
            var ev = w.Data["enact_events"]["rows"].OfType<JObject>().FirstOrDefault(x => Scalar.Text(x["id"]) == Scalar.Text(card["event"]));
            if (ev == null) return scores;
            int ruler = NativeWorld.IntegerAt(w.Column(p["ruling"]), n);
            foreach (var option in ev["options"].OfType<JObject>())
            {
                var copy = (JObject)c.DeepClone();
                if (!(copy["mods"] is JArray)) copy["mods"] = new JArray();
                var mods = (JArray)copy["mods"];
                int phase = Scalar.OptionalInteger(c["phase"]) ?? 0, setbacks = Scalar.OptionalInteger(c["setbacks"]) ?? 0;
                bool loss = false;
                foreach (var effect in option["effects"])
                {
                    if (effect["enact"] is JObject enact)
                    {
                        var mod = new JObject { ["name"] = enact["name"], ["success"] = Scalar.OptionalReal(enact["success"]) ?? 0, ["speed"] = Scalar.OptionalReal(enact["speed"]) ?? 0 };
                        var old = mods.FirstOrDefault(x => Scalar.Text(x["name"]) == Scalar.Text(mod["name"]));
                        if (old == null) mods.Add(mod); else old.Replace(mod);
                    }
                    else if (effect["phase"] != null) phase += Scalar.Integer(effect["phase"]);
                    else if (effect["setback"] != null) setbacks += Scalar.Integer(effect["setback"]);
                    else if (ruler >= 0 && effect["approval"] is JObject approval && Scalar.Real(approval["value"]) < 0 &&
                        WhoGroups(w, n, c, u["roles"] as JObject, approval["who"]).Contains(ruler)) loss = true;
                }
                var odds = Odds(w, n, c["lg"], Scalar.Integer(c["target"]), copy);
                double win = phase >= 3 ? 1 : setbacks >= 3 ? 0 : Outlook(Scalar.Real(odds["pass"]), Scalar.Real(odds["adv"]),
                    Scalar.Real(odds["stall"]), Math.Max(0, phase), Math.Max(0, setbacks)).win;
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
