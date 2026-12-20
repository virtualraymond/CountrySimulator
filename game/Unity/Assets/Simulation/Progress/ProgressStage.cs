using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ProgressStage
    {
        public static JObject Run(string phase,JObject packet,GameTables tables) => phase switch
        {
            "campaignVerdict" => CampaignVerdict.Run(packet,tables),
            "weeklyProgress" => WeeklyProgress.Run(packet),
            "publicServices" => PublicServices.Run(packet),
            "commission" => Commission.Run(packet),
            "eventTriggers" => EventTriggers.Run(packet),
            "weeklyPaths" => WeeklyPaths.Run(packet),
            _ => throw new ArgumentException("Unknown progress phase "+phase)
        };
    }
}
