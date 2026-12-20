using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        static partial void SpecialCard(NativeWorld w,JObject card,ref JArray choices,JArray reasons,JObject scratch,string choice,ref bool handled);
        static void SpecialCard(NativeWorld w,JObject card,ref JArray choices,JArray reasons,JObject scratch,string choice)
        {
            bool handled=false;
            SpecialCard(w,card,ref choices,reasons,scratch,choice,ref handled);
            if(!handled) throw new InvalidOperationException("Missing political choice "+card["event"]);
        }

        static int BuildingClass(NativeWorld w,JToken b)
        {
            string type=(string)b["type"];
            if(!(w.Data["buildings"]?["index"]?[type] is JToken i)) return 3;
            var group=(string)w.Data["buildings"]["rows"][(int)i]["group"];
            if(group==null) return type=="farm"||type=="plantation"?0:type=="mill"||type=="ironworks"?2:3;
            return group.StartsWith("Land",StringComparison.Ordinal)?0:group.StartsWith("Mines",StringComparison.Ordinal)?1:
                group.StartsWith("Works",StringComparison.Ordinal)?2:3;
        }

        static IEnumerable<int> FarmStates(NativeWorld w,int n)
        {
            var s=w.State;
            int count=(int)s["dims"]["nStates"];
            var output=new double[count,4];
            foreach(var b in s["buildings"])
            {
                double made=(double?)b["acct"]?["made"]??0;
                if(!(made>0) || !(w.Data["buildings"]?["index"]?[(string)b["type"]] is JToken i)) continue;
                string good=(string)w.Data["buildings"]["rows"][(int)i]["output"];
                if(good==null || !(w.Data["goods"]["index"][good] is JToken g)) continue;
                int state=(int)b["state"];
                output[state,BuildingClass(w,b)]+=made*Value(w,s["markets"],"price",state*(int)s["dims"]["nGoods"]+(int)g);
            }
            for(int i=0;i<count;i++)
            {
                if(Value(w,s["states"],"nation",i)!=n) continue;
                double total=output[i,0]+output[i,1]+output[i,2]+output[i,3];
                if(total>0 && output[i,0]>=.5*total) yield return i;
            }
        }

        public static void WageShock(NativeWorld w,int state,double mult)
        {
            var s=w.State; var labour=s["labour"];
            int count=w.Column(s["households"]["cash"]).Length/(int)s["dims"]["nStates"];
            foreach(var b in s["buildings"])
                if((bool?)b["plot"]!=true && (int)b["state"]==state && (int?)b["ownerType"]!=4 && (double?)b["wage"]>0)
                    b["wage"]=(double)b["wage"]*mult;
            for(int p=0;p<count;p++) if(Value(w,labour,"wp",p)!=0)
            {
                w.Column<double>(labour["wage"])[state*count+p]*=mult;
                w.Column<double>(labour["wageMonth"])[state*count+p]*=mult;
            }
        }

        static double CityShare(NativeWorld w,int state)
        {
            var pop=w.State["pop"];
            if((bool?)pop?["on"]!=true || !(pop["n"] is JObject)) return 0;
            var rows=(JArray)w.Data["professions"]["rows"];
            var people=w.Column<double>(pop["n"]);
            var city=new int[rows.Count];
            var sizes=new double[rows.Count];
            double all=0,beds=0,urbanBeds=0,urban=0;
            for(int p=0;p<rows.Count;p++)
            {
                int i=(state*rows.Count+p)*3;
                double size=sizes[p]=people[i]+people[i+1]+people[i+2];
                all+=size;
                string id=(string)rows[p]["id"];
                city[p]=id switch {
                    "servants"=>-1,
                    "hands" or "operatives" or "mechanics" or "bookkeepers" or "bureaucrats" or "clergymen"
                        or "officers" or "merchants" or "professionals" or "proprietors"=>1,
                    _=>0 };
                double rate=id switch { "merchants" or "professionals"=>.04,"proprietors"=>1.0/6,"gentry"=>.25,_=>0 };
                beds+=size*rate;
                if(city[p]==1) urbanBeds+=size*rate;
            }
            double share=beds>0?urbanBeds/beds:0;
            for(int p=0;p<rows.Count;p++) urban+=city[p]==1?sizes[p]:city[p]==-1?share*sizes[p]:0;
            return all>0?urban/all:0;
        }

        static partial void PoliticalCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice)
        {
            string id=(string)card["event"];
            var s=w.State; var p=s["politics"];
            int n=(int)card["nation"], week=(int)s["week"];
            int state=card["unit"]?.Type==JTokenType.Integer?(int)card["unit"]:-1;
            switch(id)
            {
                case "L01": case "L02": case "L03": case "L06": case "L10": case "H05": choices=new JArray("A","B","C"); break;
                case "P5_PETITION": choices=new JArray("A","B"); break;
                case "L07": case "L11":
                    SpecialCard(w,card,ref choices,reasons,scratch,choice);
                    return;
                default:return;
            }
            if(choice==null) return;
            void Add(string key,JObject record) => ((JArray)p[key]).Add(record);
            void Memory(int group,int value,int duration=104) => Add("memory",new JObject {
                ["nation"]=n,["group"]=group,["value"]=value,["until"]=week+duration,["code"]=id=="P5_PETITION"?"petition":id });
            void Window(int lg)
            {
                var windows=w.Column<int>(p["window"]); int i=n*21+lg;
                windows[i]=Math.Max(windows[i],week+52);
            }
            void Modifier(string field,double mult,int weeks,int where=-1) => Add("mods",new JObject {
                ["nation"]=n,["state"]=where,["field"]=field,["cls"]=-1,["mult"]=mult,["until"]=week+weeks,["code"]=id });
            switch(id)
            {
                case "L01":
                    if(choice=="A") Add("strikes",new JObject { ["state"]=state,["until"]=week+4+w.Random["politics"].Int(9),["code"]=id });
                    else if(choice=="B") { WageShock(w,state,1.1); Memory(3,2); }
                    else
                    {
                        Memory(3,-3);
                        NativeMovements.AddUnrest(w,state,15);
                        foreach(string prof in new[]{"hands","operatives","mechanics"})
                            if(w.Data["professions"]?["index"]?[prof] is JToken index)
                                Add("orgMods",new JObject { ["nation"]=n,["prof"]=index,["add"]=-.1,["since"]=week,
                                    ["decay"]=false,["until"]=week+104,["code"]="strike_broken" });
                    }
                    break;
                case "L02":
                    if(choice=="A") { WageShock(w,state,.95); NativeMovements.AddUnrest(w,state,5); }
                    else if(choice=="B")
                    {
                        double wages=0;
                        foreach(var b in s["buildings"]) if((int)b["state"]==state && BuildingClass(w,b)==2)
                            wages+=(double?)b["acct"]?["wages"]??0;
                        Add("queue",new JObject { ["kind"]="mediate",["nation"]=n,["state"]=state,["perWeek"]=.025*wages,["weeks"]=13 });
                    }
                    else { Memory(0,-3); Modifier("investMult",.8,52); }
                    break;
                case "H05":
                    var grain=w.Data["goods"]["index"]["grain"];
                    if(choice=="A") { NativeMovements.AddUnrest(w,state,-10); Memory(3,-3,52); Memory(4,-3,52); }
                    else if(grain!=null)
                    {
                        if(choice=="B") Add("priceCap",new JObject { ["state"]=state,["good"]=grain,["cap"]=1.25,
                            ["price"]=1.25*((double?)w.Data["goods"]["rows"][(int)grain]["basePrice"]??1),["until"]=week+26 });
                        else Dispatch(w,reasons,scratch,"override",NationId(w,n),new JObject { ["kind"]="guarantee",
                            ["state"]=w.Data["states"]["rows"][state]["id"],["good"]="grain",["weeks"]=13 },"politics");
                    }
                    Window(6); Window(1);
                    break;
                case "L06":
                    if(choice=="A") { foreach(int farm in FarmStates(w,n)) NativeMovements.AddUnrest(w,farm,-15); Memory(4,-3); }
                    else if(choice=="B")
                    {
                        foreach(var loan in s["credit"]?["loans"] as JArray??new JArray())
                        {
                            if((int)loan["bType"]!=1) continue;
                            var b=s["buildings"][(int)loan["bId"]];
                            if(Value(w,s["states"],"nation",(int)b["state"])==n && BuildingClass(w,b)==0)
                                loan["pausedUntil"]=week+104;
                        }
                        Memory(0,-3);
                    }
                    else SeedLoans(w,n,FarmStates(w,n),-1,id);
                    break;
                case "L03":
                    if(choice=="A") Modifier("outMult",.9,520);
                    else SpecialCard(w,card,ref choices,reasons,scratch,choice);
                    break;
                case "L10":
                    if(choice=="B") Modifier("stateTaxMult",.5,260,state);
                    else if(choice=="C") SpecialCard(w,card,ref choices,reasons,scratch,choice);
                    else
                    {
                        NativeMovements.AddUnrest(w,state,-20);
                        if(!(scratch["politicsPin"] is JObject pin)) break;
                        double output=pin["weekOutput"] is JArray arr?(double)arr[n]:Value(w,pin,"weekOutput",n);
                        double paid=13*(.006*output*Value(w,p,"campaignCostMult",n));
                        if(!(paid>0)) break;
                        PayHouseholds(w,n,state,paid,false);
                        if(s["fiscal"] is JObject fiscal)
                        {
                            w.Column<double>(s["flows"]["spendWeek"])[18*n+13]+=paid;
                            w.Column<double>(fiscal["spendTotal"])[18*n+13]+=paid;
                            w.Column<double>(fiscal["spendMonth"])[n]+=paid;
                        }
                    }
                    break;
                case "P5_PETITION":
                    if(choice=="A")
                    {
                        int demand=(int)Value(w,p,"demand",n*8+5,-1);
                        Window(demand>=0 && (string)w.Data["laws"]["rows"][demand]["group"]=="franchise"?13:10);
                    }
                    else { Memory(5,-2); Memory(3,-1); }
                    bool found=false; int first=-1;
                    for(int i=0;i<(int)s["dims"]["nStates"];i++)
                    {
                        if(Value(w,s["states"],"nation",i)!=n) continue;
                        if(first<0) first=i;
                        if(CityShare(w,i)<.3) continue;
                        found=true;
                        NativeMovements.AddUnrest(w,i,10);
                    }
                    if(!found)
                    {
                        string capital=(string)w.Data["nations"]["rows"][n]["capital"];
                        int where=capital==null?first:(int?)w.Data["states"]["index"][capital]??first;
                        if(where>=0) NativeMovements.AddUnrest(w,where,10);
                    }
                    break;
            }
        }
    }
}
