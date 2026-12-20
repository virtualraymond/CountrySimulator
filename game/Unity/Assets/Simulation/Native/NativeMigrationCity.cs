using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static string Encode(double[] a)
        {
            var b=new byte[8*a.Length];
            Buffer.BlockCopy(a,0,b,0,b.Length);
            return Convert.ToBase64String(b);
        }

        public static JObject City(NativeWorld w,JArray reasons,JObject scratch,JObject inputs,double mf)
        {
            var t=NativeData.Tables(w.Data);
            var p=w.State["pop"];
            int states=t["states"].Count;
            var packet=new JObject {
                ["states"]=states, ["mf"]=mf, ["first"]=inputs["first"], ["weeks"]=p["weeksAcc"],
                ["people"]=Encode(D(w,"pop","n")), ["fed"]=Encode(w.Column<double>(inputs["fed"])),
                ["traffic"]=Encode(D(w,"pop","trafficAcc")), ["lodged"]=Encode(D(w,"pop","lodgAcc")),
                ["rent"]=Encode(D(w,"pop","rentAvg")), ["owners"]=JArray.FromObject(w.Column(w.State["states"]["nation"]).Cast<object>().ToArray()),
                ["housing"]=new JArray(w.Column(w.State["nations"]["housing"]).Cast<object>()),
                ["pins"]=p["pin"] as JObject??new JObject()
            };
            var recipes=new Recipes(t);
            int lodging=recipes.ServiceIndex("lodging");
            if(lodging>=0)
            {
                var prices=D(w,"services","price");
                packet["prices"]=Encode(Enumerable.Range(0,states).Select(s=>prices[s*recipes.ServiceCount+lodging]).ToArray());
                var types=new JArray();
                using var bytes=new MemoryStream();
                using var writer=new BinaryWriter(bytes);
                foreach(var b in w.State["buildings"])
                {
                    if(!((double)b["capacity"]>0)) continue;
                    writer.Write(types.Count);writer.Write((int)b["state"]);writer.Write((double)b["capacity"]);
                    types.Add(new JObject{["type"]=b["type"],["method"]=b["method"]});
                }
                packet["types"]=types;
                packet["buildings"]=Convert.ToBase64String(bytes.ToArray());
            }
            var result=Ledger.Simulation.City.Run(packet,t);
            var c=new JObject();
            foreach(var prop in result.Properties())
            {
                byte[] bytes=Convert.FromBase64String((string)prop.Value);
                bool temporary=prop.Name is "svCity" or "Pc" or "Pr" or "Ps" or "cityShare";
                var a=temporary?new double[states]:D(w,"pop",prop.Name);
                Buffer.BlockCopy(bytes,0,a,0,bytes.Length);
                if(temporary) c[prop.Name]=w.AddColumn(a);
            }
            return c;
        }
    }
}
