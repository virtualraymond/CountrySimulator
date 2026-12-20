using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    internal static class OpeningOrders
    {
        public static JObject Run(string phase, JToken request, GameTables tables)
        {
            var packet = request is JObject obj ? obj : GameTables.ReadJson((string)request);
            switch (phase)
            {
                case "institutionOrders": return InstitutionOrders.Run(packet,tables);
                case "worksPolicies": return WorksPolicies.Run(packet,tables);
                case "treasuryOrders": return TreasuryOrders.Run(packet,tables);
                case "buildingOrders": return BuildingOrders.Run(packet,tables);
                case "constructionOrders": return ConstructionOrders.Run(packet,tables);
                case "movementOrders": return MovementOrders.Run(packet,tables);
                case "blocOrders": return BlocOrders.Run(packet,tables);
                case "diplomaticOrders": return DiplomaticOrders.Run(packet,tables);
                case "ownershipOrders": return OwnershipOrders.Run(packet,tables);
                case "politicalOrders": return PoliticalOrders.Run(packet,tables);
                case "taxOrders": return TaxOrders.Run(packet,tables);
                case "tradeOrders": return TradeOrders.Run(packet,tables);
                case "researchOrders": return ResearchOrders.Run(packet,tables);
                case "currencyOrders": return CurrencyOrders.Run(packet);
                case "bankOrders": return BankOrders.Run(packet,tables);
                case "policyOrder":
                    var state = (JObject)packet["state"];
                    var cmd = (JObject)packet["cmd"];
                    var reasons = new JArray();
                    if ((string)cmd["kind"] is "progress_setup" or "choose_path")
                        ProgressCommands.Apply(state,tables,cmd,reasons);
                    else StandingOrders.Apply(state,tables,cmd);
                    return new JObject { ["state"]=state, ["reasons"]=reasons };
                default: throw new InvalidDataException("Unknown opening command phase " + phase);
            }
        }
    }
}
