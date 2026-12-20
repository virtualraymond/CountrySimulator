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
        internal enum Edit : byte { Pick, DropKnown, DropNeeds, Learn, Progress, Idle, Pool, Added }

        static T[] Read<T>(JObject packet, string name, int size) where T : struct
        {
            var bytes = (byte[])packet[name];
            var values = new T[bytes.Length / size];
            Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
            return values;
        }

        public static JObject Spend(JObject packet, GameTables tables)
        {
            var techs = tables["techs"];
            int count = techs.Count, width = (int)packet["width"], weeks = (int)packet["credit"];
            var known = (byte[])packet["known"];
            var auto = (byte[])packet["auto"];
            var queue = Read<short>(packet, "queue", 2);
            var cost = Read<double>(packet, "cost", 8);
            var progress = Read<double>(packet, "prog", 8);
            var pool = Read<double>(packet, "pool", 8);
            var rate = Read<double>(packet, "rate", 8);
            var added = Read<double>(packet, "added", 8);
            var paid = Read<double>(packet, "paid", 8);
            using var stream = new MemoryStream();
            using var edits = new BinaryWriter(stream);
            Spend(techs,width,weeks,known,auto,queue,cost,progress,pool,rate,added,paid,(n,op,t,value)=>
            {
                if(op!=Edit.Added)edits.Write((byte)op);
                if(op==Edit.Pick)edits.Write(t);
                else if(op!=Edit.DropKnown && op!=Edit.DropNeeds)edits.Write(value);
            });
            return new JObject { ["edits"]=stream.ToArray() };
        }

        internal static void Spend(GameTables.Table techs,int width,int weeks,byte[] known,byte[] auto,
            short[] queue,double[] cost,double[] progress,double[] pool,double[] rate,double[] added,
            double[] paid,Action<int,Edit,int,double> apply)
        {
            int count=techs.Count;
            for (int n = 0; n < rate.Length; n++)
            {
                double earned = rate[n] * weeks;
                double available = pool[n] + earned;
                apply(n,Edit.Added,-1,added[n]+earned);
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
                            apply(n,Edit.Pick,t,0);
                        }
                    }
                    if (t < 0)
                    {
                        apply(n,Edit.Idle,t,available);
                        finished = true;
                        break;
                    }

                    int i = offset + t;
                    if (!Innovation.Researchable(techs, known, n, t))
                    {
                        apply(n,known[i]==1?Edit.DropKnown:Edit.DropNeeds,t,0);
                    }
                    else
                    {
                        double need = cost[i] - progress[i];
                        if (available < need)
                        {
                            apply(n,Edit.Progress,t,progress[i] + available);
                            finished = true;
                            break;
                        }
                        // A lower monthly price can release previously accumulated progress.
                        available -= need;
                        paid[n] += cost[i];
                        progress[i] = 0;
                        known[i] = 1;
                        apply(n,Edit.Learn,t,paid[n]);
                    }
                    Array.Copy(queue, head + 1, queue, head, width - 1);
                    queue[head + width - 1] = -1;
                }
                if (!finished)
                {
                    apply(n,Edit.Pool,-1,available);
                }
            }
        }
    }
}
