using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PoliticalWindows
    {
        public static JObject Run(JObject packet)
        {
            int count = (int)packet["count"], week = (int)packet["week"], until = week + (int)packet["duration"];
            var data = Convert.FromBase64String((string)packet["data"]);
            using var source = new MemoryStream(data, false);
            using var input = new BinaryReader(source);
            var famine = new bool[count];
            // The tail identifies the owners of affected states, including
            // duplicate and unowned states. Each nation opens at most once.
            source.Position = 23 * count;
            while (source.Position < source.Length)
            {
                int n = input.ReadInt32();
                if (n >= 0 && n < count) famine[n] = true;
            }
            source.Position = 0;
            var windows = new JArray();
            var ended = new JArray();
            var mods = new JArray();
            var memory = new JArray();
            var result = new JObject { ["windows"] = windows, ["ended"] = ended, ["mods"] = mods, ["memory"] = memory };
            bool crisis = packet["crisis"] != null && !JToken.DeepEquals(packet["crisis"], packet["previous"]);
            if (crisis) result["crisis"] = packet["crisis"];
            var current = new int[4];
            for (int n = 0; n < count; n++)
            {
                for (int i = 0; i < current.Length; i++) current[i] = input.ReadInt32();
                int prevPanic = input.ReadByte(), prevPhase = input.ReadSByte(), prevCard = input.ReadByte();
                int panic = input.ReadByte(), phase = input.ReadSByte(), card = input.ReadByte(), combination = input.ReadByte();
                bool financial = crisis || ((bool)packet["panic"] && panic == 1 && prevPanic == 0);
                for (int i = 0; i < current.Length; i++)
                    if ((i < 2 ? financial : famine[n]) && until > current[i]) windows.Add(new JArray(n, i, until));
                if ((bool)packet["phase"] && phase != prevPhase)
                {
                    if (prevPhase >= 0) ended.Add(new JArray(n, prevPhase));
                    double add = phase == 2 ? .05 : phase == 4 && combination >= 1 ? .1 : 0;
                    if (add != 0)
                        foreach (int prof in packet["league"].Values<int>())
                            if (prof >= 0) mods.Add(new JObject { ["nation"] = n, ["prof"] = prof, ["add"] = add,
                                ["since"] = week, ["decay"] = true, ["until"] = week + 52 * 40, ["code"] = "phase" });
                }
                if (!(bool)packet["card"] || card == prevCard) continue;
                void Remember(int group, int value) => memory.Add(new JObject { ["nation"] = n, ["group"] = group,
                    ["value"] = value, ["until"] = week + 104, ["code"] = "crisis_card" });
                switch (card)
                {
                    case 1: Remember(2, 1); break;
                    case 2: Remember(2, 2); Remember(5, -2); Remember(3, -1); break;
                    case 3: Remember(2, -3); break;
                    case 4: Remember(2, -4); Remember(4, 2); break;
                }
            }
            return result;
        }
    }
}
