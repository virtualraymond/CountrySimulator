using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch) =>
            Schedule(w,reasons,scratch,NativeTreasury.Run,NativePoliticalAi.Cost,NativePoliticalAi.Run,
                NativeWorks.Cost,NativeWorks.Run,NativeWorks.Auto);
    }
}
