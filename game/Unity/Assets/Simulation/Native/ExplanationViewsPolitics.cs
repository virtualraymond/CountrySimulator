#if !UNITY_5_3_OR_NEWER
using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        JToken Pol => w["politics"];
        JToken PolC => t["politicsConstants"];
        int PolN => (int)w["dims"]["nNations"];
        int PolS => (int)w["dims"]["nStates"];
        double PolGet(string key,int i,double d=0)=>Get(Pol,key,i,d);
        string PolId(string table,int i)=>(string)Row(table,i)["id"];
        string PolName(string table,int i)=>(string)Row(table,i)["name"]??PolId(table,i);
        string PolNation(int n)=>PolId("nations",n);
        string PolG(int g)=>(string)PolC["G"][g];
        string PolLookup(string table,string key)=>
            t[table]?["index"]?[key] is JToken index?PolName(table,(int)index):key;
        string PolGroup(int g)=>PolLookup("interest_groups",PolG(g));
        string PolLaw(int r)=>r<0?"—":PolName("laws",r);
        string PolMood(int k)=>PolGet("mood",k) switch {1=>"Happy",0=>"Neutral",-1=>"Unhappy",-2=>"Angry",_=>"?"};
        static string PolNum(double x)=>x.ToString("G",CultureInfo.InvariantCulture);
        static string PolPct(double x)=>PolNum(JsRound(x*1000)/10)+"%";
        static JObject PolResidual(string key,string label,string icon="info",string neg=null)=>
            new JObject{["key"]=key,["label"]=label,["icon"]=icon,["labelNeg"]=neg};
        static JObject PolInfo(string key,string label,string icon,JToken value,string unit="qty",string link=null)
        {
            var extra=unit=="word"?new JObject{["word"]=true}:new JObject{["unit"]=unit};
            if(link!=null)extra["link"]=link;
            return Info(key,label,icon,value,extra);
        }
        static JObject PolEntry(string id,string title,string icon,string unit,JToken value,bool sum,JArray lines,string hint,params string[] links)
        {
            var r=new JObject{["id"]=id,["title"]=title,["icon"]=icon,["unit"]=unit,["value"]=value,
                ["sum"]=sum,["lines"]=lines,["links"]=new JArray(links)};
            if(hint!=null)r["hint"]=hint;
            return r;
        }
        partial void Politics(string kind,string[] args,string id,ref JObject entry)
        {
            switch(kind)
            {
                case "voice":case "mood":case "wants":case "lawstep":
                    entry=PolGroups(id,kind,Idx("nations",args[0]),args[1]);break;
                case "unrest":entry=PolUnrest(id,args[0]);break;
                case "campaign":case "enactsuccess":case "enactstall":
                    entry=PolCampaign(id,kind,Idx("nations",args[0]));break;
                case "movsupport":case "movactivism":case "authority":
                    entry=PolMovement(id,kind,Idx("nations",args[0]),args.ElementAtOrDefault(1));break;
                case "relations":case "pull":entry=PolDiplo(id,kind,Idx("nations",args[0]),Idx("nations",args[1]));break;
            }
        }
        JObject PolGroups(string id,string kind,int n,string key)
        {
            var names=PolC[kind=="lawstep"?"LG_IDS":"G"].Values<string>().ToArray();
            int group=int.TryParse(key,NumberStyles.None,CultureInfo.InvariantCulture,out int number)?number:
                Array.IndexOf(names,kind=="lawstep"?key.Split('.')[0]:key);
            if(group<0||group>=names.Length)throw new ArgumentException(kind=="lawstep"?
                $"explain lawstep: unknown law group \"{key}\"":$"explain: unknown interest group \"{key}\" ({string.Join(", ",names)})");
            var lines=new JArray();string nation=PolNation(n);
            if(kind=="lawstep")
            {
                int i=n*21+group,r=NativePolitics.LawRow(world,group,(int)PolGet("law",i));
                lines.Add(PolInfo("since","In force since week","calendar",PolGet("since",i)));
                if(PolGet("window",i)>(int)w["week"])lines.Add(PolInfo("window","Window open (enactments take half the time) until week","timer",PolGet("window",i)));
                if(r>=0)for(int g=0;g<8;g++)
                {
                    int st=NativePolitics.Stance(world,n,g,r);
                    string label=PolGroup(g)+" (clout "+JsRound(100*PolGet("clout",8*n+g))+"%): "+(st>0?"for":st<0?"against":"indifferent");
                    lines.Add(PolInfo("g_"+PolG(g),label,st>0?"up":st<0?"down":"info",st,"qty","mood:"+nation+":"+PolG(g)));
                }
                return PolEntry(id,"Law in force: "+PolLaw(r),"scales","word",PolLaw(r),false,lines,
                    "Stances −2..+2 feed each group's approval (the law part).","campaign:"+nation);
            }
            string title=PolGroup(group)+" in "+PolName("nations",n),path=nation+":"+PolG(group);
            int k=n*8+group;
            if(kind=="wants")
            {
                int demand=(int)PolGet("demand",k);
                lines.Add(PolInfo("demand","Top demand: "+PolLaw(demand)+(demand>=0?" (since wk "+PolGet("demandSince",k)+")":""),"scroll",null,"word"));
                for(int lg=0;lg<21&&lines.Count<12;lg++)
                {
                    int row=NativePolitics.LawRow(world,lg,(int)PolGet("law",n*21+lg)),st=NativePolitics.Stance(world,n,group,row);
                    if(st!=0)lines.Add(PolInfo("lg_"+PolC["LG_IDS"][lg],PolLaw(row)+(st>0?": for":": against"),st>0?"up":"down",st));
                }
                return PolEntry(id,"Wants: "+title,"ig","word",demand>=0?PolLaw(demand):null,false,lines,null,"mood:"+path);
            }
            if(kind=="mood")
            {
                string[] labels={"Laws in force (their stances)","Opposition and legitimacy","Taxes","Spending against need","Works programme and debt",
                    "Living conditions (real wages, jobs, grain, profits)","The credit cycle","Remembered favours and grievances","In a Power Bloc",
                    "Loyalists against radicals among their people (7.5 × the difference)"};
                var icons="scales calendar tax coin shovel-rail basket gauge scroll diplomacy unrest".Split(' ');
                for(int i=0;i<10;i++)lines.Add(Line((string)PolC["PARTS"][i],labels[i],icons[i],PolGet("parts",10*k+i)));
                double approval=PolGet("approval",k);
                lines=Ledger(approval,lines,PolResidual("clamp","Kept within −20..+20 (or set by a scenario)","lock"));
                var a=PolC["APPROVAL"];
                lines.Add(PolInfo("mood","Approval: "+PolMood(k)+" (happy ≥ "+a["PLEASED"]+", unhappy ≤ −"+(-(int)a["ANGRY"])+", angry ≤ −"+(-(int)a["DEFIANT"])+")","ig",null,"word"));
                var r=PolEntry(id,"Approval: "+title,"ig","qty",approval,true,lines,"Recomputed at month ends.","voice:"+path,"wants:"+path);
                r["extraInfo"]=1;return r;
            }
            double total=0,v=PolGet("clout",k);
            var states=Enumerable.Range(0,PolS).Where(s=>Get(w["states"],"nation",s)==n).ToArray();
            foreach(int s in states)for(int j=0;j<8;j++)total+=PolGet("weightS",s*8+j);
            if(total>0)foreach(int s in states)
            {
                double amount=PolGet("weightS",s*8+group);
                if(amount>0)lines.Add(Line("s_"+PolId("states",s),"Backers in "+PolName("states",s),"state",amount/total));
            }
            lines=Ledger(v,lines,PolResidual("other",total>0?"Set by a scenario":"No political weight yet: an even share"));
            int before=lines.Count;
            var detail=Pol["cloutDetail"];
            var d=detail?.Annotation<Clout.Breakdown>() is Clout.Breakdown typed ? typed.At(k) : At(detail,k) as JObject;
            if(d!=null)
            {
                void Points(string code,string label,double amount)=>lines.Add(PolInfo(code,label,"scales",amount*1000,"score"));
                double raw=(double)d["wealth"]+(double)d["election"];
                Points("wealth","Strength from wealth",(double)d["wealth"]);Points("election","Last election",(double)d["election"]);
                foreach(var x in ((JObject)d["effects"]).Properties().OrderByDescending(x=>Math.Abs((double)x.Value)))
                {raw+=(double)x.Value;Points("effect_"+x.Name,x.Name,(double)x.Value);}
                foreach(var x in ((JObject)d["bonuses"]).Properties())lines.Add(PolInfo("bonus_"+x.Name,x.Name+" modifier","laws",x.Value,"pct"));
                Points("strength","Group strength",raw*(double)d["modifier"]);Points("national","National strength",total);
                foreach(var x in ((JObject)d["professions"]).Properties().OrderByDescending(x=>(double)x.Value))
                    lines.Add(PolInfo("members_"+x.Name,PolLookup("professions",x.Name),"ig",x.Value,"heads"));
            }
            lines.Add(PolInfo("marginal","Marginalized below 4%, influential again at 5%. Government and party members stay relevant.","warning",PolC["CLOUT"]["MARGINAL"],"pct"));
            var entry=PolEntry(id,"Clout: "+title,"ig","pct",v,true,lines,
                "Group strength divided by national strength. Pin for the full count by profession and state.","mood:"+path,"wants:"+path);
            entry["extraInfo"]=lines.Count-before;entry["cloutPreview"]=d!=null;return entry;
        }
    }
}
#endif
