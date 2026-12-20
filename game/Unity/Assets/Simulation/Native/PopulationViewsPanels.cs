using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            ReadCore(w,n,panel,view);
            if(panel=="population" || panel?.StartsWith("population|",System.StringComparison.Ordinal)==true)
                view["report"]["food"]=PopulationFood.Read(w,n,panel,purchases);
        }
    }
}
