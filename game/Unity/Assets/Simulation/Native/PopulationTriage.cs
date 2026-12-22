using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Read-only counterpart of the worker's weekly famine card. Keep the first
    // matching cause and the ordering of executable orders within each cause.
    public sealed class PopulationTriage
    {
        readonly NativeWorld w;
        readonly int me, g, P, G, staple;
        readonly GameTables t;
        readonly Recipes recipes;
        readonly Dictionary<string,double[]> hh;
        readonly Dictionary<string,JObject> plans=new Dictionary<string,JObject>();
        readonly JObject world;
        readonly JToken lp,needs;
        readonly string good,food,type,typeName,nation;
        readonly JObject[] routes,overrides,buildings;
        readonly List<JObject> rows=new List<JObject>();
        int s;
        string sid,name;
        double levels;
        JObject row;

        public static JArray Read(NativeWorld w,int n,Dictionary<string,double[]> purchases)
        {
            if(n<0 || !((w.State["households"] as JObject)?["heads"] is JObject)) return new JArray();
            var view=new PopulationTriage(w,n,purchases);
            if(view.g>=0 && view.staple>=0)
                for(int i=0;i<view.t["states"].Count;i++)
                    if(view.Owner(i)==n) view.State(i);
            return new JArray(view.rows.OrderByDescending(r=>(double)r["hungry"]));
        }

        PopulationTriage(NativeWorld worldState,int n,Dictionary<string,double[]> purchases)
        {
            w=worldState; world=w.State; me=n;
            t=NativeData.Tables(w.Data); recipes=Recipes.Shared(t);
            lp=w.Data["labourParams"]; needs=lp["needs"];
            P=(int)lp["nP"]; G=t["goods"].Count; staple=(int)needs["staple"];
            g=(int)w.Data["stapleGood"];
            if(g<0 || staple<0) return;
            nation=(string)t["nations"][me]["id"]; good=(string)t["goods"][g]["id"];
            food=Name(t["goods"][g]); type=(string)w.Data["stapleBuildings"][g];
            typeName=(string)t.Find("buildings",type)?["name"]??type;
            if(purchases!=null && purchases.TryGetValue("stapleShort",out var a) && a.Length==t["states"].Count) hh=purchases;
            routes=Objects(NativeWorld.RouteView((world["trade"] as JObject)?["routes"]));
            overrides=Objects((world["trade"] as JObject)?["overrides"]);
            buildings=Objects(world["buildings"]);
        }

        static JObject[] Objects(JToken a)=>(a as JArray)?.OfType<JObject>().ToArray()??Array.Empty<JObject>();
        static string Name(JToken r)=>(string)r["name"]??(string)r["id"];
        static bool Flag(JToken x)=>x!=null && x.Type!=JTokenType.Null && (x.Type==JTokenType.String?!string.IsNullOrEmpty((string)x):(bool)x);
        static double Round(double x)=>Math.Floor(x+.5);
        static string Number(double x)=>x.ToString("R",CultureInfo.InvariantCulture);
        static string Num(double x)=>x>0 && x<.05?"less than 0.1":Number(x>=100?Round(x):Round(x*10)/10);
        static string FreightUnits(string n)=>n=="1"?"1 unit":n+" units";
        static string Pct(double x)=>Number(Round(100*x))+"%";
        static string Money(double x)=>Round(x).ToString("N0",CultureInfo.InvariantCulture);
        double At(JToken a,int i,double fallback=0)
        {
            if(a is JArray list) return InputFills.Read(list,i,fallback);
            if(!(a is JObject marker)) return fallback;
            var col=w.Column(marker);
            return i>=0 && i<col.Length?NativeWorld.NumberAt(col, i):fallback;
        }
        double V(string section,string key,int i,double fallback=0)=>At((world[section] as JObject)?[key],i,fallback);
        int Owner(int state)=>(int)V("states","nation",state);
        string Place(int state)=>Name(t["states"][state]);
        static double Cap(JObject b)=>Math.Max(0,(double)b["capacity"]);
        static double Idle(JObject b)=>Flag(b["mothballed"])?Cap(b):Math.Min(Cap(b),Math.Max(0,(double?)b["moth"]??0));
        static double Open(JObject b)=>Flag(b["closed"])?0:Cap(b)-Idle(b);
        double Output(JObject b,int index,bool service=false)=>recipes.ForBuilding(b).Outputs.FirstOrDefault(o=>o.IsService==service && o.Index==index)?.PerCapacity??0;
        double PerLevel(int state,string id,int idx,bool service=false)
        {
            double best=0;
            foreach(var b in buildings)
                if((int)b["state"]==state && (string)b["type"]==id && (service || !Flag(b["closed"])))
                    best=Math.Max(best,Output(b,idx,service));
            if(best<=0 && id!=null) best=Output(new JObject{["type"]=id},idx,service);
            return best;
        }

        double Package(int p,int k,double heads)
        {
            int age=3*k;
            double workers;
            if(Flag((world["pop"] as JObject)?["on"]) && world["pop"]["n"] is JObject marker &&
                w.Column(marker).Length==3*t["states"].Count*P) workers=At(marker,age+1)*(double)lp["PW"][p];
            else if(V("households","startAges",age)+V("households","startAges",age+1)+V("households","startAges",age+2)>0)
                workers=heads*V("households","startAges",age+1)*(double)lp["PW"][p];
            else workers=heads*(double)lp["PART"][p]/(double)lp["HPS"];
            double wf=Math.Min(heads,workers),dc=(wf+.5*(heads-wf))/heads;
            int count=(int)needs["nN"];
            if(needs["packages"] is JArray pkg) return (double)pkg[count+staple]*dc;
            int j=p*count+staple;
            return (double)needs["Bq"][staple*4]*(double)needs["mult"][j]*(double)needs["gate"][j]*(double)lp["RU_GOOD"]*(12.0/52)*dc;
        }

        static JObject Cmd(string kind,object args)=>new JObject{["kind"]=kind,["args"]=JObject.FromObject(args)};
        JObject Lever(string kind,string label,JObject cmd,string side,string note=null,string cost="free",string time="next week",
            string state=null,string build=null,double? size=null)
        {
            var x=new JObject{["kind"]=kind,["label"]=label,["cmd"]=cmd,["state"]=state??sid,["good"]=good,
                ["cost"]=cost,["time"]=time,["side"]=side,["note"]=note};
            if(build!=null) x["type"]=build;
            if(size.HasValue) x["size"]=size.Value;
            return x;
        }
        JObject Guarantee(string why=null)
        {
            if(overrides.Any(o=>(string)o["kind"]=="guarantee" && (string)o["nation"]==nation && (string)o["state"]==sid && (string)o["good"]==good)) return null;
            return Lever("guarantee",$"Guarantee {food} supply in {name}",Cmd("override",new{kind="guarantee",state=sid,good,weeks=26}),
                $"draws {food} from your other states that have a surplus, so it can starve them",why,
                "the treasury pays the gap between the cost of landed grain and the price here (Food guarantee line)","a few weeks: the route steps up a quarter a week");
        }
        JObject Build(string why=null,string alternative=null)
        {
            string id=alternative??type;
            if(id==null) return null;
            string label=(string)t.Find("buildings",id)?["name"]??id;
            if(!plans.TryGetValue(id,out var plan)) plans[id]=plan=BuildingViews.Plan(w,me,id,1);
            var inv=Objects((plan["investors"] as JObject)?["states"]).ToDictionary(x=>(string)x["state"],x=>(double?)x["ret"]??double.NegativeInfinity);
            var pick=Objects(plan["states"]).Where(x=>(string)x["reason"]==null)
                .Select(x=>(x,i:t["states"].IndexOf((string)x["state"])))
                .Select(o=>(o.x,o.i,room:Math.Floor(BuildingViews.Room(w,o.i,id)+1e-9))).Where(o=>o.room>=1)
                .OrderByDescending(o=>o.i==s).ThenByDescending(o=>inv.TryGetValue((string)o.x["state"],out var r)?r:double.NegativeInfinity)
                .ThenByDescending(o=>o.room).FirstOrDefault();
            if(pick.x==null) return null;
            string where=Place(pick.i),state=(string)pick.x["state"];
            double goal=alternative==null?levels:1,size=Math.Max(1,Math.Min(goal,pick.room));
            string note=string.Join("; ",new[]{pick.i==s?null:$"{name} has no room: build in {where}",why,size<goal?$"{goal-size} more levels would be needed":null}.Where(x=>x!=null));
            return Lever("build",$"Build {size} {label} in {where}",Cmd("state_build",new{type=id,state,size}),
                "the new levels need workers and inputs, and run costs a week",note.Length==0?null:note,
                $"£{Money(((double?)pick.x["cost"]??0)*size)} from the Government Construction budget",$"about {(string)pick.x["weeks"]??"?"} weeks to build",state,id,size);
        }
        void Finish(string cause,string code,string text,JObject[] actions,params string[] notes)
        {
            var valid=actions.Where(a=>a!=null).ToArray();
            row["cause"]=cause; row["code"]=code; row["text"]=text; row["notes"]=new JArray(notes.Where(x=>x!=null));
            row["best"]=valid.FirstOrDefault(); row["also"]=new JArray(valid.Skip(1).Take(2)); rows.Add(row);
        }

        void State(int state)
        {
            s=state; sid=(string)t["states"][s]["id"]; name=Place(s);
            double heads=0,hungry=0,fam=0,severe=0,filled=0,missing=0,need=0,plotNeed=0,plotShort=0,worstShort=0;
            int worst=-1;
            for(int p=0;p<P;p++)
            {
                int k=s*P+p; double h=V("households","heads",k);
                if(!(h>0)) continue;
                heads+=h;
                double f=V("households","fE",k,1),fill=V("households","foodFill",k);
                if(f<.4) fam+=h;
                if(f<.2) severe+=h;
                filled+=h*fill;
                double miss=h*(1-fill),q=Package(p,k,h),sh=hh!=null?hh["stapleShortG"][k]:miss*q;
                need+=h*q;
                bool wage=V("labour","wp",p)!=0;
                if(!wage) plotNeed+=h*q;
                if(miss>0) hungry+=miss;
                if(!(sh>0)) continue;
                missing+=sh;
                if(!wage) plotShort+=sh;
                if(sh>worstShort) { worstShort=sh; worst=p; }
            }
            if(heads<=0) return;
            double share=fam/heads,fed=filled/heads;
            bool famine=Flag((world["pop"] as JObject)?["on"]) && V("pop","famState",s)>0;
            if(!famine && share<.05 && fed>=.8) return;
            if(hh!=null) { missing=hh["stapleShort"][s]; need=hh["stapleNeed"][s]; }
            int i=s*G+g;
            double Market(string key,double fallback=0)=>V("markets",key,i,fallback);
            double price=Market("lastPrice",Market("price")),basis=Market("base",(double?)t["goods"][g]["basePrice"]??1);
            double ratio=basis>0?price/basis:1,fillH=Market("hhFill"),fillM=Market("fill"),mod=V("mods","output",i,1);
            levels=Math.Max(1,Math.Ceiling(missing/Math.Max(1e-9,PerLevel(s,type,g)*(mod>0?mod:1))-1e-9));
            double eat=hh?["plotEat"][s]??0;
            var sent=routes.Where(r=>(int)r["src"]==s && (int)r["good"]==g && (double?)r["flow"]>0 && !Flag(r["blocked"])).ToArray();
            row=new JObject {["state"]=sid,["name"]=name,["hungry"]=hungry,["short"]=missing,["need"]=need,
                ["got"]=Math.Max(0,need-missing),["plot"]=eat,["out"]=sent.Sum(r=>(double)r["flow"]),["priceX"]=ratio,
                ["fed"]=fed,["fedThen"]=null,["share"]=share,["severe"]=severe/heads,["famine"]=famine,["good"]=good,["goodName"]=food};
            string gap=Num(missing);
            if(hh!=null && need>0 && hh["stapleOrd"][s]<.8*need && hh["stapleGot"][s]>=.9*Math.Max(1e-9,hh["stapleOrd"][s]-eat)
                && !(ratio>=1.5 && Market("supply")<Market("demand")*.98))
            {
                string who=worst<0?"wage earners":t.Has("professions")?Name(t["professions"][worst]):"households";
                double jobless=V("households","jobless",s)/Math.Max(1e-9,V("households","labour",s));
                var works=V("fiscal","works",me)>0 || jobless<=.07?null:Lever("works","Start the works programme",Cmd("set_works",new{on=true}),
                    $"the treasury pays {Pct(jobless)} of workers' wages",$"{Pct(jobless)} of workers have no job",
                    "wages for the jobless come from the Works line of the budget","up to a month: the programme is switched at month end");
                double rate=V("fiscal","rate",me*5),to=Round(rate*50)/100;
                var tax=V("fiscal","on",me*5)==0 || rate<=0?null:Lever("tax",$"Halve the head tax ({Number(rate)} to {Number(to)})",
                    Cmd("set_tax",new{tax="head",rate=to}),"the head tax is paid by every family in the nation: the state budget loses it",
                    "a nation-wide tax: every state gains and the treasury loses","treasury revenue falls by half the head tax","next week (one change a quarter)");
                Finish("afford","P",$"{who}' money covers {Pct(Math.Max(0,hh["stapleOrd"][s])/need)} of their {food} (price {Num(ratio)}× base); {gap} {food} a week short",
                    new[]{works,tax,Build("more employers: build where workers are idle")},"more jobs raise the money; the price is not too high on its own: it is the purse");
                return;
            }
            double qty=(double?)Objects(world["nations"]["storeOrders"]).FirstOrDefault(o=>(string)o["nation"]==nation && (string)o["state"]==sid && (string)o["good"]==good)?["qtyWeek"]??0;
            double held=V("stocks","store",i),threshold=.25*Math.Max(1,missing);
            if(fillH<.95 && qty>=threshold)
            {
                Finish("stores","B2",$"your stores take {Num(qty)} {food} a week here; households get {Pct(fillH)} of what they ordered",
                    new[]{Lever("store",$"Stop the {food} store order in {name} ({Num(qty)} a week)",Cmd("set_store_order",new{state=sid,good,qtyWeek=0}),
                    "the crown stores stop filling: a bad harvest later is not cushioned"),Guarantee()});
                return;
            }
            if(fillH<.95 && qty>=0 && held>=threshold)
            {
                double rel=Math.Min(held,Math.Max(1,missing));
                Finish("granary","B3",$"your stores hold {Num(held)} {food} here while households get {Pct(fillH)} of what they ordered",
                    new[]{Lever("store",$"Open the granary in {name}: release {Num(rel)} {food} a week",Cmd("set_store_order",new{state=sid,good,qtyWeek=-rel}),
                    $"the store empties in about {Num(Math.Ceiling(held/rel))} weeks: a later bad harvest is not cushioned","sold at the going price; the treasury gets the money"),Guarantee()});
                return;
            }
            if(fillH<.95 && Market("band")==1 && fillM-fillH>=.1)
            {
                int econ=(int)V("nations","econ",me,-1);
                string law=econ switch {0=>"Traditional order",1=>"Market economy",2=>"Mixed economy",3=>"Planned economy",_=>"the economic system"};
                Finish("outbid","B1",$"{law} rations {food} at the price ceiling: households got {Pct(fillH)} of their order while buyers overall got {Pct(fillM)}",
                    new[]{econ==3?null:Lever("laws","Open Laws (economic system)",null,"changes who gets the staple in every state of the nation",null,"-","months: a law change needs a campaign"),Guarantee()},
                    "a plan order (Planned economy) is not available yet","mothballing a works that uses the staple is on the building page, not offered here");
                return;
            }
            if(fillH>=.95 && plotShort>=.5*missing)
            {
                Finish("plots","C",$"own plots feed families {Num(eat)} of the {Num(plotNeed)} {food} a week they eat; {gap} a week short",
                    new[]{Guarantee(),Build()},"lower land dues (the land law) leave more of the plot to the family");
                return;
            }
            if(!Trade(sent,missing,gap)) Farms(gap,mod,need,Market("supply"));
        }

        int Cancel(Func<JObject,bool> match)=>Array.FindIndex(overrides,o=>(string)o["nation"]==nation && match(o));
        bool Trade(JObject[] sent,double missing,string gap)
        {
            double foreign=0,own=0,pulled=0;
            string abroad=null,guaranteed=null;
            int dst=-1; JObject route=null;
            foreach(var r in sent)
            {
                int d=(int)r["dst"]; double flow=(double)r["flow"];
                if(d<0 || Owner(d)!=me)
                {
                    foreign+=flow;
                    abroad??=d<0?"an overseas region":(string)t["nations"][Owner(d)]["name"]??Place(d);
                }
                else if((int?)r["guaranteed"]>=0) { pulled+=flow; guaranteed??=Place(d); dst=d; }
                else { own+=flow; if(route==null || flow>(double)route["flow"]) route=r; }
            }
            double big=Math.Max(foreign,Math.Max(pulled,own)),threshold=Math.Max(1,.25*missing);
            if(big>=threshold)
            {
                if(foreign==big)
                    Finish("supply","A2",$"{Num(foreign)} {food} a week leaves {name} for {abroad}; {gap} a week short",
                        new[]{Lever("export_ban",$"Ban {food} export from {name} ({Num(foreign)} a week leaves)",Cmd("override",new{kind="export_ban",state=sid,good,weeks=26}),
                        $"{food} farm income in {name} falls",size:foreign),Guarantee(),Build()});
                else if(pulled==big)
                {
                    string ds=(string)t["states"][dst]["id"];
                    int ix=Cancel(o=>(string)o["kind"]=="guarantee" && (string)o["state"]==ds && (string)o["good"]==good);
                    Finish("supply","A2",$"your Guarantee on {guaranteed} takes {Num(pulled)} {food} a week out of {name}; {gap} a week short",
                        new[]{ix<0?null:Lever("cancel",$"Cancel the {food} Guarantee on {guaranteed}",Cmd("override",new{cancel=ix}),
                        $"{guaranteed} loses the extra supply the Guarantee brought",state:ds),Build()});
                }
                else
                {
                    string to=Place((int)route["dst"]);
                    int l=(int)At(route["legs"],0,-1);
                    string leg=l>=0 && t.Has("legs") && l<t["legs"].Count?(string)t["legs"][l]["id"]:null;
                    Finish("supply","A2",$"{Num(own)} {food} a week goes from {name} to your state {to}; {gap} a week short. Usually leave it: {to} would starve instead",
                        new[]{Build(),leg==null?null:Lever("close_leg",$"Close the leg to {to} (last resort)",Cmd("override",new{kind="close_leg",leg,weeks=26}),
                        $"{to} loses this {food} and may starve instead"),Guarantee()});
                }
                return true;
            }
            var into=routes.Where(r=>(int)r["dst"]==s && (int)r["good"]==g && (int?)r["nation"]==me).ToArray();
            // Goods that merchants wanted to bring here and no carrier could take.
            double Refused(JObject r)=>(double?)r["freightWait"]??0;
            var low=into.Where(r=>Refused(r)>.01).OrderByDescending(Refused).ToArray();
            if(low.Sum(Refused)<threshold) low=Array.Empty<JObject>();
            if(low.Length>0)
            {
                // Any stop on the way can lack carriers, not only the two ends.
                IEnumerable<int> Stops(JObject r)
                {
                    if((int)r["src"]>=0) yield return (int)r["src"];
                    for(int i=0;(int)At(r["legs"],i,-1) is var l && l>=0 && t.Has("legs") && l<t["legs"].Count;i++)
                    {
                        yield return t["states"].IndexOf((string)t["legs"][l]["from"]);
                        yield return t["states"].IndexOf((string)t["legs"][l]["to"]);
                    }
                }
                var states=new[]{s}.Concat(low.Take(5).SelectMany(Stops)).Where(i=>i>=0).Distinct();
                var lever=states.Select(Freight).FirstOrDefault(x=>x!=null);
                double turned=low.Sum(Refused);
                Finish("supply","A3b",$"Carriers are missing on the way to {name}. {Num(turned)} {food} a week cannot be brought in. Short by {gap} a week.",
                    new[]{lever?.action,Guarantee(),Build()},lever==null?"Freight construction is not available from this report. Check capacity and ongoing construction in the states along the route.":null);
                return true;
            }
            if(into.Length>0 && V("trade","noCash",me)>0)
            {
                Finish("supply","A3c",$"imports are cut for lack of trade cash; {gap} {food} a week short",new[]{Build()},"no trade-cash lever exists yet");
                return true;
            }
            var codes=into.Where(r=>Flag(r["blocked"])).Select(r=>(string)r["blocked"]).Distinct().ToArray();
            if(codes.Length>0)
            {
                int ix=Cancel(o=>(string)o["kind"] is "embargo" or "close_leg");
                Finish("supply","A3d",$"{food} routes to {name} are blocked ({string.Join(", ",codes)}); {gap} a week short",
                    new[]{ix<0?null:Lever("cancel","Cancel your own embargo or closed leg",Cmd("override",new{cancel=ix}),
                    "relations with the other nation, and traffic on that leg, resume"),Build()},
                    ix>=0?null:"the block is the other nation's: tariffs or diplomacy (Trade, Diplomacy) can lift it");
                return true;
            }
            double ramp=into.Where(r=>(double?)r["target"]>0 && (double?)r["flow"]<.8*(double)r["target"]).Sum(r=>(double)r["target"]-(double)r["flow"]);
            if(ramp<threshold) return false;
            Finish("supply","A3e",$"imports are still rising: {Num(into.Sum(r=>(double)r["flow"]))} {food} a week arrive, {Num(into.Sum(r=>(double)r["target"]))} wanted",
                new[]{Build(),Guarantee()},"wait: goods already bought arrive after their journey");
            return true;
        }

        (JObject action,string amount)? Freight(int state)
        {
            if(Owner(state)!=me) return null;
            string[] service={"haulage","railfreight","shipping","port"};
            string[] builds={"wagonyard","railway","port","port"};
            foreach(int j in Enumerable.Range(0,4).OrderByDescending(j=>V("legs","held",state*4+j)))
            {
                double goods=V("legs","held",state*4+j);
                if(goods<.5) continue;
                string build=builds[j];
                double per=j==3?0:PerLevel(state,build,recipes.ServiceIndex(service[j]),true);
                double want=per>0?Math.Max(1,Math.Ceiling(V("legs","shortPts",state*3+j)/per)):1;
                double coming=Objects(world["sites"]).Where(x=>!Flag(x["done"]) && !Flag(x["abandoned"]) && !Flag(x["retool"]) &&
                    (int)x["state"]==state && (string)x["type"]==build).Sum(x=>(double?)x["size"]??0);
                foreach(var q in Objects((world["fiscal"] as JObject)?["queue"]))
                    if((int)q["state"]==state && (string)q["type"]==build) coming+=(double?)q["size"]??0;
                double room=Math.Floor(NativeConstruction.LimitRoom(w,state,build)-NativeInvestment.QueuedLevels(w,state,build)+1e-9);
                double size=Math.Min(want-coming,room);
                if(size<=0) continue;
                string label=(string)t.Find("buildings",build)?["name"]??build,id=(string)t["states"][state]["id"];
                return (Lever("build",$"Build {size} {label} in {Place(state)}",Cmd("state_build",new{type=build,state=id,size}),
                    "the carriers need workers; the leg stays crowded until it opens",$"Freight turns away {FreightUnits(Num(goods))} a week.",
                    "Government Construction budget","months to build",id,build,size),Num(goods));
            }
            return null;
        }

        void Farms(string gap,double mod,double need,double supply)
        {
            var farms=buildings.Where(b=>(int)b["state"]==s && !Flag(b["plot"]) && Output(b,g)>0).ToArray();
            double total=farms.Sum(Cap),open=farms.Sum(Open);
            double lost=farms.Sum(b=>Flag(b["closed"])?Cap(b):Idle(b));
            double staff=open>0?farms.Sum(b=>Open(b)*(BuildingMetrics.Read(b,BuildingMetrics.Field.StaffFill)??1))/open:1;
            double inputs=open>0?farms.Sum(b=>Open(b)*Math.Min(1,BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1))/open:1;
            double made=farms.Sum(b=>WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Made)??0);
            if(made==0) made=supply;
            double[] loss={1-mod,total>0?lost/total:0,1-staff,1-inputs};
            double x=loss.Max(),count=Math.Max(1,Round(total));
            if(x<.15 || farms.Length==0)
            {
                var build=Build();
                string text=farms.Length==0?$"{name} has no {typeName??"null"}; people need {Num(need)} {food} a week":
                    $"{count} {typeName} level{(count==1?"":"s")} here make {Num(made)} {food} a week; people need {Num(need)}";
                Finish("supply","A1a",text,new[]{build,Guarantee("bridges the months until the new levels work")},build==null?"no state of yours has room for more farm levels":null);
                return;
            }
            switch(Array.IndexOf(loss,x))
            {
                case 0:
                    Finish("supply","A1e",$"the {food} harvest here is cut {Pct(x)}; {gap} a week short. It ends by itself",
                        new[]{Guarantee("bridges the cut harvest")},"granary release is not available yet");
                    break;
                case 1:
                    var held=farms.FirstOrDefault(b=>Flag(b["bankHeld"]) && !Flag(b["closed"]));
                    var idle=farms.FirstOrDefault(b=>Idle(b)>0 && !Flag(b["closed"]) && ((int?)b["ownerType"]==4 || Flag(t.Find("buildings",type)?["public"])));
                    string cost=held==null?null:Money(NativeFirms.HeldPrice(w,Array.IndexOf(buildings,held)));
                    Finish("supply","A1d",$"{Round(lost)} of {count} {typeName} levels here stand closed or idle{(held!=null?"; one is held by the bank":"")}; {gap} {food} a week short",
                        new[]{held==null?null:Lever("buy_held",$"Buy the bank-held {typeName} (£{cost})",Cmd("buy_held",new{building=held["id"]}),
                            "the treasury owns the farm: its losses are yours",cost:$"£{cost} from the treasury"),
                            idle==null?null:Lever("open",$"Reopen the idle {typeName} levels",Cmd("set_idle",new{building=idle["id"],op="open"}),"they need workers again"),
                            Guarantee(),Build()},held!=null || idle!=null?null:"the owners idled or scrapped them: they reopen on their own when farming pays");
                    break;
                case 2:
                    var paid=((world["fiscal"] as JObject)?["fullSubsidy"] as JArray)?[me] as JArray;
                    bool sub=type!=null && !(paid?.Values<string>().Contains(type)??(type is "wagonyard" or "railway" or "port"));
                    Finish("supply","A1b",$"{typeName} here is {Pct(staff)} staffed ({count} levels); {gap} {food} a week short",
                        new[]{sub?Lever("subsidy",$"Subsidise {typeName} in full",Cmd("nudge",new{kind="subsidy",type,on=true}),
                            "the Subsidies line grows while it runs; it applies to every state",cost:"the treasury covers every farm's losses each week (Subsidies line)"):null,Guarantee(),Build()});
                    break;
                default:
                    var miss=recipes.ForBuilding(farms[0]).Inputs.Select((input,i)=>(input,fill:farms.Min(b=>At(b["inFill"],i,1))))
                        .Where(o=>!o.input.IsService && o.fill<.9).OrderBy(o=>o.fill).Select(o=>o.input).FirstOrDefault();
                    string missing=miss==null?"an input":Name(t["goods"][miss.Index]);
                    string maker=miss==null?null:(string)w.Data["stapleBuildings"][miss.Index];
                    Finish("supply","A1c",$"the farms here run on {Pct(inputs)} of their inputs: short of {missing}; {gap} {food} a week short",
                        new[]{maker==null?null:Build($"to make the {missing}",maker),Guarantee()},"importing the input is not a button: set a Guarantee on it from the state page");
                    break;
            }
        }
    }
}
