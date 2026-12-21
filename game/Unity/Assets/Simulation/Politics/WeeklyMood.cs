using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // core/politics/unrest.js recordMood. Send only the current pair per
    // state, keeping both endpoints of a year's history in the runtime.
    public static class WeeklyMood
    {
        const int Samples = 53;

        static void Ensure(JObject packet, JObject allocate, int states, int groups)
        {
            if (!(packet["shape"] is JObject shape)) return;
            void Column(string key, int size, int fill = 0)
            {
                if ((int?)shape[key] != size) allocate[key] = new JArray(size, fill);
            }
            Column("rad", groups);
            Column("loy", groups);
            Column("solPrev", groups);
            Column("headsPrev", groups);
            Column("fired", groups);
            Column("loyal", states);
            Column("gainR", states * (int)packet["radWidth"]);
            Column("gainL", states * (int)packet["loyWidth"]);
            Column("evAcc", states * 4);
            Column("unrest", states);
            Column("eventsByHead", states * 4);
            Column("movementAcc", states * 4);
            Column("revAcc", states);
            Column("monthHeads", states);
            Column("expected", groups);
            Column("previousMood", states * 2);
            Column("moodHistory", states * Samples * 2);
            Column("turmoilTax", states, 1);
            Column("buildMult", states, 1);
            Column("pullMult", states, 1);
        }

        public static JObject Run(JObject packet)
        {
            return Run(packet,null);
        }

        internal static JObject Run(JObject packet,Dictionary<string,double[]> columns)
        {
            void Store(JObject result,string key,double[] values)
            {
                if (columns==null) result[key]=SaveArrays.Encode("Float64Array",values);
                else columns[key]=values;
            }
            int states = (int)packet["states"], week = (int)packet["week"];
            bool first = (int?)packet["historyStart"] == null;
            var heads = columns!=null ? columns["heads"] : (double[])SaveArrays.Decode((JObject)packet["heads"]);
            if (states < 0 || (states == 0 ? heads.Length != 0 : heads.Length % states != 0))
                throw new InvalidDataException("Invalid mood group dimensions");
            int professions = states == 0 ? 0 : heads.Length / states;
            var allocate = new JObject();
            Ensure(packet, allocate, states, heads.Length);
            double[] Read(string key)
            {
                if (allocate[key] != null) return new double[heads.Length];
                if (columns!=null) return columns.TryGetValue(key,out var values) ? values : Array.Empty<double>();
                return packet[key] is JObject data ? (double[])SaveArrays.Decode(data) : Array.Empty<double>();
            }

            var rad = Read("rad");
            var loy = Read("loy");
            var pairs = new double[states * 2];
            var result = new JObject
            {
                ["allocate"] = allocate, ["offset"] = 2 * (GameDate.Slot(week, Samples)), ["stride"] = 2 * Samples
            };
            if (first)
            {
                var previous = Read("headsPrev");
                var sol = Read("solPrev");
                var wl = Read("wl");
                var add = Read("solAdd");
                double max = (double)packet["max"];
                for (int g = 0; g < heads.Length; g++)
                {
                    if (previous[g] != 0 && !double.IsNaN(previous[g])) continue;
                    previous[g] = heads[g];
                    double wealth = g < wl.Length ? wl[g] : 0;
                    double bonus = g < add.Length ? add[g] : 0;
                    sol[g] = Math.Max(0, Math.Min(max, wealth + bonus));
                }
                result["historyStart"] = week;
                Store(result,"headsPrev",previous);
                Store(result,"solPrev",sol);
            }
            for (int s = 0; s < states; s++)
            {
                double radicals = 0, loyalists = 0;
                for (int g = s * professions; g < (s + 1) * professions; g++)
                {
                    radicals += heads[g] * rad[g];
                    loyalists += heads[g] * loy[g];
                }
                pairs[2 * s] = radicals;
                pairs[2 * s + 1] = loyalists;
            }
            Store(result,"pairs",pairs);
            return result;
        }
    }
}
