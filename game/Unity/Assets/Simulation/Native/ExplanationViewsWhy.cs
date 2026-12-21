#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        partial void Why(string route,string id,ref JObject result)
        {
            if(route=="problems" || route=="why")
            {
                result=Problems();
                if(route=="why")
                {
                    foreach(var group in result["groups"])
                        foreach(var row in group["rows"])
                        {
                            row["formattedSize"]=Fmt((string)row["unit"],(double)row["size"]);
                            if(row["trail"]?["links"] is JArray links)
                                foreach(var link in links) DisplayLink(link,true);
                        }
                    var attention=new JObject();
                    foreach(var note in (Journal?.Notes??new JArray()).Where(x=>(bool?)x["mine"]!=false &&
                        (bool?)(x["info"] as JObject)?["bar"]==true && WhyWeek-((int?)x["week"]??0)<=13)
                        .GroupBy(x=>(string)x["kind"]).Select(g=>g.Last()))
                    {
                        string index=(string)note["index"];
                        attention[index]=WhyTrail((string)note["whyRef"]??"alert:"+index);
                    }
                    result["attention"]=attention;
                }
                return;
            }
            if(route!="drawer")return;
            result=WhyRaw(id);
            if(result["trail"] is JObject viewed)WhyDisplay(viewed);
        }

        JObject WhyRaw(string id)
        {
            JObject result;
            var trail=new JObject {["links"]=new JArray(),["also"]=new JArray(),["stop"]="start",["acts"]=new JArray()};
            if(id.StartsWith("explain:",StringComparison.Ordinal)) WhyExplain(id.Substring(8),trail);
            else if(id.StartsWith("reason:",StringComparison.Ordinal))
            {
                var parts=id.Split(':');
                if(parts.Length<3 || !int.TryParse(parts[1],out int week) || !int.TryParse(parts[2],out int i) ||
                    !(Journal?.ReasonAt(week,i) is JObject rec)) {result=new JObject {["expired"]=true};return result;}
                WhyRecord(rec,i,trail);
            }
            else if(id.StartsWith("alert:",StringComparison.Ordinal) || id.Length>0 && id.All(char.IsDigit))
            {
                if(!int.TryParse(id.Replace("alert:",""),out int i) || !(Journal?.Note(i) is JObject alert))
                    {result=new JObject {["expired"]=true};return result;}
                WhyAlert(alert,trail);
            }
            else throw new ArgumentException($"why: ref \"{id}\" (use an alert index, explain:<id> or reason:<week>:<i>)");
            var links=WhyLinks(trail);
            trail["links"]=new JArray(links.Take(1).Concat(links.Skip(1).Take(4).OrderByDescending(x=>(int?)x["week"]??0)));
            if(links.Count>=5 && (string)trail["stop"]=="start") trail["stop"]="depth";
            trail["acts"]=new JArray(trail["acts"].OfType<JObject>());
            trail.Remove("_seen");
            return new JObject {["trail"]=trail};
        }

        void DisplayLink(JToken link,bool humanize)
        {
            if(humanize && link["label"]?.Type==JTokenType.String) link["label"]=Humanize((string)link["label"]);
            if(link["value"] is JValue v && v.Type!=JTokenType.Null && (string)link["unit"]!="word")
                link["formatted"]=Fmt((string)link["unit"],(double)v);
        }

        JObject WhyDisplay(JObject trail)
        {
            if(trail==null)return null;
            foreach(var link in trail["links"])
            {
                if(link["alert"] is JObject alert)
                    link["label"]=Journal?.Note((int)alert["index"])?["info"]?["text"]??link["label"];
                else if(link["rec"] is JObject record)
                {
                    link["value"]=null;
                    link["label"]=ProgressText.Format(world,record)["text"];
                    link["why"]=ProgressText.Why(record["because"]);
                }
            }
            foreach(var link in trail["links"].Concat(trail["also"]))
                DisplayLink(link,!(link["rec"] is JObject || link["alert"] is JObject));
            foreach(var b in trail["because"] as JArray??new JArray())
            {
                b["label"]=ProgressText.FactorLabel((string)b["factor"]);
                double v=(double?)b["value"]??double.NaN;
                string text=!FiniteNumber(v)?"":Math.Abs(v)>=100?JsRound(v).ToString(System.Globalization.CultureInfo.InvariantCulture):
                    Math.Abs(v)>=1?Fixed(v,1):v==0?"0":Fixed(v,3);
                b["text"]=text.Replace('-','−');
            }
            return trail;
        }

        JObject WhyBuilding(string id) => w["buildings"].OfType<JObject>().FirstOrDefault(b=>(string)b["id"]==id);

        void WhyExplain(string id,JObject trail)
        {
            int split=id.IndexOf(':');
            string kind=split<0?id:id.Substring(0,split), args=split<0?"":id.Substring(split+1);
            string[] keys=args.Split(':');
            if(WhyWatch(kind,keys[0],id,trail))return;
            if(kind=="price" && keys.Length>=2)
            {
                int s=WhyIndex("states",keys[0]),g=WhyIndex("goods",keys[1]);
                if(s>=0 && g>=0)WalkPrice(s,g,trail);
                else WalkService(s,keys[1],trail,Recipes.Shared(NativeData.Tables(t)).ServiceIndex(keys[1])>=0);
                return;
            }
            if(kind=="bprofit" && WhyBuilding(args) is JObject firm) {WalkBuilding(firm,trail);return;}
            if(kind=="conf" && w["banks"] is JObject && WhyIndex("nations",keys[0])>=0)
            {WhyConf(WhyIndex("nations",keys[0]),trail);return;}
            if(kind=="fed" && WhyFed(WhyIndex("states",keys[0]),null,trail)) return;
            if(kind=="unrest" && WhyUnrest(WhyIndex("nations",keys[0]),trail))return;
            if(kind=="buse")
            {
                var b=WhyBuilding(args)??(int.TryParse(keys[0],out int i)?At(w["buildings"],i) as JObject:null);
                if(b!=null)
                {
                    double use=Math.Min(1,Math.Max(0,(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1)));
                    string label="Use of "+WhyName("buildings",(string)b["type"])+" in "+WhyState((int)b["state"]);
                    WhyLinks(trail).Add(WhyLink(WhyWeek,"gauge",label,use,"pct","explain:buse:"+b["id"]));
                    CauseStep(b,trail);return;
                }
            }
            WhyLinks(trail).Add(WhyLink(WhyWeek,"info",id,null,"word","explain:"+id));
            trail["stop"]="start";
        }

        void WhyRecord(JObject rec,int index,JObject trail)
        {
            string kind=(string)rec["kind"],act=(string)rec["act"];
            var link=WhyRec(rec,"info",kind+" "+act);
            link["ref"]=$"reason:{rec["week"]}:{index}";
            var data=new JObject();
            foreach(string field in new[]{"week","kind","act","actor","target","amount","where","because"})data[field]=rec[field];
            link["rec"]=data;WhyLinks(trail).Add(link);
            var because=new JArray();
            foreach(var factor in (rec["because"] as JArray??new JArray()).OfType<JObject>().Where(f=>(string)f["factor"]!=null).Take(6))
            {
                var value=factor["value"];
                because.Add(new JObject {["factor"]=(string)factor["factor"],
                    ["value"]=value?.Type==JTokenType.Integer||value?.Type==JTokenType.Float?value:null});
            }
            trail["because"]=because;
            bool decision=kind is "central" or "bond" or "ai" or "law" or "politics" ||
                (kind+"."+act) is "invest.build" or "invest.hold" or "trade.route" or "trade.blocked" or "crisis.card";
            trail["stop"]=decision?"decision":"event";
            if(decision){if(because.Count==0)trail["leaf"]=true;return;}
            var actor=rec["actor"] as JObject;var target=rec["target"] as JObject;
            string a=(string)actor?["type"],k=(string)target?["type"];
            if(kind is "finance" or "produce" or "default")
            {
                string bid=a=="building"?(string)actor["id"]:k=="building"?(string)target["id"]:null;
                if(bid!=null && WhyBuilding(bid) is JObject b)
                {
                    int g=kind=="produce" && act=="short" && k=="good"?WhyIndex("goods",target["id"]):-1;
                    if(g<0)WalkBuilding(b,trail);
                    else if(RunLink(b,trail,null,false))WalkPrice((int)b["state"],g,trail);
                    return;
                }
            }
            int s=a=="state"?WhyIndex("states",actor["id"]):-1;
            if((kind=="ration"||kind=="price") && s>=0 && (k=="good"||k=="service"))
            {
                if(k=="good")WalkPrice(s,WhyIndex("goods",target["id"]),trail);
                else WalkService(s,(string)target["id"]??"",trail,true);
                return;
            }
            if(kind=="pop" && WhyFed(s,null,trail))return;
            if(kind=="bank" && (a=="bank"||a=="nation") && w["banks"] is JObject)
            {
                int n=WhyIndex("nations",actor["id"]);
                if(Row("nations",n)!=null){WhyConf(n,trail);return;}
            }
            trail["leaf"]=true;
        }

        bool WhyWatch(string kind,string key,string id,JObject trail)
        {
            if(kind=="unrest" && WhyIndex("states",key)<0)return false;
            if(!(kind is "unrest" or "mood" or "jobless" or "balance" or "voice" or "relations" or "rp" or "deaths" or "migration" or "literacy" or "verdict"))return false;
            JObject entry;
            try { entry=Explain(id); } catch(ArgumentException){return false;}
            string unit=(string)entry["unit"];
            WhyLinks(trail).Add(WhyLink(WhyWeek,(string)entry["icon"],(string)entry["title"],entry["value"],unit,"explain:"+id));
            var lines=entry["lines"] as JArray??new JArray();
            var parts=lines.Take(lines.Count-((int?)entry["extraInfo"]??0)).Where(x=>(double?)x["value"]>0).ToList();
            double total=parts.Sum(x=>(double)x["value"]);
            bool top=true;
            foreach(var part in parts.OrderByDescending(x=>(double)x["value"]/total))
            {
                double share=(double)part["value"]/total;
                if(!top && share<.2)break;
                string reference=string.IsNullOrEmpty((string)part["link"])?null:"explain:"+part["link"];
                string label=part["label"]+" ("+JsRound(share*100)+"%)",term=(string)part["key"];
                JObject record=null;
                if(top && kind=="unrest")
                {
                    if(term=="fired")reference="explain:jobless:"+key;
                    if(term=="hunger")reference="explain:fed:"+key;
                    if(term=="events")record=Journal?.Reasons(new[]{"politics","bank","law"},WhyWeek-26,1).First as JObject;
                }
                if(top && kind=="mood")
                {
                    if(term=="tax"||term=="budget")reference="explain:balance:"+key;
                    if(term=="phase")reference="explain:phase:"+key;
                    if(term is "law" or "memory" or "custom")record=Journal?.Reasons(new[]{"law","politics"},WhyWeek-52,1).First as JObject;
                }
                (top?WhyLinks(trail):WhyAlso(trail)).Add(WhyLink(WhyWeek,(string)part["icon"],label,
                    (double)part["sign"]*(double)part["value"],unit,record==null?reference:null));
                if(record!=null)
                {
                    WhyLinks(trail).Add(WhyRec(record,"scroll",record["kind"]+" "+record["act"]));
                    trail["stop"]=kind=="unrest"?"event":(string)record["kind"]=="law"?"law":"decision";
                }
                top=false;
            }
            return true;
        }
    }
}
#endif
