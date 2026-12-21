#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        void WhyBonds(JObject trail,int n,string id,int weeks)
        {
            var links=WhyLinks(trail);
            var records=WhyReasons("bond",weeks).Where(r=>WhyNation(r,n,id) && (double?)r["amount"]!=0).ToArray();
            foreach(var r in records.Take(5-links.Count))
                links.Add(WhyRec(r,"scroll","Bonds: "+((string)r["act"]??"").Replace('_',' ')));
            trail["stop"]=records.Length>0?"decision":"event";
        }
        static readonly string[] WhyLines={"admin","education","health","police","subsidies","infra","state_works","relief","works",
            "interest","repay","food_guarantee","export_subsidy","politics","buyout","bank_rescue","licences","embassies"};
        static readonly string[] WhyLabels={"Administration","Universities and trade schools","Health","Police","Subsidies","Infrastructure",
            "Government Construction","Relief payments","Works programme","Interest on bonds","Debt repayment","Food guarantees","Subventions",
            "Politics: campaigns, patronage, press, settlements","Nationalisation: compensation to private owners","Bank rescues","Past patent payments","Embassies"};
        void WhyAlert(JObject a,JObject trail)
        {
            var links=WhyLinks(trail);
            string kind=(string)a["kind"];
            int week=(int)a["week"], n=WhyIndex("nations",a["nation"]),s=WhyIndex("states",a["state"]);
            var first=WhyLink(week,"warning","Alert: "+kind,null,"word","alert:"+a["index"]);
            var copy=(JObject)a.DeepClone();copy.Remove("info");first["alert"]=copy;links.Add(first);
            string nation=(string)Row("nations",n)?["id"],state=(string)Row("states",s)?["id"];
            var h=w["households"];
            int ns=(int)w["dims"]["nStates"];
            void Add(string icon,string title,JToken value,string unit,string key,int? stamp=null) =>
                links.Add(WhyLink(stamp??WhyWeek,icon,title,value,unit,"explain:"+key));
            switch(kind)
            {
                case "panic":case "bank-failure":case "strain":
                    if(n>=0 && w["banks"] is JObject){WhyConf(n,trail);return;}
                    break;
                case "tax-crisis":
                    var issues=Journal?.Reasons(new[]{"bond"},WhyWeek-52,200,null,null,new[]{"issue"})??new JArray();
                    foreach(var r in issues.OfType<JObject>().Take(5-links.Count))
                        links.Add(WhyRec(r,"scroll","Bond issued ("+r["actor"]?["id"]+")"));
                    trail["stop"]=issues.Count>0?"decision":"start";return;
                case "regime-danger":case "revolution-brewing":case "revolution":case "general-strike":
                    if(WhyUnrest(n,trail))return;break;
                case "strike":case "bread-riot":case "secession-vote":
                    if(s>=0 && WhyUnrest(n,trail,s))return;break;
                case "unemployment":case "works-advice":
                    if(n<0 || h?["jobless"]==null)break;
                    Add("worker","unemployed in "+nation,At(w["labour"]?["unemp"],n)??a["amount"]??a["avg3"],"pct","jobless:"+nation);
                    int most=-1;double max=0;
                    for(int i=0;i<ns;i++)
                    {
                        double k=Get(h,"jobless",i);
                        if(Get(w["states"],"nation",i)==n && k>max){max=k;most=i;}
                    }
                    if(most>=0)
                    {
                        string place=(string)Row("states",most)["id"];
                        Add("worker","unemployed in "+place,max,"heads","jobless:"+place);
                    }
                    return;
                case "famine":
                    if(WhyFed(s,a["fed"],trail))return;break;
                case "treasury-overdrawn":case "forced-budget":
                    var flows=w["flows"];
                    if(n<0 || flows?["taxWeek"]==null || flows["spendWeek"]==null)break;
                    int big=-1;double tax=0,spend=0,largest=0;
                    for(int k=0;k<6;k++)tax+=Get(flows,"taxWeek",6*n+k);
                    for(int i=0;i<WhyLines.Length;i++)
                    {
                        double value=Get(flows,"spendWeek",n*WhyLines.Length+i);
                        spend+=value;if(value>largest){largest=value;big=i;}
                    }
                    Add("treasury","This week's budget balance",tax-spend,"money","balance:"+nation);
                    if(big>=0)Add("coin","Largest spending: "+WhyLabels[big],-largest,"money","spend:"+nation+":"+WhyLines[big]);
                    WhyBonds(trail,n,nation,13);return;
                case "cholera":
                    if(s<0)break;
                    Add("warning","disease pressure in "+state,a["pressure"],"qty","disease:"+state,week);
                    if((double?)a["slum_share"]!=null)Add("building","city people in slums in "+state,a["slum_share"],"pct","rent:"+state,week);
                    if(a["source"]?.Type==JTokenType.Integer && (int)a["source"]==3 && a["from"]?.Type==JTokenType.Integer &&
                       Row("states",(int)a["from"]) is JObject origin)
                        Add("migration","spread from "+origin["id"],null,"word","disease:"+origin["id"],week);
                    break;
                case "plots-full":case "servants-dismissed":
                    if(s<0)break;
                    if(kind=="plots-full")
                        Add("plot","On subsistence farming in "+state+": full",At(h?["onPlotS"],s),"heads","plots:"+state);
                    else
                    {
                        int p=WhyIndex("professions","servants");
                        var wage=p<0?null:At(w["labour"]?["wage"],s*((JArray)t["professions"]["rows"]).Count+p);
                        Add("coin","servants' going wage in "+state,wage,wage!=null?"money":"word","wage:"+state+":servants");
                        trail["stop"]="event";
                    }
                    Add("worker","unemployed in "+state,At(h?["jobless"],s),"heads","jobless:"+state);return;
                case "debt-nearing":
                    if(n<0)break;
                    double output=Get(w["nations"],"outputYear",n);
                    Add("scroll","Debt against yearly output now",output>0?new JValue(Get(w["nations"],"debt",n)/output):null,"pct","debt:"+nation);
                    WhyBonds(trail,n,nation,52);return;
                case "gold-drain":
                    double Cost(JObject route)=>(double)route["flow"]*((double?)route["landed"]??0);
                    foreach(var r in (NativeWorld.RouteView(w["trade"]?["routes"]) as JArray??new JArray()).OfType<JObject>()
                        .Where(r=>(double?)r["flow"]>0 && (int?)r["dst"]>=0 && Get(w["states"],"nation",(int)r["dst"])==n)
                        .OrderByDescending(Cost).Take(3))
                    {
                        string good=(string)Row("goods",(int)r["good"])["id"];
                        Add("trade","Imports of "+good,Cost(r),"money","price:"+Row("states",(int)r["dst"])["id"]+":"+good);
                    }
                    return;
                default:
                    int g=WhyIndex("goods",a["good"]);
                    if(s>=0 && g>=0){WalkPrice(s,g,trail);return;}
                    if((string)a["state"]==null && n>=0 && g>=0 && w["markets"] is JObject markets)
                    {
                        int worst=-1;double worstValue=double.NegativeInfinity;
                        for(int i=0;i<ns;i++)
                        {
                            if(Get(w["states"],"nation",i)!=n)continue;
                            int index=i*(int)w["dims"]["nGoods"]+g;
                            double price=Get(markets,"base",index,Get(markets,"base",g));
                            double v=Get(markets,"price",index)/(price>0?price:1);
                            if(v>worstValue){worstValue=v;worst=i;}
                        }
                        if(worst>=0){WalkPrice(worst,g,trail);return;}
                    }
                    break;
            }
            trail["stop"]="event";
        }
    }
}
#endif
