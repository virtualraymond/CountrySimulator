using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        static string EffectText(string format,double value)
        {
            if(format=="flag") return "yes";
            double amount=Math.Floor((format=="add"?10:1000)*value+.5)/10;
            string sign=amount<0?"-":amount>0||format=="add"?"+":"";
            return sign+Math.Abs(amount).ToString("0.#",CultureInfo.InvariantCulture)+(format=="add"?"":"%");
        }
        static JObject PrinciplesView(NativeWorld w,int me,JObject led,GameTables tables)
        {
            var rules=w.Data["politicsConstants"]["PRINCIPLES"];
            var groups=(JObject)rules["GROUPS"];
            var levels=led?["principles"] as JObject??new JObject();
            int Level(string id)=>Scalar.OptionalInteger(levels[id])??0;
            int Wait(JToken week)=>Math.Max(0,13-(Week(w)-(Scalar.OptionalInteger(week)??-1000000000)));
            string Code(bool adopt,string group,string into=null)=>Check(w,adopt?"adoptPrinciple":"changePrinciple",me,-1,
                into==null?new JObject{["group"]=group}:new JObject{["group"]=group,["into"]=into},tables);
            var result=new JArray();
            foreach(var property in groups.Properties())
            {
                string id=property.Name;
                var group=property.Value;
                int held=Level(id);
                JObject change=null;
                if(led!=null&&held>0)
                {
                    var into=new JArray();
                    foreach(var other in groups.Properties().Where(x=>Level(x.Name)==0))
                        into.Add(new JObject{["id"]=other.Name,["name"]=other.Value["name"],["code"]=Code(false,id,other.Name)});
                    change=new JObject{["remove"]=Code(false,id),["weeksLeft"]=Wait(led["groupWeek"]?[id]),["into"]=into};
                }
                var blocks=new JArray();
                foreach(JObject block in group["levels"])
                {
                    int level=blocks.Count+1;
                    var effects=new JArray();
                    foreach(var p in block.Properties())
                    {
                        var entry=rules["EFFECTS"][p.Name];
                        effects.Add(new JObject{["key"]=p.Name,["label"]=entry["label"],["v3"]=entry["v3"],["value"]=p.Value,
                            ["text"]=EffectText(Scalar.Text(entry["fmt"]),Scalar.Real(p.Value))});
                    }
                    var none=new JArray(group["none"].Where(x=>Scalar.Integer(x[0])==level).Select(x=>new JObject{["v3"]=x[1],["why"]=x[2]}));
                    blocks.Add(new JObject{["level"]=level,["effects"]=effects,["none"]=none});
                }
                result.Add(new JObject{["id"]=id,["name"]=group["name"],["v3"]=group["v3"],["level"]=held,
                    ["weight"]=led==null?(double?)null:held>0?1000:Math.Floor(Weight(w,me,levels,id)+.5),
                    ["adopt"]=led==null?null:new JObject{["code"]=Code(true,id),["cost"]=held==0&&Scalar.OptionalInteger(led["free"])>0?0:1},
                    ["change"]=change,["levels"]=blocks});
            }
            return new JObject{["max"]=4,["cost"]=1,["cooldown"]=13,["top"]=3,["mandates"]=led?["mandates"]??0,["free"]=led?["free"]??0,
                ["weeksLeft"]=led==null?0:Wait(led["principleWeek"]),["groups"]=result};
        }
    }
}
