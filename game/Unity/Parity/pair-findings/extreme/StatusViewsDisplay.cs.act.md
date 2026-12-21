# StatusViewsDisplay.cs (act)

- C# file: `Unity/Assets/Simulation/Native/StatusViewsDisplay.cs`
- JavaScript reference: `ui/screens/topbar.js`
- Model: claude-opus-5-5 (high effort); 15082 tokens in, 12517 out, about $0.31
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Hot-path restructuring / allocations: exact rounding without `BigInteger`** (estimated 10–30× per `Fixed` call, unmeasured). Every value that `Display` formats is finite and below 2^56, so the scaled mantissa (< 2^60) and the round-half-up shift fit in a `ulong`. The rounding is bit-for-bit the same as the `BigInteger` version: `(m·10^d + 2^(k−1)) >> k`, with `k > 60` always giving 0. Huge values, NaN, infinity, negative bit patterns and unusual `digits` still take the original `BigInteger` path.
2. **Allocations: one string per formatted value** (estimated 1.5–3×, unmeasured). The sign, "£", the digits with "," grouping, the fraction and the unit suffix are written into a reused thread-static `char[]`. This replaces `ToString("N0")`, `ToString("D"+n)`, the `"D"+digits` format string and 2–3 concatenations with a single `new string`.
3. **Hot-path restructuring: zero tests on integers** (estimated 1.2×, unmeasured). The checks `cash == "0.00"`, `rate == "0.0"` and `body == "0.0" || body == "0"` become `scaled == 0` plus the digit count, which is exactly equivalent.
4. **Algorithmic: `Signed` no longer formats 0 on every call** (removes about half the work of each `Signed` call; estimated 1.5–2× for `Signed`, unmeasured). `Format(0, kind)` is a constant per kind ("£0.00", "0%", "0", "0.0", "0"), so it is compared against a precomputed string.
5. **Data layout: integer kind ids** (small, about 1.05×, unmeasured). `Display` calls the core with an int kind, so the string switch is skipped. The public `Format(double?, string)` maps the string once, and null or unknown kinds fall through to the default exactly as before.
6. **Data layout: reuse parent tokens in `Display`** (estimated 1.1×, unmeasured). `m["treasury"]`, `m["econ"]`, `m["people"]` and `m["jobless"]` are each looked up once, at the point of their original first use. Evaluation and assignment order are unchanged, so any exception (null or JValue parent) is the same one, raised at the same point.

## Risks

- **Change 2 only:** the custom grouping writes "," every 3 digits. That is what `BigInteger.ToString("N0", CultureInfo.InvariantCulture)` produces, since the invariant culture uses group size 3 and separator ",". The fallback path still calls the original code.
- **All other changes:** none.

