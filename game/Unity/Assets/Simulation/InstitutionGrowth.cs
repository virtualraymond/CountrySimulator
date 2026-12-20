using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The first six days change sizes only. Weekly settlement owns the seventh
    // increment and applies education, safety, welfare and health effects.
    public sealed class InstitutionGrowth
    {
        readonly double[] size, level, rate;
        int current, applied;

        static double[] Decode(string encoded)
        {
            byte[] bytes = Convert.FromBase64String(encoded);
            if (bytes.Length % 8 != 0 || !BitConverter.IsLittleEndian) throw new InvalidDataException("Institution data");
            var result = new double[bytes.Length / 8];
            Buffer.BlockCopy(bytes, 0, result, 0, bytes.Length);
            return result;
        }

        public InstitutionGrowth(JObject packet)
        {
            current = (int)packet["day"];
            applied = (int)packet["applied"];
            size = Decode((string)packet["size"]);
            level = Decode((string)packet["level"]);
            rate = Decode((string)packet["rate"]);
            if (current < 0 || current > 6 || applied < 0 || applied > current ||
                size.Length != level.Length || size.Length < 2 * rate.Length)
                throw new InvalidDataException("Institution state");
        }

        public void UpdateDay(int day)
        {
            if (day < current || day > 6) throw new ArgumentOutOfRangeException(nameof(day));
            while (current < day)
            {
                // A legacy calendar-only save catches up on its first new day.
                int days = ++current - applied;
                double step = (.0028 * 7) * (days / 7.0);
                for (int i = 0; i < size.Length; i++)
                {
                    // The schools and workplace rows receive the bloc modifier.
                    double delta = level[i] - size[i];
                    double limit = i < 2 * rate.Length ? step * rate[i % rate.Length] : step;
                    size[i] += Math.Abs(delta) <= limit ? delta : Math.Sign(delta) * limit;
                }
                applied = current;
            }
        }

        public string AdvanceTo(int day)
        {
            UpdateDay(day);
            var bytes = new byte[size.Length * 8];
            Buffer.BlockCopy(size, 0, bytes, 0, bytes.Length);
            return Convert.ToBase64String(bytes);
        }
    }
}
