using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ContextViews
    {
        sealed partial class Menu
        {
            double At(JToken field,int index,double fallback=0)
            {
                if(field is JArray a) return index>=0 && index<a.Count?(double)a[index]:fallback;
                if(!(field is JObject)) return fallback;
                var array=world.Column(field);
                return index>=0 && index<array.Length?Convert.ToDouble(array.GetValue(index)):fallback;
            }
            static string Money(double x)=>StatusViews.Format(x,"money");
            static string Pct(double x)=>StatusViews.Format(x,"pct");

            void Country(string id)
            {
                int other=t["nations"].IndexOf(id);
                var d=state["diplo"];
                void Send(string label,string ic,string tip,string kind,JObject args)
                {
                    var row=Item(label,ic,Action("send",new JObject {["kind"]=kind,["args"]=args}));
                    row["tip"]=tip; items.Add(row);
                }
                if(other>=0 && d is JObject)
                {
                    int index=me*t["nations"].Count+other;
                    double rel=At(d["rel"],index,double.NaN);
                    bool active=At(d["embassy"],index)==1;
                    if(active||NativeDiplomacy.CheckEmbassy(world,me,other)==null)
                    {
                        string cost=Money(NativeDiplomacy.EmbassyCost(world,me))+" a week";
                        string tip="An embassy lifts relations by 0.21 a week, up to +50 in all, for "+cost+"; the goodwill earned stays when it ends.";
                        if(active) Send("Recall embassy","close","Stop paying "+cost+". The goodwill earned stays. "+tip,"recallEmbassy",Action("to",id));
                        else Send("Improve relations","diplomacy",tip,"improveRelations",Action("to",id));
                    }
                    bool Propose(string kind,int need,bool held,string label,string ic,string tip)
                    {
                        if(held||!(rel>=need)) return false;
                        var code=NativeDiplomacy.CheckPropose(world,me,other,kind);
                        if(code!=null && code!="relations") return false;
                        Send("Propose "+label,ic,tip,"proposeAgreement",new JObject {["to"]=id,["kind"]=kind});
                        return true;
                    }
                    var level=At(d["agree"],index);var ally=At(d["ally"],index);
                    if(!Propose("pact",40,level==2,"Trade Agreement","trade","Tariffs between you cut to ×0.4 both ways."))
                        Propose("treaty",20,level==1||level==2,"Treaty","scroll","Tariffs between you cut to ×0.7 both ways.");
                    if(!Propose("alliance",60,ally==2,"Alliance","diplomacy","A full alliance: relations rise (+30 to the relations target) and your claim power joins theirs."))
                        Propose("guarantee",40,ally>0,"Guarantee","shield","You guarantee their independence: relations rise (+25 to the relations target) and claims on them are harder.");
                    if(rel>=-40 && d["wars"].Any(x=>((int)x["a"]==me&&(int)x["b"]==other)||((int)x["a"]==other&&(int)x["b"]==me)))
                        Send("Truce","diplomacy","Offer a truce: ends the tariff war if they accept (relations −40 or more).","truce",Action("with",id));
                }
                var overrides=state["trade"]?["overrides"] as JArray??new JArray();
                var own=overrides.FirstOrDefault(o=>(string)o["kind"]=="embargo"&&(string)o["nation"]==nation&&(string)o["target"]==id&&((int?)o["until"]??week+1)>week);
                if(own!=null) Send("Lift embargo","barred-gate","Lift your embargo: trade with them may open again.","override",Action("cancel",overrides.IndexOf(own)));
                else Send("Embargo","barred-gate","Stops all trade with them for 26 weeks; relations target −35 while it lasts. Lift or renew it on the Trade screen.",
                    "override",new JObject {["kind"]="embargo",["target"]=id});
            }

            bool Known(string tech)
            {
                if(!t.Has("techs") || t["techs"].Count==0 || state["nations"]["tech"]==null) return true;
                int i=t["techs"].IndexOf(tech);
                return i>=0 && At(state["nations"]["tech"],me*t["techs"].Count+i)==1;
            }
            JObject Duty(string good,int g,string name)
            {
                if(!new[]{"sugar","tea","coffee","tobacco","liquor","wine"}.Contains(good))
                    return Item("Add Consumption Tax","tax",null,"not dutiable");
                var f=state["fiscal"];
                bool on=At(f?["on"],me*5+2)==1;
                if(f?["on"]!=null && !(t.Has("techs")?Known("T-28"):At(f["testTech"],me*5+2,1)==1))
                    return Item("Add Consumption Tax","tax",null,"locked: needs a technology");
                double rate=g<0?0:At(f?["duty"],me*t["goods"].Count+g);
                string pct=Math.Floor(rate*100+.5)+"%";
                var item=Item(rate>0?"Remove Consumption Tax ("+pct+")":"Add Consumption Tax (10%)","tax",
                    Action("duty",new JObject {["good"]=good,["rate"]=rate>0?0:.1}));
                item["tip"]=rate>0?(on?"Ends the "+pct+" duty on "+name+" that households pay":
                    "Consumption duties are switched off in Money → Budget; this clears the "+pct+" rate set on "+name):
                    "A 10% duty on what households spend on "+name+(on?"":". Consumption duties are switched off: switch them on in Money → Budget for it to be collected");
                return item;
            }
            static readonly string[] StepNames={"Maximum Subventions","High Subventions","Low Subventions","No Tariffs or Subventions","Low Tariffs","High Tariffs","Maximum Tariffs"};
            JObject Tariff(string good,int g,bool import)
            {
                var nations=state["nations"];
                string dir=import?"import":"export",suffix=import?"Imp":"Exp";
                int law=(int)At(nations["tariffLevel"],me),index=me*t["goods"].Count+g;
                string label=new[]{"Free Trade","Mercantilism","Protectionism"}[law];
                int current=(int)At(nations["tariff"+suffix],index),start=(int)At(nations["tariff"+suffix+"Wk"],index,-1000000);
                bool cooling=start>-1000000 && week-start<13,locked=cooling && week-start>1;
                double net=At(nations["duty"+suffix],index);
                var steps=new JArray();
                for(int level=-3;level<=3;level++)
                {
                    double cap=law==0&&level>0?0:law==1&&(import==(level<=0))?.2:.5;
                    double frac=new[]{0,.25,.5,1}[Math.Abs(level)];
                    string off=locked?"Locked until week "+(start+13):level!=0&&cap==0?label+" allows no "+dir+(level>0?" tariffs":" subventions"):null;
                    string name=StepNames[level+3];
                    steps.Add(new JObject {["level"]=level,["name"]=name,["icon"]=level<0?"push-arrow":level>0?"tax":"cross",
                        ["tone"]=level<0?"pos":level==0?"neutral":level==3?"neg":"warn",["frac"]=frac,["pressed"]=level==current,["off"]=off,
                        ["tip"]=name+(off!=null&&current!=level?". "+off:level==0?"":": "+Pct(cap*frac)+" ("+label+" cap "+Pct(cap)+")")});
                }
                return new JObject {["tariff"]=dir,["good"]=good,["flow"]=Math.Abs(net)>.0005?(net>0?"+":"−")+Money(Math.Abs(net)):"",
                    ["lock"]=locked?Math.Max(1,start+13-week)+"w":cooling?"Undo until week "+(start+1):"",["steps"]=steps};
            }
        }
    }
}
