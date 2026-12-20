# ExplanationViewsPolitics.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsPolitics.cs`
- JavaScript reference: `worker/explain/politics.js`
- Model: claude-opus-5-5 (high effort); 16793 tokens in, 10797 out, about $0.28
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

1. **Changes**

1. **Hot-path restructuring (voice):** the state filter and the weight sums used to look up `w["states"]` and `w["politics"]` again on every `Get` call. That was 1 + 8 lookups per state, plus one per state on the second pass. Both tokens are now read once per call. The state list is built in a plain loop into a reused `int[]` instead of `Enumerable.Range/Where/ToArray`. Estimate: ~1.5–3× for the voice entry on maps with many states (unmeasured).
2. **Hot-path restructuring (all group kinds):** every `PolGet`, `PolG` and `PolC[...]` call re-ran its dictionary lookups. `Pol`, `PolC`, `PolC["G"]`, `PolC["LG_IDS"]`, `PolC["PARTS"]` and `w["week"]` are now read once each. This affects the loops in lawstep (8 groups), wants (21 law groups) and mood (10 parts). Estimate: ~1.3–2× for those entries (unmeasured).
3. **Allocations (voice detail):**
   - The two `OrderByDescending` LINQ sorts are replaced by an in-place stable insertion sort. It uses the same `double.CompareTo` ordering and the same tie-breaking as LINQ, and each value is converted from JSON only once.
   - The `Points` local function that captured `lines` is now a static helper.
   - Estimate: ~1.2× for the detail block (unmeasured).
4. **Allocations (mood):** the 10-label and 10-icon arrays were rebuilt on every call, including a `string.Split`. They are now `static readonly`. Estimate: small, about 20 fewer allocations per call (unmeasured).
5. **Allocations (dispatch):** `args.ElementAtOrDefault(1)` is replaced by a direct bounds check, with the same result. Effect is negligible (unmeasured).
6. **Hot-path restructuring (lawstep):** `PolGet("window",i)` was evaluated twice and is now evaluated once. Effect is negligible (unmeasured).

2. **Risks**

- none. Every `Get` call happens in the same order and with the same arguments as before, and the two-pass state scan is kept so any error is raised at the same point.
- Bigger gains need changes in other files. Caching a per-nation state index, or typed arrays for `weightS` and `nation` in place of `Get` on JTokens, would mean changing `Get` and `Row` or the world storage. These are not done here.

3. **Optimised file**

