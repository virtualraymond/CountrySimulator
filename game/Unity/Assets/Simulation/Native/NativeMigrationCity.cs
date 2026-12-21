using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        public static JObject City(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var t=NativeData.Tables(w.Data);
            var p=w.State["pop"];
            int states=t["states"].Count;
            var prices=new double[states];
            var places=new double[states];
            var recipes=Recipes.Shared(t);
            int lodging=recipes.ServiceIndex("lodging");
            if(lodging>=0)
            {
                var servicePrices=D(w,"services","price");
                for(int i=0;i<states;i++)prices[i]=servicePrices[i*recipes.ServiceCount+lodging];
                foreach(JObject b in w.State["buildings"])
                {
                    double capacity=Scalar.Real(b["capacity"]);
                    if(!(capacity>0))continue;
                    int state=Scalar.Integer(b["state"]);
                    foreach(var output in recipes.ForBuilding(b).Outputs)
                        if(output.IsService && output.Index==lodging)
                            places[state]+=capacity*output.PerCapacity*52/12;
                }
            }
            var policy=w.Column(w.State["nations"]["housing"]);
            var housing=new int[policy.Length];
            for(int i=0;i<housing.Length;i++)housing[i]=NativeWorld.IntegerAt(policy,i);
            double[] smoke = null;
            if (w.State["smoke"] is JObject exposure && (int?)exposure["weeks"] > 0)
            {
                smoke = new double[states];
                var totals = new NativeWorld.NumericColumn(w,exposure["sum"]);
                for (int s = 0; s < states; ++s) smoke[s] = totals.At(s) / (int)exposure["weeks"];
                exposure["sum"] = new JArray(new double[states]);
                exposure["weeks"] = 0;
            }
            var result=Ledger.Simulation.City.For(t).Calculate(states,mf,Scalar.Real(p["weeksAcc"]),
                D(w,"pop","n"),w.Column<double>(inputs["fed"]),D(w,"pop","trafficAcc"),D(w,"pop","lodgAcc"),
                D(w,"pop","rentAvg"),prices,places,Scalar.Flag(inputs["first"]),
                w.Column<int>(w.State["states"]["nation"]),housing,p["pin"] as JObject,w.Demography,smoke);
            var c=new JObject();
            foreach(var pair in result)
            {
                if(pair.Key is "svCity" or "Pc" or "Pr" or "Ps" or "cityShare")
                    c[pair.Key]=w.AddColumn(pair.Value);
                else if(pair.Key!="rentAvg")Array.Copy(pair.Value,D(w,"pop",pair.Key),pair.Value.Length);
            }
            return c;
        }
    }
}
