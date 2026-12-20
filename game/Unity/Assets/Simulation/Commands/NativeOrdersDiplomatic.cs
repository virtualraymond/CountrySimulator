using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Diplomatic(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
            => new NativeDiplomacy(w,reasons,scratch,tables).Order(cmd);
    }
}
