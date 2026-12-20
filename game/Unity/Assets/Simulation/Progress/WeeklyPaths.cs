using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The bridge requests a pass only at opening or at the deadline.
    // Return separate writes so a reason observes precisely the choices made so far.
    public static class WeeklyPaths
    {
        public static JObject Run(JObject packet)
        {
            var actions = new JArray();
            bool closing = (bool)packet["closing"];
            var rows = (JArray)packet["rows"];
            for (int n = 0; n < rows.Count; n++)
            {
                var row = rows[n];
                if ((int)row[0] < 0 || (int)row[1] >= 0) continue;
                var id = row[2];
                if (closing)
                {
                    actions.Add(new JObject {
                        ["n"] = n, ["week"] = packet["week"],
                        ["reason"] = new JObject {
                            ["kind"] = "path", ["actor"] = new JObject { ["type"] = "nation", ["id"] = id },
                            ["act"] = "fork", ["amount"] = 0,
                            ["because"] = new JArray(new JObject { ["factor"] = "default", ["value"] = "A" })
                        }
                    });
                }
                else
                {
                    actions.Add(new JObject { ["alert"] = new JObject {
                        ["kind"] = "fork-open", ["nation"] = id, ["until"] = packet["until"]
                    } });
                }
            }
            return new JObject { ["actions"] = actions };
        }
    }
}
