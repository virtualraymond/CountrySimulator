using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class PopulationViews
    {
        public readonly struct CensusPurchase
        {
            public readonly string Good,Name;
            public readonly double Value;
            internal readonly int Index;
            internal CensusPurchase(int index,string good,string name,double value)
            {Index=index;Good=good;Name=name;Value=value;}
        }

        // One immutable report snapshot. Never expose the weekly accounting buffer to a mounted panel.
        public sealed class CensusPurchases
        {
            readonly CensusPurchase[] goods;
            public int Week {get;}
            public double Total {get;}
            public int Count=>goods.Length;
            public CensusPurchase this[int index]=>goods[index];
            internal CensusPurchases(int week,double total,CensusPurchase[] rows)
            {Week=week;Total=total;goods=rows;}
        }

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
            // buyG stores actual settled goods costs. Services are recorded separately in buyK.
            var spending=Column(H["buyG"]);
            bool measured=spending!=null&&spending.Length==count*ng;
            var buffer=measured?new CensusPurchase[ng]:null;
            var zero=measured?new CensusPurchases(week,0,System.Array.Empty<CensusPurchase>()):null;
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
                    if(!measured)continue;
                    int used=0;
                    double total=0;
                    for(int g=0;g<ng;g++)
                    {
                        double cost=spending[k*ng+g];
                        if(cost==0||MarketOrder.ServiceSlot(tables,g))continue;
                        if(!(cost>0)||double.IsInfinity(cost)){used=-1;break;}
                        var good=tables["goods"][g];
                        string id=(string)good["id"];
                        buffer[used++]=new CensusPurchase(g,id,(string)good["name"]??id,cost);
                        total+=cost;
                    }
                    if(used<0)continue;
                    if(used==0){job.AddAnnotation(zero);continue;}
                    var goods=new CensusPurchase[used];
                    System.Array.Copy(buffer,goods,used);
                    System.Array.Sort(goods,(a,b)=>a.Value==b.Value?a.Index.CompareTo(b.Index):b.Value.CompareTo(a.Value));
                    job.AddAnnotation(new CensusPurchases(week,total,goods));
                }
            }
        }
    }
}
