using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class MarketOrder
    {
        public static bool ServiceSlot(GameTables tables, int index)
        {
            if (tables.Has("services")) return false;
            string kind = (string)tables["goods"][index]["kind"];
            return kind == "service" || kind == "freight";
        }

        public static int[] ClearingOrder(GameTables t)
        {
            var goods = t["goods"];
            var dependencies = Enumerable.Range(0, goods.Count).Select(_ => new SortedSet<int>()).ToArray();
            void Link(string output, string input)
            {
                int g = goods.IndexOf(output), i = goods.IndexOf(input);
                if (g >= 0 && i >= 0) dependencies[g].Add(i);
            }
            if (t.Has("methods"))
            {
                foreach (var method in t.Rows("methods"))
                    foreach (var o in method["outputs"] ?? new JArray())
                        foreach (var i in method["inputs"] ?? new JArray())
                            Link((string)o["good"], (string)i["good"]);
            }
            else
            {
                foreach (var building in t.Rows("buildings"))
                    if (building["output"]?.Type == JTokenType.String && building["inputsPerUnit"] is JObject inputs)
                        foreach (var p in inputs.Properties()) Link((string)building["output"], p.Name);
            }

            // Match the reference's DFS cycle break by visiting lower row numbers first.
            var edges = dependencies.Select(set => set.ToArray()).ToArray();
            var depth = new int[goods.Count];
            var mark = new byte[goods.Count];
            var service = Enumerable.Range(0, goods.Count).Select(i => ServiceSlot(t, i)).ToArray();
            var stack = new Stack<(int good, int next)>();
            for (int root = 0; root < goods.Count; root++)
            {
                if (mark[root] != 0) continue;
                mark[root] = 1;
                stack.Push((root, 0));
                while (stack.Count > 0)
                {
                    var (g, k) = stack.Pop();
                    if (k < edges[g].Length)
                    {
                        stack.Push((g, k + 1));
                        int input = edges[g][k];
                        if (mark[input] == 0)
                        {
                            mark[input] = 1;
                            stack.Push((input, 0));
                        }
                        continue;
                    }
                    foreach (int input in edges[g])
                        if (mark[input] == 2 && !service[input])
                            depth[g] = Math.Max(depth[g], depth[input] + 1);
                    mark[g] = 2;
                }
            }
            return Enumerable.Range(0, goods.Count).Where(i => !service[i]).OrderBy(i => depth[i]).ToArray();
        }
    }
}
