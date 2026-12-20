using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeProduction
    {
        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var tables = NativeData.Tables(w.Data);
            var state = w.State;
            if (Scalar.Integer(state["week"]) == 0) ServiceBases.Initialize(state, tables, w.Column);
            Harvest.Run(state, w.Random, tables, reasons, w);
            if(!w.LiveAccounts)ProductionPlan.ResetAccounts(state);
            var plan = new ProductionPlan(tables, state, new Recipes(tables), sparseServices:true);
            scratch.RemoveAnnotations<ProductionPlan>();
            scratch.AddAnnotation(plan);
            scratch["carting"] = w.AddColumn(plan.Carting);
            plan.Plan(state,reasons,w.LiveAccounts);
        }
    }
}
