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
            return data as double[] ?? data.Cast<object>().Select(Convert.ToDouble).ToArray();
        }

        static byte[] Encode(Array data)
        {
            if (data==null) return null;
            var b=new byte[Buffer.ByteLength(data)];
            Buffer.BlockCopy(data,0,b,0,b.Length);
            return b;
        }

        static JObject Packet(NativeWorld w, GameTables t,double months)
        {
            var world=w.State;
            var p=world["pop"];
            var states=Values(w,world["states"]["nation"]);
            var land=Values(w,world["nations"]["landReform"]);
            var law=Values(w,world["politics"]?["law"]);
            var laws=new JArray();
            foreach (var raw in states)
            {
                int n=(int)raw;
                var rules=n>=0 ? t["nations"][n]["laws"] : null;
                string id=Scalar.Text((rules?["land_reform"]??rules?["land_tenure"]));
                int step=world["politics"]!=null && n>=0 && n<land?.Length ? (int)land[n] : id?.Split('.').Last() switch {
                    "serfdom" or "bonded_tenancy"=>0, "tenant_farmers" or "estates_enclosure" or "common_land"=>1,
                    "homesteading" or "settlers_grants"=>3, _=>2 };
                laws.Add(new JArray(n>=0 ? land?[n]??3 : 3,step,n>=0 && law?[21*n+18]==2));
            }
            var schools=new JArray();
            foreach (var bd in world["buildings"])
            {
                if (Scalar.Text(bd["type"])!="university" || Scalar.OptionalFlag(bd["closed"])==true || Scalar.OptionalFlag(bd["mothballed"])==true) continue;
                string method=Scalar.Text(bd["method"]);
                var alias=t.Find("methodsteps",method);
                string tech=Scalar.Text(alias?["parts"]?[0]) ?? method?.Split('+')[0];
                schools.Add(new JArray(bd["state"],tech,bd["levels"]??bd["capacity"],Scalar.OptionalReal(bd["staffFill"])??1));
            }
            return new JObject {
                ["states"]=states.Length,["mf"]=months,["width"]=64,["slots"]=new JArray(),["laws"]=laws,["schools"]=schools,["owners"]=new JArray(),
                ["n"]=Encode(Values(w,p["n"])),["lit"]=Encode(Values(w,p["lit"])),["qual"]=Encode(Values(w,p["qualifications"])),
                ["legacy"]=Encode(Values(w,p["capitalistQualifications"])),["wealth"]=Encode(Values(w,world["households"]["wl"]))
            };
        }

        static void Store(NativeWorld w,double[] stock)
        {
            var p=(JObject)w.State["pop"];
            if (p["qualifications"]==null)
            {
                p["qualifications"]=w.AddColumn(stock);
                p.Remove("capitalistQualifications");
            }
            else stock.CopyTo(w.Column<double>(p["qualifications"]),0);
        }

        public static void UpdateQualifications(NativeWorld w,double months)
        {
            var t=NativeData.Tables(w.Data);
            Store(w,Professions.QualificationsOnly(Packet(w,t,months),t));
        }
    }
}
