using System;
using System.IO;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

var packet=JObject.Parse(Console.In.ReadToEnd());
var save=new SaveEnvelope((JObject)packet["save"]);
var w=new NativeWorld(save,NativeData.Load(args[0],args[1]));
var inputs=new JObject{["first"]=true};
foreach(var p in ((JObject)packet["inputs"]).Properties()) inputs[p.Name]=w.AddColumn(p.Value.ToObject<double[]>());
var scratch=new JObject();
var reasons=new JArray();
var mf=48d/52;
var city=NativeMigration.City(w,reasons,scratch,inputs,mf);
var output=new JObject();
foreach(var p in city.Properties()) output[p.Name]=new JArray(w.Column<double>(p.Value));
var clone=w.Fork();
var copy=new JObject{["first"]=true};
foreach(var p in ((JObject)packet["inputs"]).Properties()) copy[p.Name]=clone.AddColumn(p.Value.ToObject<double[]>());
var planned=NativeMigration.CheckPlans(clone,copy,mf);
NativeMigration.Run(w,reasons,scratch,inputs,mf);
Console.Write(new JObject{["planned"]=planned,["state"]=w.Capture().State,["city"]=output,["reasons"]=reasons}.ToString(Newtonsoft.Json.Formatting.None));

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        public static JArray CheckPlans(NativeWorld w,JObject inputs,double mf)
        {
            var exits=new Departures();
            var travel=Plans(w,NativeData.Tables(w.Data),inputs,mf,exits);
            if((bool)w.State["pop"]["switch"]["overseas"])
                PlanOverseas(w,new JArray(),new JObject(),inputs,mf,travel,exits,SeaRoutes(w,NativeData.Tables(w.Data),w.Data["populationMeta"]));
            var result=new JArray();
            foreach(var e in exits.Domestic)
                result.Add(JObject.FromObject(new {
                    kind="move",s=e.Source,p=e.Profession,g=e.Group,t=e.Destination,q=e.Target,
                    take=new[]{e.Child,e.Work,e.Old},xw=e.Xw,gap=e.Gap,pHome=e.Home,pDest=e.Pay,
                    cost=e.Cost,chain=e.Chain,land=e.Land,room=e.Room
                }));
            foreach(var e in exits.Overseas) result.Add(e.Export());
            return result;
        }
    }
}
