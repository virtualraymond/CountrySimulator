using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Reuse the census column cache and household measures for one settled snapshot.
    public sealed partial class PopulationViews
    {
        public static JObject MapMode(NativeWorld w,int nation,string panel)
        {
            var reader=new PopulationViews();
            reader.Bind(w,nation);
            return reader.MapProjection(panel.Split('/'));
        }

        JObject MapProjection(string[] path)
        {
            string mode=path[1], selected=path.ElementAtOrDefault(2)??"";
            var x=world.State;
            var states=new JArray();
            var legend=new JArray();
            var links=new JArray();
            var seen=new HashSet<string>();
            var palette=new[]{"#a74442","#d58b49","#c6b889","#79a486","#387e75"};
            var categories=new[]{"#47899a","#d49752","#926a96","#8f9b53","#b8684f","#5273aa","#c4b573","#578266","#a74d68"};
            string note="";
            void Key(string band,string word,string color)
            {
                if(seen.Add(band))legend.Add(new JObject { ["band"]=band,["word"]=word,["color"]=color });
            }
            void Scale(params string[] words)
            {
                for(int i=0;i<words.Length;i++) Key(i.ToString(),words[i],palette[i*4/(words.Length-1)]);
            }
            string Label(JToken row)=>(string)(row["name"]??row["id"]);
            int Index(string table,string id)=>tables[table].IndexOf(id) switch { -1=>tables[table].Count, var i=>i };
            int nn=tables["nations"].Count;
            var markets=x["markets"];
            var legs=x["legs"];
            var diplo=x["diplo"] as JObject;
            var valuesByState=new double[ns];
            var extra=new double[ns];
            var count=new int[ns];
            var investor=new Dictionary<string,JToken>();
            var leaders=new Dictionary<int,int>();
            var supply=mode is "workers" or "wages" ? new NativeLabour.WorkerSupply(world) : default;
            int hands=Index("professions","hands"), farmers=Index("professions","farmers"), peasants=Index("professions","cottagers");
            int good=Index("goods",selected), profession=Index("professions",selected);
            if(good>=ng)good=0;
            if(profession>=np)profession=hands<np?hands:0;
            double reference=0,min=0,max=0;
            var par=x["nations"]["par"] is JObject rates?world.Column<double>(rates):null;
            double Fx(int state)=>owners[state]<0?1:Tariffs.FxRate(par,owners[state],me);
            var ranks=new Dictionary<double,int>();
            var phases=new[]{"Recovery","Expansion","Overheating","Panic","Depression"};
            switch(mode)
            {
                case "orbits":
                    if(diplo?["blocs"] is JArray blocs)
                        foreach(var bloc in blocs)foreach(int member in bloc["members"].Values<int>())leaders[member]=(int)bloc["leader"];
                    Key("none","Independent","#827d71");
                    break;
                case "relations": Scale("Hostile","Cool","Neutral","Friendly","Close"); break;
                case "resources": Scale("No special resources","Crops","Deposits or special sites"); break;
                case "weather": Scale("Under 85%","85–95%","95–105%","105–115%","115%+");break;
                case "confidence":
                    for(int i=0;i<5;i++)Key(i.ToString(),phases[i],palette[new[]{3,4,2,0,1}[i]]);
                    break;
                case "prices":
                case "wages":
                {
                    bool price=mode=="prices";
                    selected=(string)tables[price?"goods":"professions"][price?good:profession]["id"];
                    bool cleared=false;
                    if(price)for(int i=0;i<ns*ng&&!cleared;i++)cleared=Num(markets,"supply",i)+Num(markets,"demand",i)>0;
                    for(int s=0;s<ns;s++)
                    {
                        int i=s*ng+good;
                        if(price && cleared && Num(markets,"supply",i)+Num(markets,"demand",i)<=0)continue;
                        if(!price && supply.At(s,profession)<=0)continue;
                        valuesByState[s]=(price?Num(markets,"price",i):Num(L,"wage",s*np+profession))*Fx(s);
                    }
                    var sorted=valuesByState.Where(v=>v>0).OrderBy(v=>v).ToArray();
                    if(sorted.Length>0)reference=(sorted[(sorted.Length-1)/2]+sorted[sorted.Length/2])/2;
                    note="Compared with the continental median.";
                    if(price && path.ElementAtOrDefault(3)=="capital")
                    {
                        int capital=Index("states",(string)tables["nations"][me]["capital"]);
                        if(capital<ns && valuesByState[capital]>0){reference=valuesByState[capital];note="Compared with your capital.";}
                        else note="No capital market. Using the continental median.";
                    }
                    if(price)Array.Reverse(palette);
                    Scale("Under 75%","75–90%","90–115%","115–130%","130%+");
                    break;
                }
                case "output":
                {
                    for(int s=0;s<ns;s++)
                    {
                        for(int i=s*ng;i<(s+1)*ng;i++)valuesByState[s]+=Num(x["flows"],"made",i)*Num(markets,"price",i);
                        valuesByState[s]*=Fx(s);
                    }
                    var sorted=valuesByState.Where(v=>v>0).OrderBy(v=>v).ToArray();
                    for(int i=0;i<sorted.Length;i++)ranks[sorted[i]]=(int)Math.Ceiling(5.0*(i+1)/sorted.Length)-1;
                    Scale("Lowest fifth","Second","Middle","Fourth","Top fifth");
                    break;
                }
                case "industry":
                case "foreign":
                case "room":
                {
                    if(mode=="room")
                    {
                        int type=Index("buildings",selected);
                        if(type>=tables["buildings"].Count)type=0;
                        var row=tables["buildings"][type];
                        selected=(string)row["id"];
                        foreach(var r in BuildingViews.Investors(world,me,selected,row)["states"])investor[(string)r["state"]]=r;
                        Scale("Loss","Below hurdle","No forecast","Meets hurdle");
                        Key("full","Full","#635652");Key("absent","Unavailable","#898479");
                    }
                    else if(mode=="foreign")Scale("None","Under 10%","10–25%","25–50%","50%+");
                    else Scale("Over 5% idle","Running");
                    foreach(var b in x["buildings"])
                    {
                        if(Scalar.OptionalFlag(b["closed"])==true)continue;
                        int s=BuildingMetrics.StateOf(b);
                        if(s<0 || s>=ns)continue;
                        if(mode=="industry")
                        {
                            double cap=(double?)b["capacity"]??0;
                            valuesByState[s]+=cap;
                            extra[s]+=cap*(1-(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??0));
                            count[s]++;
                        }
                        else if(!BuildingMetrics.Plot(b))
                        {
                            if(mode=="room")
                            {
                                if(BuildingMetrics.KindOf(b)==selected)valuesByState[s]+=(double?)b["levels"]??(double?)b["built"]??0;
                            }
                            else
                            {
                                double book=Math.Max(0,(double?)b["book"]??0);
                                int owner=(int?)b["ownerNation"]??-1;
                                valuesByState[s]+=book;
                                if(owner>=0 && owner!=owners[s])extra[s]+=book;
                            }
                        }
                    }
                    break;
                }
                case "freight":
                case "railways":
                case "bottlenecks":
                {
                    var recipesForMap=Recipes.Shared(tables);
                    int haul=recipesForMap.ServiceIndex("haulage");
                    for(int s=0;s<ns;s++)
                    {
                        if(mode=="freight" && haul>=0)
                        {
                            int i=s*recipesForMap.ServiceCount+haul;
                            valuesByState[s]=Num(x["services"],"price",i);
                            extra[s]=Num(x["services"],"band",i);
                        }
                        if(mode=="bottlenecks")for(int j=0;j<4;j++)
                        {
                            double held=Num(legs,"held",4*s+j);
                            if(held>=.5)valuesByState[s]+=held;
                        }
                    }
                    var ids=tables.Rows("states").Select((r,i)=>(id:(string)r["id"],i)).ToDictionary(p=>p.id,p=>p.i);
                    int l=-1;
                    if(tables.Has("legs"))foreach(var leg in tables.Rows("legs"))
                    {
                        l++;
                        if(!ids.TryGetValue((string)leg["from"],out int a)||!ids.TryGetValue((string)leg["to"],out int b))continue;
                        double qty=0;
                        if(mode=="railways")
                        {
                            qty=Num(legs,"railOwn",l*2)+Num(legs,"railOwn",l*2+1);
                            if(qty<=0)qty=Num(legs,"railLevels",l);
                            valuesByState[a]+=qty;valuesByState[b]+=qty;
                        }
                        else for(int j=mode=="freight"?0:1;j<4;j++)qty+=Num(legs,mode=="freight"?"used":"over",6*l+j);
                        bool closed=Num(legs,"closed",l)>0;
                        if(qty>0 || closed)links.Add(new JObject { ["from"]=a,["to"]=b,["value"]=qty,["closed"]=closed });
                    }
                    min=valuesByState.Min();max=valuesByState.Max();
                    if(mode=="bottlenecks")Scale("Severe","Constrained","Clear");
                    else if(mode=="railways")Scale("No track","Connected");
                    else { Array.Reverse(palette);Scale("Lowest","Low","Middle","High","Highest"); }
                    break;
                }
                case "flows":
                    foreach(var route in NativeWorld.RouteView((x["trade"] as JObject)?["routes"]))
                    {
                        double flow=(double?)route["flow"]??0;
                        if(flow<=0 || !string.IsNullOrEmpty((string)route["blocked"]))continue;
                        int a=(int)route["src"],b=(int)route["dst"],g=(int)route["good"];
                        if(a>=0 && a<ns)valuesByState[a]+=flow;
                        if(b>=0 && b<ns)extra[b]+=flow;
                        if(a>=0 && a<ns && b>=0 && b<ns)links.Add(new JObject { ["from"]=a,["to"]=b,["value"]=flow,["good"]=tables["goods"][g]["id"],["sea"]=Scalar.OptionalFlag(route["sea"])==true });
                    }
                    Scale("Net exporter","Balanced","Net importer");break;
                case "shortages": Scale("Food or energy","Other shortages","Clear");break;
                case "living": Scale("Under 5","5–10","10–15","15–25","25+");break;
                case "literacy": Scale("Under 5%","5–15%","15–30%","30–60%","60%+");break;
                case "cottagers": Scale("Under 20%","20–40%","40–60%","60–80%","80%+");break;
                case "migration": Scale("Below −0.2%","Loss","Stable","Gain","Above 0.2%");break;
                case "jobless": Scale("Above 15%","5–15%","Up to 5%");break;
                case "unrest": Scale("50%+","25–50%","Under 25%");break;
                case "health": Scale("Above 70","40–70","Up to 40");break;
                case "famine": Scale("Famine","Some starving","Up to 0.5%");break;
            }
            for(int s=0;s<ns;s++)
            {
                int n=owners[s];
                var row=tables["states"][s];
                var result=new JObject { ["mine"]=n==me };
                states.Add(result);
                if(n>=0)
                {
                    result["nation"]=tables["nations"][n]["id"];
                    result["nationName"]=Label(tables["nations"][n]);
                }
                void Set(string band,double? value,string text,string mark=null)
                {
                    result["band"]=band;result["value"]=value;result["text"]=text;
                    if(mark!=null)result["mark"]=mark;
                }
                void Show(int band,double value,string text,bool warning=false)=>Set(band.ToString(),value,text,warning?"warning":null);
                double v=valuesByState[s],other=extra[s];
                switch(mode)
                {
                    case "political":
                    case "orbits":
                    {
                        if(n<0)break;
                        int leader=n;
                        if(mode=="orbits" && !leaders.TryGetValue(n,out leader)){Set("none",0,"Independent");break;}
                        string band="nation:"+leader,name=Label(tables["nations"][leader]);
                        Key(band,name,categories[leader%categories.Length]);
                        if(mode=="political")Set(band,n,name);
                        else
                        {
                            v=leader==n?0:Num(diplo,"leverage",leader*nn+n);
                            Set(band,v,leader==n?name+" · leader":$"{name} · {v:N0} leverage");
                        }
                        break;
                    }
                    case "relations":
                        if(n<0)break;
                        if(n==me){Key("home","Your nation","#64839c");Set("home",null,"Your nation");break;}
                        v=Num(diplo,"rel",me*nn+n);
                        Show(v< -40?0:v< -10?1:v<30?2:v<60?3:4,v,v.ToString("+0;-0;0"),v< -40);break;
                    case "terrain":
                    {
                        string terrain=(string)row["terrain"];
                        if(terrain==null)break;
                        Key(terrain,terrain,categories[seen.Count%categories.Length]);Set(terrain,null,terrain);break;
                    }
                    case "resources":
                    {
                        var list=new List<string>();
                        var deposits=row["deposits"]??row["resources"];
                        if(deposits is JArray arr)foreach(var d in arr)
                        {
                            if(((double?)(d["known"]??d["total"]??d["reserve"])??0)>0)list.Add((string)d["good"]);
                        }
                        if(deposits is JObject obj)foreach(var p in obj.Properties())if((double)p.Value>0)list.Add(p.Name);
                        if(row["allowed"] is JArray allowed)list.AddRange(allowed.Values<string>());
                        int raw=list.Count;
                        if(row["crops"] is JArray crops)list.AddRange(crops.Values<string>());
                        Show(raw>0?2:list.Count>0?1:0,list.Count,list.Count>0?string.Join(", ",list):"None");break;
                    }
                    case "weather":
                    {
                        var harvest=x["harvest"] as JObject;
                        if(harvest==null)break;
                        v=(int?)harvest["year"]>=0?Num(harvest,"q",s):1+.1*Num(harvest,"outlook",s);
                        string eventName=((int)Num(harvest,"disaster",s)) switch {1=>" · flood",2=>" · drought",3=>" · frost",_=>""};
                        Show(v<.85?0:v<.95?1:v<1.05?2:v<1.15?3:4,v,$"{v:P0}"+eventName,eventName!="");break;
                    }
                    case "confidence":
                    {
                        if(n<0 || !(x["banks"] is JObject banks))break;
                        int phase=(int)Num(banks,"phase",n);
                        v=Num(banks,"conf",n);
                        Show(phase,v,$"{phases[phase]} · {v:N2}");break;
                    }
                    case "prices":
                    case "wages":
                    {
                        if(v<=0 || reference<=0)break;
                        double r=v/reference,limit=mode=="prices"?Num(markets,"band",s*ng+good):0;
                        Set((r<.75?0:r<.9?1:r<1.15?2:r<1.3?3:4).ToString(),r-1,
                            $"{v:N2} {(mode=="prices"?"/ unit":"/ week")} · {r-1:+0%;-0%;0%}",limit>0?"ceiling":limit<0?"floor":null);
                        break;
                    }
                    case "shortages":
                    {
                        double score=0,worst=0;
                        int total=0;
                        for(int g=0;g<ng;g++)if(Num(markets,"band",s*ng+g)>0)
                        {
                            var item=tables["goods"][g];
                            double weight=((string)item["need"] is "energy" or "staple"?10:1)+1-Num(markets,"fill",s*ng+g,1);
                            if(weight>worst){worst=weight;result["good"]=item["id"];}
                            score+=weight;total++;
                        }
                        Show(worst>=10?0:total>0?1:2,score,total==1?"1 shortage":total+" shortages",worst>=10);break;
                    }
                    case "freight": Set((max>min?Math.Min(4,(int)(5*(v-min)/(max-min))):2).ToString(),v,$"{v:N2} / haulage",other<0?"below_cost":null);break;
                    case "flows": Show(v>other?0:v==other?1:2,v+other,$"{v:N1} out · {other:N1} in");break;
                    case "railways": Show(v>0?1:0,v,$"{v:N1} track levels");break;
                    case "bottlenecks": Show(v<.5?2:v>=max/3?0:1,v,$"{v:N1} turned away / week",v>=.5);break;
                    case "output": if(v>0)Show(ranks[v],v,$"{v:N0} / week");break;
                    case "foreign":
                        if(v>0){v=other/v;Show(v<=0?0:v<.1?1:v<.25?2:v<.5?3:4,v,$"{v:P1} foreign");}break;
                    case "industry":
                        if(count[s]==0)break;
                        double idle=v>0?other/v:0;
                        Show(idle>.05?0:1,idle*1e6+v,$"{v:N1} capacity · {idle:P1} idle",idle>.05);break;
                    case "room":
                    {
                        if(!investor.TryGetValue((string)row["id"],out var inv))break;
                        double? ret=(double?)inv["ret"]??(double?)inv["ownRet"],cap=(double?)inv["cap"],room=(double?)inv["room"];
                        string band=cap==0 && v==0?"absent":cap!=null && (room??0)<1?"full":
                            ret==null?"2":ret>=((double?)inv["hurdle"]??.05)?"3":ret>0?"1":"0";
                        Set(band,room>0?ret??-1:-2,$"{v:N1} built · "+(room.HasValue?$"{room:N1} free":"uncapped")+(ret.HasValue?$" · {ret:P1} / year":""));break;
                    }
                    case "unrest":
                        v=Num(x["politics"],"unrest",s);
                        Show(v>=50?0:v>=25?1:2,v,$"{v:N1}%",v>=75);break;
                    case "health":
                        if(Pop?["pressure"]==null)break;
                        v=Num(Pop,"pressure",s);
                        double slum=Num(Pop,"month",9*s+8);
                        Show(v>70?0:v>40?1:2,v,$"{v:N1} / 100 · {slum:P1} in slums",slum>.1);break;
                    case "jobless":
                        double force=Num(H,"labour",s);
                        if(force<=0)break;
                        v=Num(H,"jobless",s)/force; Show(v>.15?0:v>.05?1:2,v,$"{v:P1}",v>.15);break;
                    case "cottagers":
                    {
                        double Heads(int p)=>p<np?Num(H,"heads",s*np+p):0;
                        double c=Heads(peasants),all=c+Heads(hands)+Heads(farmers);
                        if(all>0){v=c/all;Show(Math.Min(4,(int)(v*5)),v,$"{v:P1}");}
                        break;
                    }
                    case "workers":
                    case "living":
                    case "literacy":
                    case "migration":
                    case "famine":
                    {
                        double all=0,sum=0,bonus=0;
                        int best=0;
                        if(mode=="famine" && n>=0){int player=me;me=n;bonus=FoodBonus();me=player;}
                        for(int p=0;p<np;p++)
                        {
                            int i=s*np+p;
                            double heads=mode=="workers"?supply.At(s,p):Num(H,"heads",i);
                            all+=heads;
                            if(mode=="workers" && heads>sum){best=p;sum=heads;}
                            if(mode=="living")sum+=heads*Living(i);
                            if(mode=="literacy")sum+=heads*Num(Pop,"lit",i,Num(H,"lit0",s,.3));
                            if(mode=="famine" && Num(H,"fE",i,1)+bonus<.4)sum+=heads;
                        }
                        if(all<=0)break;
                        v=sum/all;
                        if(mode=="workers")
                        {
                            string name=Label(tables["professions"][best]);
                            Key("pf:"+best,name,categories[best%categories.Length]);
                            Set("pf:"+best,v,$"{name} · {v:P1}");
                        }
                        if(mode=="living")Show(v<5?0:v<10?1:v<15?2:v<25?3:4,v,$"{v:N1} SoL",v<5);
                        if(mode=="literacy")Show(v<.05?0:v<.15?1:v<.30?2:v<.60?3:4,v,$"{v:P1}");
                        if(mode=="famine")
                        {
                            bool declared=Num(Pop,"famState",s)>0;
                            Show(declared?0:v>.005?1:2,v,$"{v:P1} starving",declared);
                        }
                        if(mode=="migration" && Pop?["month"]!=null)
                        {
                            double M(int i)=>Num(Pop,"month",s*9+i);
                            v=(M(3)+M(6)+M(7)-M(4)-M(5))/all;
                            Show(v<-.002?0:v<-.0005?1:v<=.0005?2:v<=.002?3:4,v,$"{v:P2} / month");
                        }
                        break;
                    }
                }
                if(result["band"]==null){Key("none","No data","#827d71");Set("none",null,"—");}
            }
            return new JObject { ["states"]=states,["legend"]=legend,["links"]=links,["selected"]=selected,["note"]=note,
                ["descending"]=mode is not ("relations" or "weather" or "confidence" or "living" or "wages" or "literacy" or "migration") };
        }
    }
}
