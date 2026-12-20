using System;
using System.Globalization;
using System.Numerics;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class StatusViews
    {
        // Round the exact binary value at the requested decimal place, including
        // positive half ties, before grouping. The player locale must not alter it.
        static string Fixed(double a, int digits)
        {
            long bits = BitConverter.DoubleToInt64Bits(a);
            int exponent = (int)(bits >> 52);
            long mantissa = bits & ((1L << 52) - 1);
            if (exponent > 0) mantissa |= 1L << 52;
            int shift = Math.Max(1, exponent) - 1075;
            BigInteger scale = BigInteger.Pow(10, digits);
            BigInteger value = mantissa * scale;
            value = shift >= 0 ? value << shift : (value + (BigInteger.One << (-shift - 1))) >> -shift;
            string whole = (value / scale).ToString("N0",CultureInfo.InvariantCulture);
            return digits == 0 ? whole : whole + "." + (value % scale).ToString("D" + digits,CultureInfo.InvariantCulture);
        }

        internal static string Format(double? x, string kind)
        {
            if (!x.HasValue || double.IsNaN(x.Value) || double.IsInfinity(x.Value)) return "—";
            double a = Math.Abs(x.Value);
            string sign = x < 0 ? "−" : "";
            switch (kind)
            {
                case "money":
                    if (a >= 1e6) return sign + "£" + Fixed(a/1e6,a < 1e7 ? 1 : 0) + "M";
                    if (a >= 1e3) return sign + "£" + Fixed(a/1e3,a < 1e4 ? 1 : 0) + "k";
                    var cash = Fixed(a,a < 10 ? 2 : 0);
                    return (cash == "0.00" ? "" : sign) + "£" + cash;
                case "pct":
                    var rate = Fixed(a*100,a*100 < 10 ? 1 : 0);
                    return rate == "0.0" ? "0%" : sign + rate + "%";
                case "heads":
                    if (a >= 1000) return sign + Fixed(a/1000,a >= 10000 ? 1 : 2) + "M";
                    if (a >= 1) return sign + Fixed(a,a < 10 ? 1 : 0) + "k";
                    return Fixed(Math.Floor(a*1000+.5),0);
                default:
                    string body = Fixed(a,kind == "rp" ? 1 : 0);
                    return body == "0.0" || body == "0" ? body : sign + body;
            }
        }

        static string Signed(double? x, string kind)
        {
            if (!x.HasValue) return "—";
            string shown = Format(Math.Abs(x.Value),kind);
            return shown == Format(0,kind) ? "±0" : (x > 0 ? "+" : "−") + shown;
        }

        static JObject Display(JObject m) => new JObject {
            ["cash"] = Format((double?)m["treasury"]["cash"],"money"),
            ["week"] = Signed((double?)m["treasury"]["week"],"money"),
            ["gdp"] = Format((double?)m["econ"]["gdp"],"money"),
            ["growth"] = Signed((double?)m["econ"]["gReal"],"pct"),
            ["debt"] = Format((double?)m["econ"]["debt"],"money"),
            ["research"] = Format((double?)m["research"]["rp"],"rp"),
            ["standing"] = Format((double?)m["standing"],"score"),
            ["bank"] = Format((double?)m["credit"]["bankRate"],"pct"),
            ["people"] = Format((double?)m["people"]["pop"],"heads"),
            ["jobless"] = Format((double?)m["jobless"]["count"],"heads"),
            ["rate"] = Format((double?)m["jobless"]["rate"],"pct"),
            ["starving"] = Format((double?)m["food"]["starving"],"pct"),
            ["rad"] = Format((double?)m["people"]["rad"],"pct"),
            ["loy"] = Format((double?)m["people"]["loy"],"pct"),
            ["literacy"] = Format((double?)m["people"]["literacy"],"pct")
        };
    }
}
