using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Reason formatting only reads indexed campaign data.
    public sealed class NativeWorld
    {
        public JObject Data { get; } = JObject.Parse(Console.ReadLine());
        static void Main()
        {
            var world = new NativeWorld();
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                var r = JObject.Parse(line);
                var result = ProgressText.Format(world,r);
                result["why"] = ProgressText.Why(r["because"]);
                Console.WriteLine(result.ToString(Formatting.None));
            }
        }
    }
}