```csharp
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

        static readonly ulong[] Pow10 = { 1UL, 10UL, 100UL };

        [ThreadStatic] static char[] s_fmtBuf;

        const int KMoney = 0, KPct = 1, KHeads = 2, KRp = 3, KOther = 4;
        // Format(0, kind) for each kind id (constant).
        static readonly string[] ZeroText = { "£0.00", "0%", "0", "0.0", "0" };

        // Fast exact path of Fixed: value = round_half_up(a * 10^digits) as an integer.
        // Returns false when the value may not fit (huge, NaN, Inf, sign bit, unusual digits);
        // callers then use the original BigInteger Fixed.
        static bool TryScaled(double a, int digits, out ulong value)
        {
            value = 0;
            if ((uint)digits > 2u) return false;
            long bits = BitConverter.DoubleToInt64Bits(a);
            if (bits < 0) return false;
            int exponent = (int)(bits >> 52);
            ulong mantissa = (ulong)(bits & ((1L << 52) - 1));
            if (exponent > 0) mantissa |= 1UL << 52;
            int shift = Math.Max(1, exponent) - 1075;
            if (shift > 3) return false;
            ulong p = mantissa * Pow10[digits];          // < 2^60
            if (shift >= 0) { value = p << shift; return true; } // < 2^63
            int k = -shift;
            if (k > 60) { value = 0; return true; }      // p + 2^(k-1) < 2^k
            value = (p + (1UL << (k - 1))) >> k;
            return true;
        }

        // prefix + grouped(whole) [+ "." + frac padded to digits] + suffix, one allocation.
        static string Compose(string prefix, ulong value, int digits, string suffix)
        {
            char[] buf = s_fmtBuf ?? (s_fmtBuf = new char[64]);
            ulong scale = Pow10[digits];
            ulong whole = value / scale;
            ulong frac = value - whole * scale;
            int pos = buf.Length;
            for (int i = suffix.Length - 1; i >= 0; i--) buf[--pos] = suffix[i];
            if (digits > 0)
            {
                for (int i = 0; i < digits; i++)
                {
                    ulong q = frac / 10;
                    buf[--pos] = (char)('0' + (int)(frac - q * 10));
                    frac = q;
                }
                buf[--pos] = '.';
            }
            int g = 0;
            do
            {
                if (g == 3) { buf[--pos] = ','; g = 0; }
                ulong q = whole / 10;
                buf[--pos] = (char)('0' + (int)(whole - q * 10));
                whole = q;
                g++;
            } while (whole != 0);
            for (int i = prefix.Length - 1; i >= 0; i--) buf[--pos] = prefix[i];
            return new string(buf, pos, buf.Length - pos);
        }

        static string Num(string prefix, double v, int digits, string suffix)
        {
            if (TryScaled(v, digits, out ulong s)) return Compose(prefix, s, digits, suffix);
            return prefix + Fixed(v, digits) + suffix;
        }

        static int KindId(string kind)
        {
            switch (kind)
            {
                case "money": return KMoney;
                case "pct": return KPct;
                case "heads": return KHeads;
                case "rp": return KRp;
                default: return KOther;
            }
        }

        internal static string Format(double? x, string kind) => FormatCore(x, KindId(kind));

        static string FormatCore(double? x, int kind)
        {
            if (!x.HasValue) return "—";
            double xv = x.Value;
            if (double.IsNaN(xv) || double.IsInfinity(xv)) return "—";
            double a = Math.Abs(xv);
            bool neg = xv < 0;
            string sign = neg ? "−" : "";
            ulong s;
            switch (kind)
            {
                case KMoney:
                {
                    string pre = neg ? "−£" : "£";
                    if (a >= 1e6) return Num(pre, a / 1e6, a < 1e7 ? 1 : 0, "M");
                    if (a >= 1e3) return Num(pre, a / 1e3, a < 1e4 ? 1 : 0, "k");
                    int d = a < 10 ? 2 : 0;
                    if (TryScaled(a, d, out s))
                        return Compose(d == 2 && s == 0 ? "£" : pre, s, d, "");
                    var cash = Fixed(a, d);
                    return (cash == "0.00" ? "" : sign) + "£" + cash;
                }
                case KPct:
                {
                    double v = a * 100;
                    int d = v < 10 ? 1 : 0;
                    if (TryScaled(v, d, out s))
                    {
                        if (d == 1 && s == 0) return "0%";
                        return Compose(sign, s, d, "%");
                    }
                    var rate = Fixed(v, d);
                    return rate == "0.0" ? "0%" : sign + rate + "%";
                }
                case KHeads:
                    if (a >= 1000) return Num(sign, a / 1000, a >= 10000 ? 1 : 2, "M");
                    if (a >= 1) return Num(sign, a, a < 10 ? 1 : 0, "k");
                    return Num("", Math.Floor(a * 1000 + .5), 0, "");
                default:
                {
                    int d = kind == KRp ? 1 : 0;
                    if (TryScaled(a, d, out s))
                    {
                        if (s == 0) return d == 1 ? "0.0" : "0";
                        return Compose(sign, s, d, "");
                    }
                    string body = Fixed(a, d);
                    return body == "0.0" || body == "0" ? body : sign + body;
                }
            }
        }

        static string Signed(double? x, string kind) => SignedCore(x, KindId(kind));

        static string SignedCore(double? x, int kind)
        {
            if (!x.HasValue) return "—";
            double xv = x.Value;
            string shown = FormatCore(Math.Abs(xv), kind);
            return shown == ZeroText[kind] ? "±0" : (xv > 0 ? "+" : "−") + shown;
        }

        static JObject Display(JObject m)
        {
            var o = new JObject();
            JToken treasury = m["treasury"];
            o["cash"] = FormatCore((double?)treasury["cash"], KMoney);
            o["week"] = SignedCore((double?)treasury["week"], KMoney);
            JToken econ = m["econ"];
            o["gdp"] = FormatCore((double?)econ["gdp"], KMoney);
            o["growth"] = SignedCore((double?)econ["gReal"], KPct);
            o["debt"] = FormatCore((double?)econ["debt"], KMoney);
            o["research"] = FormatCore((double?)m["research"]["rp"], KRp);
            o["standing"] = FormatCore((double?)m["standing"], KOther);
            o["bank"] = FormatCore((double?)m["credit"]["bankRate"], KPct);
            JToken people = m["people"];
            o["people"] = FormatCore((double?)people["pop"], KHeads);
            JToken jobless = m["jobless"];
            o["jobless"] = FormatCore((double?)jobless["count"], KHeads);
            o["rate"] = FormatCore((double?)jobless["rate"], KPct);
            o["starving"] = FormatCore((double?)m["food"]["starving"], KPct);
            o["rad"] = FormatCore((double?)people["rad"], KPct);
            o["loy"] = FormatCore((double?)people["loy"], KPct);
            o["literacy"] = FormatCore((double?)people["literacy"], KPct);
            return o;
        }
    }
}
```