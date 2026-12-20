using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            bool monthEnd = new GameDate(Scalar.Integer(w.State["week"])).MonthEnd;
            AfterMarket(w, scratch, monthEnd);
            NativeWages.Records(w, reasons, scratch, monthEnd);
            NativePopulation.Weekly(w, reasons, scratch);
            PlanServants(w, scratch);
        }

    }
}
