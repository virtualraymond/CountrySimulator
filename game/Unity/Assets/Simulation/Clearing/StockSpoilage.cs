using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class StockSpoilage
    {
        // Old bridge clients read a four-byte count followed by changed balances.
        public static JObject Run(JObject packet, GameTables tables) =>
            new JObject { ["data"] = "AAAAAA==" };
    }
}
