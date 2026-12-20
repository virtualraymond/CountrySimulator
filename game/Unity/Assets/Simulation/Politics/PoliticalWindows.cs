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
            var data = (byte[])packet["data"];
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
            var league=packet["league"]?.ToObject<int[]>() ?? Array.Empty<int>();
            var current=new int[4];
            Row Read(int nation)
            {
                for(int i=0;i<4;i++) current[i]=input.ReadInt32();
                return new Row(input.ReadByte(),input.ReadSByte(),input.ReadByte(),
                    input.ReadByte(),input.ReadSByte(),input.ReadByte(),input.ReadByte());
            }
            Apply(count,week,until,crisis,(bool)packet["panic"],(bool)packet["phase"],(bool)packet["card"],
                league,famine,Read,(n,i)=>current[i],(n,i,to)=>windows.Add(new JArray(n,i,to)),
                (n,phase)=>ended.Add(new JArray(n,phase)),mod=>mods.Add(mod),item=>memory.Add(item));
            return result;
        }

        internal readonly struct Row
        {
            internal readonly int PreviousPanic, PreviousPhase, PreviousCard, Panic, Phase, Card, Combination;
            internal Row(int pp,int ph,int pc,int panic,int phase,int card,int combination)
            {
                PreviousPanic=pp; PreviousPhase=ph; PreviousCard=pc;
                Panic=panic; Phase=phase; Card=card; Combination=combination;
            }
        }

        internal static void Apply(int count,int week,int until,bool crisis,bool hasPanic,bool hasPhase,bool hasCard,
            int[] league,bool[] famine,Func<int,Row> read,Func<int,int,int> window,
            Action<int,int,int> open,Action<int,int> end,Action<JObject> addMod,Action<JObject> remember)
        {
            for(int n=0;n<count;n++)
            {
                var row=read(n);
                int prevPanic=row.PreviousPanic,prevPhase=row.PreviousPhase,prevCard=row.PreviousCard;
                int panic=row.Panic,phase=row.Phase,card=row.Card,combination=row.Combination;
                bool financial = crisis || (hasPanic && panic == 1 && prevPanic == 0);
                for (int i = 0; i < 4; i++)
                    if ((i < 2 ? financial : famine[n]) && until > window(n,i)) open(n,i,until);
                if (hasPhase && phase != prevPhase)
                {
                    if (prevPhase >= 0) end(n,prevPhase);
                    double add = phase == 2 ? .05 : phase == 4 && combination >= 1 ? .1 : 0;
                    if (add != 0)
                        foreach (int prof in league)
                            if (prof >= 0) addMod(new JObject { ["nation"] = n, ["prof"] = prof, ["add"] = add,
                                ["since"] = week, ["decay"] = true, ["until"] = week + 52 * 40, ["code"] = "phase" });
                }
                if (!hasCard || card == prevCard) continue;
                void Remember(int group, int value) => remember(new JObject { ["nation"] = n, ["group"] = group,
                    ["value"] = value, ["until"] = week + 104, ["code"] = "crisis_card" });
                switch (card)
                {
                    case 1: Remember(2, 1); break;
                    case 2: Remember(2, 2); Remember(5, -2); Remember(3, -1); break;
                    case 3: Remember(2, -3); break;
                    case 4: Remember(2, -4); Remember(4, 2); break;
                }
            }
        }
    }
}
