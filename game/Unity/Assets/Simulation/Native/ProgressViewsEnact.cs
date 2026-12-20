using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ProgressViews
    {
        double WeeklyCost()
        {
            double output=At(state["nations"]["outputYear"],n);
            if (output>0) output/=52;
            else
            {
                output=0;
                var owners=world.Column<int>(state["states"]["nation"]);
                int goods=(int)state["dims"]["nGoods"];
                for (int s=0;s<owners.Length;s++) if (owners[s]==n)
                    for (int g=0;g<goods;g++)
                    {
                        int i=s*goods+g;
                        output+=At(state["flows"]["made"],i)*At(state["markets"]["price"],i);
                    }
            }
            return .006*output*At(state["politics"]["campaignCostMult"],n);
        }
        string Group(int i) => (string)data["interest_groups"]?["rows"]?[i]?["name"] ?? (string)data["politicsConstants"]["G"][i];
        string Resolve(JObject card,string text)
        {
            var unit=card["unit"];
            return Regex.Replace(text,@"\{(\w+)(?::([^|}]*)\|([^}]*))?\}('s)?",m=>
            {
                string k=m.Groups[1].Value, suffix=m.Groups[4].Value;
                if (k=="A" || k=="B")
                {
                    int? g=(int?)unit["roles"]?[k];
                    if (!g.HasValue) return "";
                    if (m.Groups[2].Success) return m.Groups[3].Value+suffix;
                    string name=Group(g.Value), before=text.Substring(0,m.Index);
                    if (name.StartsWith("The ",StringComparison.Ordinal))
                    {
                        if (Regex.IsMatch(before,@"\b(the|a|an)( \w+){0,2} $",RegexOptions.IgnoreCase)) name=name.Substring(4);
                        else if (!Regex.IsMatch(before,"(^|[.!?:]\\s*|[\"“]\\s*)$")) name="the"+name.Substring(3);
                    }
                    return name+(suffix!="" && name.EndsWith("s",StringComparison.Ordinal)?"'":suffix);
                }
                if (k=="law" || k=="current")
                {
                    int lg=(int)unit["lg"];
                    int target=k=="law"?(int)unit["target"]:(int)At(state["politics"]["law"],n*(int)data["politicsConstants"]["NLG"]+lg);
                    var info=data["lawInfo"];
                    int row=(int)info["rowOf"][lg][target];
                    return ((string)info["rows"][row]["name"]??(string)info["ids"][row])+suffix;
                }
                return ((string)data["nations"]["rows"][n]["name"]??nation)+suffix;
            });
        }
        List<JObject> EnactLabels(JObject enact,JObject card)
        {
            var result=new List<JObject>();
            foreach (var option in enact["options"])
            {
                var lines=new List<string>();
                var tones=new List<string>();
                foreach (var effect in option["effects"])
                {
                    int before=lines.Count;
                    Effect(lines,card,effect);
                    string Tone(double x)=>x>0?"pos":"neg";
                    if (effect["enact"] is JObject mod)
                    {
                        foreach (string k in new[]{"success","speed"}) if (((double?)mod[k]??0)!=0) tones.Add(Tone((double)mod[k]));
                    }
                    else if (lines.Count>before)
                    {
                        string tone="neutral";
                        if (Exists(effect["phase"])) tone=Tone((double)effect["phase"]);
                        if (Exists(effect["setback"])) tone=Tone(-(double)effect["setback"]);
                        if (Exists(effect["approval"])) tone=Tone((double)effect["approval"]["value"]);
                        if (Exists(effect["turmoil"])) tone=(double)effect["turmoil"]>0?"neg":"pos";
                        tones.Add(tone);
                    }
                }
                result.Add(new JObject { ["id"]=((char)('A'+result.Count)).ToString(),["label"]=Resolve(card,(string)option["text"]),
                    ["chips"]=new JArray(lines),["chipTones"]=new JArray(tones) });
            }
            return result;
        }
        void Effect(List<string> lines,JObject card,JToken effect)
        {
            string Who(string who)
            {
                if (who=="A" || who=="B") return Group((int)card["unit"]["roles"][who]);
                int i=Array.IndexOf(data["politicsConstants"]["G"].Values<string>().ToArray(),who);
                return i>=0?Group(i):who=="all"?"Every group":who=="supporters"?"Supporting groups":"Opposing groups";
            }
            string Num(double x)=>x.ToString(CultureInfo.InvariantCulture);
            string Sign(double x)=>x<0?"−":"+";
            string Pct(double x)=>Num(Math.Floor(Math.Abs(x)*1000+.5)/10)+"%";
            string Span(double weeks)=>weeks>=104?Num(Math.Floor(weeks/52*10+.5)/10)+" years":weeks>=52?"1 year":Num(weeks)+" weeks";
            if (effect["enact"] is JObject mod)
            {
                double success=(double?)mod["success"]??0, speed=(double?)mod["speed"]??0;
                if (success!=0) lines.Add("Success "+Sign(success)+Pct(success));
                if (speed!=0) lines.Add("Checkpoints "+Pct(speed)+(speed>0?" faster":" slower"));
            }
            else if (effect["approval"] is JObject a)
            {
                double x=(double)a["value"];
                lines.Add(Who((string)a["who"])+" approval "+Sign(x)+Num(Math.Abs(x))+" for "+Span((double)a["weeks"]));
            }
            else if (effect["org"] is JObject org)
            {
                double x=(double)org["mult"];
                lines.Add(Who((string)org["who"])+" organisation "+Sign(x)+Pct(x)+" for "+Span((double)org["weeks"]));
            }
            else if (effect["pay"] is JObject pay)
            {
                double k=(double)pay["k"];
                lines.Add("Treasury pays "+Who((string)pay["who"])+" "+Num(k)+" weeks of enactment cost (£"+Num(Math.Floor(k*WeeklyCost()+.5))+")");
            }
            else foreach (var key in new[]{"phase","setback","turmoil"})
            {
                if (!Exists(effect[key])) continue;
                double x=(double)effect[key];
                string delta=Sign(x)+Num(Math.Abs(x));
                lines.Add(key=="turmoil"?"Turmoil "+delta:delta+" "+key);
            }
        }
    }
}
