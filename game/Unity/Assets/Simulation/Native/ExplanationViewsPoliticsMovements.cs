#if !UNITY_5_3_OR_NEWER
using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        JObject PolMovement(string id,string kind,int n,string type)
        {
            var movements=(Pol["mov"]?["list"] as JArray??new JArray()).Where(m=>(int)m["nation"]==n);
            var lines=new JArray();
            if(kind=="authority")
            {
                var gov=(string)Row("nations",n)["governance"]??"monarchy";
                int Step(int lg)=>(int)PolGet("law",n*21+lg);
                double cap=NativeMovements.Capacity(world,n);
                lines.Add(Line("base","Base authority","crown",100));
                string label=gov switch {"monarchy"=>"Monarchy","presidential_republic"=>"Presidential Republic",
                    "parliamentary_republic"=>"Parliamentary Republic","none"=>"No government",_=>gov};
                lines.Add(Line(gov,label,"crown",gov=="monarchy"?200:gov=="presidential_republic"?100:0));
                lines.Add(Line("distribution_of_power","Distribution of Power law","crown",new[]{200,100,0}[Step(13)]));
                lines.Add(Line("free_speech","Free Speech law","crown",new[]{200,100,50,0}[Step(10)]));
                lines.Add(Line("church_and_state","church_and_state","crown",new[]{200,100,0,200}[Step(18)]));
                if(Step(0)==3)lines.Add(Line("economic_system","Command Economy (+25%)","scales",cap/5));
                lines=Ledger(cap,lines,PolResidual("other","Rounding"));
                double free=cap;
                foreach(var action in movements.Where(m=>m["action"] is JObject).OrderBy(m=>(int)m["action"]["since"]).ThenBy(m=>(int)m["id"]))
                {
                    string op=(string)action["action"]["kind"],ty=(string)action["typeId"];
                    lines.Add(PolInfo("use_"+op+":"+ty,(op=="bolster"?"Bolstering":"Suppressing")+" the "+PolLookup("movements",ty),"lock",200));
                    free-=200;
                }
                lines.Add(PolInfo("free","Free to spend","check",free));
                return PolEntry(id,"Authority","crown","qty",cap,true,lines,
                    "Each bolster or suppress holds 200 Authority while it lasts. A law that cuts capacity below what is held ends the newest actions.");
            }
            var movement=movements.FirstOrDefault(m=>(string)m["typeId"]==type);
            bool support=kind=="movsupport";
            if(movement==null)return PolEntry(id,support?"Support":"Activism",support?"people":"unrest","pct",null,false,lines,"No such movement.");
            string name=PolName("movements",(int)movement["type"]),path=PolNation(n)+":"+type;
            if(support)
            {
                double popular=(double)movement["popular"],strength=(double)movement["strength"],share=(double)movement["support"];
                lines.Add(Line("popular","Popular support: "+PolPct(popular)+" of the people x 0.5","people",.5*popular));
                lines.Add(Line("strength","Political strength: "+PolPct(strength)+" of the nation's weight x 0.5","ig",.5*strength));
                return PolEntry(id,"Support: "+name,"people","pct",share,true,Ledger(share,lines,PolResidual("other","Rounding")),
                    "Victoria 3 splits support into popular, military and wealth thirds; there is no army here, so popular and political strength share it. A movement forms at 2.5% and is kept above 1%.","movactivism:"+path);
            }
            foreach(var row in movement["targetLines"] as JArray??new JArray())
            {
                string f=(string)row["factor"],text=f switch {"radical_supporters"=>"Radicals among its supporters",
                    "loyalist_supporters"=>"Loyalists among its supporters","home_affairs"=>"Home Affairs","turmoil"=>"National turmoil x 0.5",_=>f};
                if(f.StartsWith("law:"))text="Law in force: "+PolLookup("laws",f.Substring(4))+" (stance x -0.05)";
                if(f.StartsWith("enacting:"))text="Being enacted: "+PolLookup("laws",f.Substring(9))+" (change in stance x -0.25)";
                if(f.StartsWith("enacted:"))text="Enacted in the last year: "+PolLookup("laws",f.Substring(8))+" (change in stance x -0.25)";
                lines.Add(Line("t"+lines.Count,text,f.StartsWith("law")||f.StartsWith("enact")?"scales":f.Contains("radical")?"unrest":f.Contains("loyal")?"people":"info",(double)row["value"]));
            }
            double target=(double?)movement["target"]??0;
            lines=Ledger(target,lines,PolResidual("clamp","Rounding","lock","Held between 0% and 100%"));
            lines.Add(PolInfo("now","Activism now (moves 1% a week towards the target)","timer",movement["activism"],"pct"));
            return PolEntry(id,"Activism target: "+name,"unrest","pct",target,true,lines,
                "From 25% it weighs on law enactments; above 50% it radicalises its supporters every month; above 75% it can organise a revolution.","movsupport:"+path);
        }

        JObject PolUnrest(string id,string key)
        {
            var lines=new JArray();
            if(t["nations"]["index"][key] is JToken number)
            {
                int n=(int)number;var pin=NativePolitics.Gather(world);
                double total=0,weighted=0;
                for(int s=0;s<PolS;s++)if(Get(w["states"],"nation",s)==n)
                {
                    double heads=0;int count=(int)pin["nP"];
                    for(int j=0;j<count;j++)heads+=(double)pin["heads"][s*count+j];
                    total+=heads;weighted+=heads*PolGet("unrest",s);
                    string state=PolId("states",s);
                    if(lines.Count<12)lines.Add(PolInfo("s_"+state,PolName("states",s),"state",PolGet("unrest",s),"qty","unrest:"+state));
                }
                return PolEntry(id,"Radicals in "+PolName("nations",n),"unrest","qty",total>0?weighted/total:0,false,lines,
                    "Radicals as a share of your people: each state's radical share weighted by its people. A state is in turmoil from 25%.");
            }
            int i=Idx("states",key);string sid=PolId("states",i);
            double v=PolGet("unrest",i),loyal=PolGet("loyal",i),tax=PolGet("turmoilTax",i,1);
            void Gain(int j,string code,string text,string icon)
            {
                double x=PolGet("gainR",11*i+j);if(x!=0)lines.Add(Line(code,text,icon,x));
            }
            Gain(0,"sol_fall","Living standard fell","coin");Gain(1,"below_expected","Living standard below what people expect","basket");
            Gain(2,"hunger","Hunger (too few fed)","grain");Gain(3,"fired","People who lost their jobs","worker");
            Gain(4,"events","Events (petitions, bank failures, patronage, …)","scroll");Gain(7,"legitimacy","Low legitimacy","crown");
            Gain(8,"movements","Political movements","ig");Gain(9,"moves","Living standard fell after moving","worker");
            Gain(10,"revolution","Revolution","unrest");Gain(5,"cooled","Radicals calmed (living standard rose, good news)","coin");
            Gain(6,"diluted","Migration and deaths","worker");
            lines=Ledger(v,lines,PolResidual("carried","Radicals carried from earlier months","timer"));
            int before=lines.Count;
            lines.Add(PolInfo("loyal","Loyalists in the state","ig",loyal));
            lines.Add(PolInfo("neutral","Neither radical nor loyal","ig",Math.Max(0,100-v-loyal)));
            void Loyal(int j,string code,string text,string icon="crown")=>lines.Add(PolInfo("loy_"+code,text,icon,PolGet("gainL",7*i+j)));
            Loyal(0,"gain","Loyalists won this month: living standard rose","coin");
            Loyal(4,"legitimacy","Government legitimacy (loyalists)");Loyal(5,"movements","Political movements (loyalists)");
            Loyal(6,"moves","Better living after moving (loyalists)");Loyal(3,"diluted","Migration and deaths (loyalists)");
            Loyal(1,"event","Loyalists won this month: events","scroll");Loyal(2,"turned","Loyalists turned neutral this month (radical push)","unrest");
            lines.Add(PolInfo("fx_tax","Tax take (waste "+JsRound(100*(1-tax))+"%)","tax",tax,"pct"));
            lines.Add(PolInfo("fx_build","Construction speed","shovel-rail",PolGet("buildMult",i,1),"pct"));
            lines.Add(PolInfo("fx_pull","Pull on migrants","migration",PolGet("pullMult",i,1),"pct"));
            string level=v>=75?"from 75: severe; the state may break away":v>=50?"from 50: worse; revolution brews":v>=25?"from 25: taxes, building and migration suffer":"calm";
            var result=PolEntry(id,"Turmoil in "+PolName("states",i),"unrest","qty",v,true,lines,
                "Turmoil is the share of radicals ("+level+"). Strikes at 25 (15 with unhappy Trade Unions).","jobless:"+sid,"fed:"+sid);
            result["extraInfo"]=lines.Count-before;result["spark"]=new JObject{["field"]="unrest",["axis"]="S",["index"]=i};return result;
        }
    }
}
#endif
