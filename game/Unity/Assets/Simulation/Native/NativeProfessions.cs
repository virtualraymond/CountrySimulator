using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeProfessions
    {
        static double[] Values(NativeWorld w,JToken token)
        {
            if (token==null || token.Type==JTokenType.Null) return null;
            if (token is JArray a) return a.ToObject<double[]>();
            var data=w.Column(token);
            return NativeWorld.Numbers(data);
        }

        static Professions.Inputs Prepare(NativeWorld w,GameTables t,double months)
        {
            var world=w.State;
            var p=world["pop"];
            var states=Values(w,world["states"]["nation"]);
            var land=Values(w,world["nations"]["landReform"]);
            var law=Values(w,world["politics"]?["law"]);
            int ns=states.Length;
            var data=new Professions.Inputs {
                States=ns,Months=months,Width=64,Laws=new (int,int,bool)[ns],
                Bonus=new double[ns],Firms=new double[ns],Manors=new double[ns],
                People=Values(w,p["n"]),Lit=Values(w,p["lit"]),Stock=Values(w,p["qualifications"]),
                Legacy=Values(w,p["capitalistQualifications"]),Wealth=Values(w,world["households"]["wl"])
            };
            int index=0;
            foreach (var raw in states)
            {
                int n=(int)raw;
                var rules=n>=0 ? t["nations"][n]["laws"] : null;
                string id=Scalar.Text((rules?["land_reform"]??rules?["land_tenure"]));
                int step=world["politics"]!=null && n>=0 && n<land?.Length ? (int)land[n] : id?.Split('.').Last() switch {
                    "serfdom" or "bonded_tenancy"=>0, "tenant_farmers" or "estates_enclosure" or "common_land"=>1,
                    "homesteading" or "settlers_grants"=>3, _=>2 };
                data.Laws[index++]=(n>=0?(int)(land?[n]??3):3,step,n>=0 && law?[21*n+18]==2);
            }
            foreach (var bd in world["buildings"])
            {
                if (Scalar.Text(bd["type"])!="university" || Scalar.OptionalFlag(bd["closed"])==true || Scalar.OptionalFlag(bd["mothballed"])==true) continue;
                string method=Scalar.Text(bd["method"]);
                var alias=t.Find("methodsteps",method);
                string tech=Scalar.Text(alias?["parts"]?[0]) ?? method?.Split('+')[0];
                data.School(Scalar.Integer(bd["state"]),tech,Scalar.Real(bd["levels"]??bd["capacity"]),BuildingMetrics.Read(bd,BuildingMetrics.Field.StaffFill)??1);
            }
            return data;
        }

        static void Store(NativeWorld w,double[] stock)
        {
            var p=(JObject)w.State["pop"];
            if (p["qualifications"]==null)
            {
                p["qualifications"]=w.AddColumn(stock);
                p.Remove("capitalistQualifications");
            }
            else
            {
                var current=w.Column<double>(p["qualifications"]);
                if(!ReferenceEquals(current,stock))stock.CopyTo(current,0);
            }
        }

        public static void UpdateQualifications(NativeWorld w,double months)
        {
            var t=NativeData.Tables(w.Data);
            Store(w,Professions.Calculate(Prepare(w,t,months),t));
        }
    }
}
