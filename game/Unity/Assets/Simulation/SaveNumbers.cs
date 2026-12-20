using System;
using System.Globalization;
using System.IO;
using System.Numerics;
using Newtonsoft.Json;

namespace Ledger.Simulation
{
    // Unity Mono's Double.Parse can round one bit away from the browser. Keep
    // JSON.NET's structure/string handling and round the original decimal once.
    internal sealed class SaveReader : JsonTextReader
    {
        readonly string text;
        int cursor;

        internal SaveReader(string source) : base(new StringReader(source))
        {
            text = source;
            DateParseHandling = DateParseHandling.None;
        }

        public override bool Read()
        {
            if (!base.Read()) return false;
            if (TokenType != JsonToken.Float && TokenType != JsonToken.Integer) return true;
            while (cursor < text.Length)
            {
                char ch = text[cursor++];
                if (ch == '"')
                {
                    while (cursor < text.Length)
                    {
                        char quoted = text[cursor++];
                        if (quoted == '"') break;
                        if (quoted == '\\') cursor++;
                    }
                    continue;
                }
                if (ch != '-' && (ch < '0' || ch > '9')) continue;
                int start = cursor - 1;
                while (cursor < text.Length && "0123456789+-.eE".IndexOf(text[cursor]) >= 0) cursor++;
                if (TokenType == JsonToken.Float)
                    SetToken(JsonToken.Float, ParseNumber(text.Substring(start, cursor - start)), false);
                return true;
            }
            throw new InvalidDataException("Invalid JSON number");
        }

        static readonly double[] Powers = BuildPowers();
        static double[] BuildPowers()
        {
            var powers = new double[23];
            powers[0] = 1;
            for (int i = 1; i <= 22; i++) powers[i] = powers[i - 1] * 10;
            return powers;
        }

        internal static double ParseNumber(string token)
        {
            int sign = token[0] == '-' ? -1 : 1;
            int i = sign < 0 ? 1 : 0;
            int scale = 0;
            bool fraction = false;
            BigInteger digits = BigInteger.Zero;
            for (; i < token.Length; i++)
            {
                char c = token[i];
                if (c == '.') { fraction = true; continue; }
                if (c == 'e' || c == 'E')
                {
                    int exp = int.Parse(token.Substring(i + 1), CultureInfo.InvariantCulture);
                    scale += Math.Max(-10000, Math.Min(10000, exp));
                    break;
                }
                digits = digits * 10 + (c - '0');
                if (fraction) scale--;
            }
            if (digits.IsZero || scale < -324 - token.Length) return sign * 0.0;
            if (scale > 308) throw new InvalidDataException("Non-finite save number");
            // Both operands exact, so one hardware operation suffices.
            if (digits <= 9007199254740991L && scale >= -22 && scale <= 22)
                return sign * (scale < 0 ? (double)digits / Powers[-scale] : (double)digits * Powers[scale]);

            BigInteger numerator = digits, denominator = BigInteger.One;
            if (scale < 0) denominator = BigInteger.Pow(10, -scale);
            else numerator *= BigInteger.Pow(10, scale);
            int exponent = (int)Math.Floor(BigInteger.Log(numerator, 2) - BigInteger.Log(denominator, 2));
            if ((numerator << Math.Max(0, -exponent)) < (denominator << Math.Max(0, exponent))) exponent--;
            else if ((numerator << Math.Max(0, -exponent - 1)) >= (denominator << Math.Max(0, exponent + 1))) exponent++;
            exponent = Math.Max(-1022, exponent);
            if (exponent > 1023) throw new InvalidDataException("Non-finite save number");
            numerator <<= Math.Max(0, 52 - exponent);
            denominator <<= Math.Max(0, exponent - 52);
            var mantissa = BigInteger.DivRem(numerator, denominator, out var remainder);
            int halfway = (remainder << 1).CompareTo(denominator);
            if (halfway > 0 || (halfway == 0 && !mantissa.IsEven)) mantissa++;
            long bits = ((long)(exponent + 1022) << 52) + (long)mantissa;
            double value = BitConverter.Int64BitsToDouble(bits);
            if (double.IsInfinity(value)) throw new InvalidDataException("Non-finite save number");
            return sign * value;
        }
    }

    internal sealed class SaveWriter : JsonTextWriter
    {
        internal SaveWriter(TextWriter writer) : base(writer) { }

        public override void WriteValue(double value)
        {
            if (double.IsInfinity(value) || double.IsNaN(value)) throw new InvalidDataException("Non-finite save number");
            // Mono's R format can round-trip through its own parser and still
            // change a bit in browsers. Use 17 significant digits instead.
            // JSON.stringify writes either zero as 0. Binary save columns retain the sign.
            WriteRawValue(value == 0 ? "0" : value.ToString("G17", CultureInfo.InvariantCulture));
        }
    }
}
