using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePublicServices
    {
        public static double GovernmentLevels(JToken building) => TreasuryLevels(building);
    }

    public sealed partial class NativeTreasury
    {
        // Recalculate at the desk. Ownership and population may have changed
        // since the progress stage published its service totals.
        JObject Bureau()
        {
            var state=w.State;
            int states=Scalar.Integer(state["dims"]["nStates"]);
            var heads=w.Column<double>(state["households"]["heads"]);
            int professions=heads.Length/states;
            double Heads(int s)
            {
                double total=0;
                for(int p=0;p<professions;p++) total+=heads[s*professions+p];
                return total;
            }
            var bureau=state["bureau"] as JObject;
            double[] totals=null;
            if((bureau?["k"] as JArray)?.Count!=states || (bureau?["produced"] as JArray)?.Count!=count)
            {
                totals=new double[states];
                for(int s=0;s<states;s++) totals[s]=Heads(s);
                var scales=new JArray();
                for(int s=0;s<states;s++)
                {
                    double pop=Scalar.OptionalReal(w.Data["states"]["rows"][s]["pop"])??0;
                    scales.Add(pop>0 && totals[s]>0 ? pop/totals[s] : 1);
                }
                state["bureau"]=bureau=new JObject { ["k"]=scales, ["produced"]=new JArray(Enumerable.Repeat(100,count)),
                    ["used"]=new JArray(new double[count]), ["d"]=new JArray(new double[count]), ["s"]=new JArray(new double[count]) };
            }
            double used=0, people=0;
            for(int s=0;s<states;s++)
            {
                if(Get(state["states"],"nation",s)!=n) continue;
                double population=(totals==null?Heads(s):totals[s])*1000*Scalar.Real(bureau["k"][s]);
                people+=population;
                used+=10+population*(1.0/25000);
            }
            double unit=Math.Max(10,people*(1.0/100000))*(Get(nations,"bureaucracy")==3?.85:1);
            var rows=new JArray();
            void Add(string id,JToken data,int max,double discount=0,string command=null)
            {
                double level=Get(data,"level"), cost=unit*Math.Max(0,1+discount);
                if(level>0) used+=level*cost;
                rows.Add(new JObject { ["lo"]=max==0?0:1,["hi"]=max,["level"]=level,["cost"]=cost,
                    ["cmd"]=command??"set_"+id,["id"]=id,["score"]=10,["enabled"]=true });
            }
            int Limit(string law,int bonus,params string[] techs)
            {
                if(Get(nations,law)==0) return 0;
                bool open=w.Data["techs"]==null || nations["tech"]==null;
                return Math.Max(1,Math.Min(5,bonus+techs.Count(id=>open || Knows(id))));
            }
            int schools=(int)Get(nations,"education",n,Get(state["progress"],"eduLaw"));
            Add("schools",state["schools"],schools>0?5:0,
                NativePublicServices.Discount(schools)+NativePublicServices.ResearchDiscount(w,n));
            Add("workplace",state["workplace"],Get(politics,"law",n*21+4)>0?5:0,0,"set_workplace_safety");
            Add("social_security",state["socsec"],Limit("poorRelief",0,"S-PT3","S-PT3","S-PT4","S-ID7","S-PT11"));
            Add("health",state["health"],Limit("healthSystem",0,"S-HE2","S-HE4","S-HE6","S-HE8","S-HE9"),
                NativePublicServices.Discount((int)Get(nations,"healthSystem")));
            var security=state["security"] as JObject;
            Add("police",security?["police"],Limit("policing",Get(nations,"policing")>=2?2:0,"S-SEC1","S-SEC1","S-SEC2"));
            Add("home_affairs",security?["home_affairs"],Limit("internalSecurity",0,"S-AD7","S-AD8","S-SEC3","S-ST6","S-SEC4"));
            double held=0;
            if(w.LiveAccounts && schedule!=null && mode=="normal")
            {
                foreach(var b in NativeAi.Hosts(w,schedule).Firms[n]) held+=NativePublicServices.GovernmentLevels(b);
            }
            else foreach(var b in state["buildings"])
                if(Get(state["states"],"nation",Scalar.Integer(b["state"]))==n) held+=NativePublicServices.GovernmentLevels(b);
            double offices=Get((state["progress"] as JObject)?["svc"],"adminCap");
            return new JObject { ["used"]=used+held, ["produced"]=100+offices, ["rows"]=rows };
        }
    }
}
