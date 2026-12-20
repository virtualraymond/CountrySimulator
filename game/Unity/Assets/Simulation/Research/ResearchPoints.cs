using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ResearchPoints
    {
        // Only credit weeks that an older save or an interrupted month has not counted.
        public static JObject Begin(JObject packet)
        {
            int week = (int)packet["week"];
            int elapsed = Math.Max(0, week - ((int?)packet["statWeek"] ?? -1));
            return new JObject { ["statWeek"] = week, ["credit"] = Math.Min((int)packet["weekOfMonth"] + 1, elapsed) };
        }

        // The response is a stream of edits, not a final queue. Learning must
        // update first-discovery records and emit alerts before the queue shifts.
        enum Edit : byte { Pick, DropKnown, DropNeeds, Learn, Progress, Idle, Pool }

        static T[] Read<T>(JObject packet, string name, int size) where T : struct
        {
            var bytes = Convert.FromBase64String((string)packet[name]);
            var values = new T[bytes.Length / size];
            Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
            return values;
        }

        public static JObject Spend(JObject packet, GameTables tables)
        {
            var techs = tables["techs"];
            int count = techs.Count, width = (int)packet["width"], weeks = (int)packet["credit"];
            var known = Convert.FromBase64String((string)packet["known"]);
            var auto = Convert.FromBase64String((string)packet["auto"]);
            var queue = Read<short>(packet, "queue", 2);
            var cost = Read<double>(packet, "cost", 8);
            var progress = Read<double>(packet, "prog", 8);
            var pool = Read<double>(packet, "pool", 8);
            var rate = Read<double>(packet, "rate", 8);
            var added = Read<double>(packet, "added", 8);
            var paid = Read<double>(packet, "paid", 8);
            using var stream = new MemoryStream();
            using var edits = new BinaryWriter(stream);
            for (int n = 0; n < rate.Length; n++)
            {
                double earned = rate[n] * weeks;
                double available = pool[n] + earned;
                edits.Write(added[n] + earned);
                int offset = n * count, head = n * width;
                bool finished = false;
                for (int guard = 0; guard <= 4 * count + 8; guard++)
                {
                    int t = queue[head];
                    if (t < 0 && auto[n] != 0)
                    {
                        double best = double.PositiveInfinity;
                        for (int candidate = 0; candidate < count; candidate++)
                        {
                            double price = cost[offset + candidate];
                            if (price < best && Innovation.Researchable(techs, known, n, candidate))
                            {
                                best = price;
                                t = candidate;
                            }
                        }
                        if (t >= 0)
                        {
                            edits.Write((byte)Edit.Pick);
                            edits.Write(t);
                        }
                    }
                    if (t < 0)
                    {
                        edits.Write((byte)Edit.Idle);
                        edits.Write(available);
                        finished = true;
                        break;
                    }

                    int i = offset + t;
                    if (!Innovation.Researchable(techs, known, n, t))
                    {
                        edits.Write((byte)(known[i] == 1 ? Edit.DropKnown : Edit.DropNeeds));
                    }
                    else
                    {
                        double need = cost[i] - progress[i];
                        if (available < need)
                        {
                            edits.Write((byte)Edit.Progress);
                            edits.Write(progress[i] + available);
                            finished = true;
                            break;
                        }
                        // A lower monthly price can release previously accumulated progress.
                        available -= need;
                        paid[n] += cost[i];
                        progress[i] = 0;
                        known[i] = 1;
                        edits.Write((byte)Edit.Learn);
                        edits.Write(paid[n]);
                    }
                    Array.Copy(queue, head + 1, queue, head, width - 1);
                    queue[head + width - 1] = -1;
                }
                if (!finished)
                {
                    edits.Write((byte)Edit.Pool);
                    edits.Write(available);
                }
            }
            return new JObject { ["edits"] = Convert.ToBase64String(stream.ToArray()) };
        }
    }
}
