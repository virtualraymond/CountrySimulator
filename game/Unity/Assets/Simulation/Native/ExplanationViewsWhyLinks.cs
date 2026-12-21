#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        int WhyWeek => (int)w["week"];
        int WhyIndex(string table,JToken key) => key?.Type==JTokenType.Integer?(int)key:
            key?.Type==JTokenType.String?(int?)t[table]?["index"]?[(string)key]??-1:-1;
        string WhyState(int s) => (string)Row("states",s)?["name"]??(string)Row("states",s)?["id"];
        string WhyName(string table,string id) => (string)Row(table,WhyIndex(table,id))?["name"]??id;
        static JObject WhyLink(int week,string icon,string label,JToken value,string unit,string reference) =>
            new JObject {["week"]=week,["icon"]=icon,["label"]=label,["value"]=value,["unit"]=unit,["ref"]=reference};
        static JObject WhyRec(JObject rec,string icon,string label) =>
            WhyLink((int)rec["week"],icon,label,rec["amount"],"qty",
                (int?)rec["i"]==null?null:$"reason:{rec["week"]}:{rec["i"]}");
        static JArray WhyLinks(JObject trail) => (JArray)trail["links"];
        static JArray WhyAlso(JObject trail) => (JArray)trail["also"];
    }
}
#endif