```csharp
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

        static readonly string[] PolMoodLabels={"Laws in force (their stances)","Opposition and legitimacy","Taxes","Spending against need","Works programme and debt",
            "Living conditions (real wages, jobs, grain, profits)","The credit cycle","Remembered favours and grievances","In a Power Bloc",
            "Loyalists against radicals among their people (7.5 × the difference)"};
        static readonly string[] PolMoodIcons={"scales","calendar","tax","coin","shovel-rail","basket","gauge","scroll","diplomacy","unrest"};

        [ThreadStatic] static int[] polStateBuf;

        static void PolPoints(JArray lines,string code,string label,double amount)=>
            lines.Add(PolInfo(code,label,"scales",amount*1000,"score"));

        // Stable descending sort; same ordering as Enumerable.OrderByDescending with Comparer<double>.Default.
        static void PolSortDesc(JProperty[] props,double[] keys,int count)
        {
            for(int i=1;i<count;i++)
            {
                var p=props[i];double key=keys[i];int j=i;
                while(j>0&&keys[j-1].CompareTo(key)<0){props[j]=props[j-1];keys[j]=keys[j-1];j--;}
                props[j]=p;keys[j]=key;
            }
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
                    entry=PolMovement(id,kind,Idx("nations",args[0]),args.Length>1?args[1]:null);break;
                case "relations":case "pull":entry=PolDiplo(id,kind,Idx("nations",args[0]),Idx("nations",args[1]));break;
            }
        }
        JObject PolGroups(string id,string kind,int n,string key)
        {
            var polC=PolC;
            bool isLaw=kind=="lawstep";
            var names=polC[isLaw?"LG_IDS":"G"].Values<string>().ToArray();
            int group=int.TryParse(key,NumberStyles.None,CultureInfo.InvariantCulture,out int number)?number:
                Array.IndexOf(names,isLaw?key.Split('.')[0]:key);
            if(group<0||group>=names.Length)throw new ArgumentException(isLaw?
                $"explain lawstep: unknown law group \"{key}\"":$"explain: unknown interest group \"{key}\" ({string.Join(", ",names)})");
            var lines=new JArray();string nation=PolNation(n);
            var pol=Pol;
            if(isLaw)
            {
                int i=n*21+group,r=NativePolitics.LawRow(world,group,(int)Get(pol,"law",i));
                lines.Add(PolInfo("since","In force since week","calendar",Get(pol,"since",i)));
                double window=Get(pol,"window",i);
                if(window>(int)w["week"])lines.Add(PolInfo("window","Window open (enactments take half the time) until week","timer",window));
                if(r>=0)
                {
                    var gTok=polC["G"];
                    for(int g=0;g<8;g++)
                    {
                        int st=NativePolitics.Stance(world,n,g,r);
                        string gId=(string)gTok[g];
                        string label=PolLookup("interest_groups",gId)+" (clout "+JsRound(100*Get(pol,"clout",8*n+g))+"%): "+(st>0?"for":st<0?"against":"indifferent");
                        lines.Add(PolInfo("g_"+gId,label,st>0?"up":st<0?"down":"info",st,"qty","mood:"+nation+":"+gId));
                    }
                }
                string lawName=PolLaw(r);
                return PolEntry(id,"Law in force: "+lawName,"scales","word",lawName,false,lines,
                    "Stances −2..+2 feed each group's approval (the law part).","campaign:"+nation);
            }
            string groupId=(string)polC["G"][group];
            string title=PolLookup("interest_groups",groupId)+" in "+PolName("nations",n),path=nation+":"+groupId;
            int k=n*8+group;
            if(kind=="wants")
            {
                int demand=(int)Get(pol,"demand",k);
                lines.Add(PolInfo("demand","Top demand: "+PolLaw(demand)+(demand>=0?" (since wk "+Get(pol,"demandSince",k)+")":""),"scroll",null,"word"));
                var lgIds=polC["LG_IDS"];
                int lawBase=n*21;
                for(int lg=0;lg<21&&lines.Count<12;lg++)
                {
                    int row=NativePolitics.LawRow(world,lg,(int)Get(pol,"law",lawBase+lg)),st=NativePolitics.Stance(world,n,group,row);
                    if(st!=0)lines.Add(PolInfo("lg_"+lgIds[lg],PolLaw(row)+(st>0?": for":": against"),st>0?"up":"down",st));
                }
                return PolEntry(id,"Wants: "+title,"ig","word",demand>=0?PolLaw(demand):null,false,lines,null,"mood:"+path);
            }
            if(kind=="mood")
            {
                var labels=PolMoodLabels;var icons=PolMoodIcons;
                var partIds=polC["PARTS"];
                int partBase=10*k;
                for(int i=0;i<10;i++)lines.Add(Line((string)partIds[i],labels[i],icons[i],Get(pol,"parts",partBase+i)));
                double approval=Get(pol,"approval",k);
                lines=Ledger(approval,lines,PolResidual("clamp","Kept within −20..+20 (or set by a scenario)","lock"));
                var a=polC["APPROVAL"];
                lines.Add(PolInfo("mood","Approval: "+PolMood(k)+" (happy ≥ "+a["PLEASED"]+", unhappy ≤ −"+(-(int)a["ANGRY"])+", angry ≤ −"+(-(int)a["DEFIANT"])+")","ig",null,"word"));
                var r=PolEntry(id,"Approval: "+title,"ig","qty",approval,true,lines,"Recomputed at month ends.","voice:"+path,"wants:"+path);
                r["extraInfo"]=1;return r;
            }
            double total=0,v=Get(pol,"clout",k);
            int nS=PolS;
            if(nS<0)throw new ArgumentOutOfRangeException("count");
            var statesTok=w["states"];
            var states=polStateBuf;
            if(states==null||states.Length<nS)polStateBuf=states=new int[Math.Max(nS,16)];
            int count=0;
            for(int s=0;s<nS;s++)if(Get(statesTok,"nation",s)==n)states[count++]=s;
            for(int c=0;c<count;c++){int b=states[c]*8;for(int j=0;j<8;j++)total+=Get(pol,"weightS",b+j);}
            if(total>0)for(int c=0;c<count;c++)
            {
                int s=states[c];
                double amount=Get(pol,"weightS",s*8+group);
                if(amount>0)lines.Add(Line("s_"+PolId("states",s),"Backers in "+PolName("states",s),"state",amount/total));
            }
            lines=Ledger(v,lines,PolResidual("other",total>0?"Set by a scenario":"No political weight yet: an even share"));
            int before=lines.Count;
            var detail=pol["cloutDetail"];
            var d=detail?.Annotation<Clout.Breakdown>() is Clout.Breakdown typed ? typed.At(k) : At(detail,k) as JObject;
            if(d!=null)
            {
                double wealth=(double)d["wealth"],election=(double)d["election"];
                double raw=wealth+election;
                PolPoints(lines,"wealth","Strength from wealth",(double)d["wealth"]);
                PolPoints(lines,"election","Last election",(double)d["election"]);
                var effects=(JObject)d["effects"];
                {
                    int m=effects.Count;var props=new JProperty[m];var vals=new double[m];var keys=new double[m];int c=0;
                    foreach(var x in effects.Properties())props[c++]=x;
                    for(int i=0;i<c;i++)keys[i]=Math.Abs((double)props[i].Value);
                    PolSortDesc(props,keys,c);
                    for(int i=0;i<c;i++)
                    {
                        var x=props[i];double val=(double)x.Value;
                        raw+=val;PolPoints(lines,"effect_"+x.Name,x.Name,val);
                    }
                }
                foreach(var x in ((JObject)d["bonuses"]).Properties())lines.Add(PolInfo("bonus_"+x.Name,x.Name+" modifier","laws",x.Value,"pct"));
                PolPoints(lines,"strength","Group strength",raw*(double)d["modifier"]);
                PolPoints(lines,"national","National strength",total);
                var profs=(JObject)d["professions"];
                {
                    int m=profs.Count;var props=new JProperty[m];var keys=new double[m];int c=0;
                    foreach(var x in profs.Properties())props[c++]=x;
                    for(int i=0;i<c;i++)keys[i]=(double)props[i].Value;
                    PolSortDesc(props,keys,c);
                    for(int i=0;i<c;i++)
                    {
                        var x=props[i];
                        lines.Add(PolInfo("members_"+x.Name,PolLookup("professions",x.Name),"ig",x.Value,"heads"));
                    }
                }
            }
            lines.Add(PolInfo("marginal","Marginalized below 4%, influential again at 5%. Government and party members stay relevant.","warning",polC["CLOUT"]["MARGINAL"],"pct"));
            var entry=PolEntry(id,"Clout: "+title,"ig","pct",v,true,lines,
                "Group strength divided by national strength. Pin for the full count by profession and state.","mood:"+path,"wants:"+path);
            entry["extraInfo"]=lines.Count-before;entry["cloutPreview"]=d!=null;return entry;
        }
    }
}
```