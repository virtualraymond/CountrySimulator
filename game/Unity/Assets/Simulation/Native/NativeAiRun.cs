using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            // Issued orders enter the next opening. This schedule can reuse one
            // price, recipe and producer index across all national works desks.
            bool scoped=w.State["ai"] is JObject && w.State["invest"] is JObject &&
                w.State.Annotation<NativeInvestment.BuildingIndex>()==null;
            if(scoped) w.State.AddAnnotation(new NativeInvestment.BuildingIndex(w) { Planning=true });
            try
            {
                Schedule(w,reasons,scratch,NativeTreasury.Run,NativePoliticalAi.Cost,NativePoliticalAi.Run,
                    NativeWorks.Cost,NativeWorks.Run,NativeWorks.Auto);
            }
            finally
            {
                if(scoped) w.State.RemoveAnnotations<NativeInvestment.BuildingIndex>();
            }
        }
    }
}
