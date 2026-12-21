using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        // Stage 8, after professions and before expectations. The same limit
        // applies to planned domestic moves and departures through a port.
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var tables=NativeData.Tables(w.Data);
            var exits=new Departures();
            var travel=Plans(w,tables,inputs,mf,exits);
            var used=new double[tables["states"].Count];
            scratch["popBerthUsed"]=w.AddColumn(used);
            bool overseas=Scalar.Flag(w.State["pop"]["switch"]["overseas"]);
            var routes=overseas?SeaRoutes(w,tables,w.Data["populationMeta"]):null;
            FarePorts fares=null;
            var berth=overseas?PlanOverseas(w,reasons,scratch,inputs,mf,travel,exits,routes):null;
            ApplyLimits(w,tables,reasons,exits,mf,
                (a,b,amount)=>NativeTrade.PayAcross(w,reasons,scratch,2,a,2,b,amount),
                (e,take)=>Emigrate(w,reasons,scratch,e,take,ref fares));
            if(!overseas) return;
            for(int i=0;i<used.Length;i++) berth[i]-=used[i];
            Inflow(w,reasons,scratch,inputs,mf,berth,routes);
        }
    }
}
