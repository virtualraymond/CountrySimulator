using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        public void Read(NativeWorld w,int n,string panel,JObject view,bool omitHouseholds=false)
        {
            ReadCore(w,n,panel,view,omitHouseholds);
            if(panel=="population"&&!omitHouseholds)CensusCells(view["report"]["rows"]);
            if(panel=="population" || panel?.StartsWith("population|",System.StringComparison.Ordinal)==true)
                view["report"]["food"]=PopulationFood.Read(w,n,panel,purchases);
        }

        void CensusCells(JToken rows)
        {
            int count=ns*np;
            var politics=world.State["politics"];
            bool Valid(JToken marker)=>marker is JObject&&world.Column(marker).Length==count;
            bool allegiance=Valid(H["heads"])&&politics is JObject&&Valid(politics["rad"])&&Valid(politics["loy"]);
            bool living=Valid(H["wl"]);
            foreach(var row in rows)
            {
                int s=(int)row["s"];
                var weights=stateStrengthNation==me?stateStrength?[s]:null;
                foreach(var job in row["profs"])
                {
                    int p=(int)job["p"],k=s*np+p;
                    double heads=(double)job["heads"];
                    if(allegiance)
                    {
                        job["radicals"]=heads*CampaignFields.PVal(world,"rad",k);
                        job["loyalists"]=heads*CampaignFields.PVal(world,"loy",k);
                    }
                    if(living)job["living"]=Living(k);
                    if(weights!=null)job["strength"]=weights[p];
                }
            }
        }
    }
}
