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
            var buffers=w.ClearingBuffers;
            int count=((JArray)state["buildings"]).Count;
            if(buffers!=null && buffers.Carting?.Length!=count) buffers.Carting=new double[count];
            var plan = new ProductionPlan(tables, state, Recipes.Shared(tables),
                sparseServices:true, carting:buffers?.Carting, previous:buffers?.Plan);
            if(buffers!=null)buffers.Plan=plan;
            scratch.RemoveAnnotations<ProductionPlan>();
            scratch.AddAnnotation(plan);
            // Only standalone parity readers require the legacy column marker.
            if(buffers==null) scratch["carting"] = w.AddColumn(plan.Carting);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.ProductionBuildings, count);
            plan.Plan(state,reasons,w.LiveAccounts);
        }
    }
}
