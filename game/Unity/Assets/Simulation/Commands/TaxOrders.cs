using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TaxOrders
    {
        static bool Number(JToken value) => value?.Type == JTokenType.Float || value?.Type == JTokenType.Integer;
        static bool Range(JToken value, double min, double max)
            => Number(value) && (double)value >= min && (double)value <= max;

        // Numeric selectors in the browser are range-checked before typed-array
        // access. Fractional keys never address an actual element.
        static double Selector(JToken value, JArray ids)
        {
            if (Number(value)) return Range(value, 0, ids.Count) && (double)value < ids.Count ? (double)value : -1;
            if (value?.Type != JTokenType.String) return -1;
            for (int i = 0; i < ids.Count; i++) if ((string)value == (string)ids[i]) return i;
            return -1;
        }

        public static JObject Run(JObject p, GameTables tables)
        {
            var r = new JObject();
            string kind = (string)p["kind"];
            JObject Reject(string code)
            {
                r["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code };
                return r;
            }
            if (!(bool)p["fiscal"]) return Reject("no_fiscal");
            int n = p["nation"]?.Type == JTokenType.String ? tables["nations"].IndexOf((string)p["nation"]) : -1;
            if (n < 0) return Reject("unknown_nation");
            r["n"] = n;
            var ids = p["ids"] as JArray;
            var rate = p["rate"];
            if (kind == "set_spending")
            {
                double line = Selector(p["line"], ids);
                if (line < 0 || line > (int)p["relief"] || line == (int)p["stateWorks"]) return Reject("unknown_line");
                var caps = (JArray)p["caps"];
                int step = (int?)p["step"] ?? 0;
                if (!Range(p["level"], 0, (double)caps[step >= 0 && step < caps.Count ? step : 0])) return Reject("cap");
                if ((bool)p["forced"] && (double)p["level"] > (double)p["forcedCap"]) return Reject("forced");
                r["line"] = line;
                r["level"] = p["level"];
                return r;
            }
            r["quarter"] = p["quarter"];
            if (kind == "set_stamp")
            {
                r["levies"] = true;
                int k = p["stamp"]?.Type == JTokenType.String ? (int)Selector(p["stamp"], ids) : -1;
                if (k < 0) return Reject("unknown_kind");
                if (!(bool)p["open"][k]) return Reject("locked");
                if (!Range(rate, 0, (double)p["max"][k])) return Reject("range");
                r["stamp"] = k;
                r["rate"] = rate;
                return r;
            }
            const int duty = 2, income = 4;
            if (kind == "set_duty")
            {
                int g = p["good"]?.Type == JTokenType.String ? tables["goods"].IndexOf((string)p["good"]) : -1;
                if (g < 0 || Selector(p["good"], (JArray)p["goods"]) < 0) return Reject("not_dutiable");
                if (!(bool)p["open"]) return Reject("locked");
                if (!Range(rate, (double)p["min"], (double)p["max"])) return Reject("range");
                r["tax"] = duty;
                r["good"] = g;
                r["rate"] = rate;
                return r;
            }

            double selector = Selector(p["tax"], ids);
            if (selector < 0) return Reject("unknown_tax");
            int t = (int)selector;
            if (kind == "set_tax_on")
            {
                int on = (bool)p["on"] ? 1 : 0;
                if (on == 1 && (selector != t || !(bool)p["open"][t])) return Reject("locked");
                if (selector != t || (int)p["active"][t] == on) return r;
                r["tax"] = t;
                r["on"] = on;
                if (on == 1 && (int)p["passed"][t] == 0)
                    r["campaign"] = new JObject { ["kind"] = "budget-act", ["nation"] = p["nation"], ["tax"] = ids[t] };
                return r;
            }
            if (kind != "set_tax") throw new ArgumentException("Unsupported tax order: " + kind);
            if (selector == duty) return Reject("unknown_tax");
            if (selector != t || (int)p["active"][t] == 0) return Reject("off");
            if (!Range(rate, double.MinValue, double.MaxValue)) return Reject("range");
            if (t == income)
            {
                double band = Selector(p["band"], (JArray)p["bands"]);
                if (band < 0) return Reject("unknown_band");
                int b = (int)band;
                if (band == b && !Range(rate, (double)p["bandMin"][b], (double)p["bandMax"][b])) return Reject("range");
                r["band"] = band;
            }
            else if (!Range(rate, (double)p["min"][t], (double)p["max"][t])) return Reject("range");
            r["tax"] = t;
            r["rate"] = rate;
            return r;
        }
    }
}
