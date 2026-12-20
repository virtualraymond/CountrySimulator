using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void Defiant(NativeWorld w,JArray reasons,JObject scratch,int n,int g) =>
            new GroupContext(w).Defy(reasons,scratch,n,g);

        sealed partial class GroupContext
        {
            public void Defy(JArray reasons,JObject scratch,int n,int g)
            {
                int k=n*8+g;
                if(week<Get("defiantCool",k))return;
                var packet=new JObject{["week"]=week,["n"]=n,["g"]=g,["cool"]=Get("defiantCool",k),["refuse"]=Get("bondRefuseUntil",n)};
                if(g==3)
                {
                    packet["rng"]=new JArray(world.Random["politics"].Capture());
                    var states=new JArray();
                    for(int s=0;s<S;s++)if(Country(s)==n)
                    {
                        var row=new JArray(s);
                        for(int j=0;j<P;j++)row.Add(scratch["politicsPin"]["heads"][s*P+j]);
                        states.Add(row);
                    }
                    packet["states"]=states;
                    packet["strikes"]=new JArray(p["strikes"].Where(x=>Country((int)x["state"])==n).Select(x=>new JArray(x["state"],x["until"])));
                    packet["general"]=new JArray(p["cool"].Where(x=>(string)x["code"]=="L03"&&(int)x["nation"]==n).Select(x=>new JArray(x["state"],x["until"])));
                }
                if(g==4)
                {
                    var values=new JArray();
                    foreach(var b in state["buildings"])
                    {
                        int s=(int)b["state"];string id=(string)b["type"];
                        if(Country(s)!=n||!((double?)(b["acct"] as JObject)?["made"]>0))continue;
                        int? index=(int?)data["buildings"]["index"][id];if(index==null)continue;
                        string output=(string)data["buildings"]["rows"][index.Value]["output"];
                        int? good=output==null?null:(int?)data["goods"]["index"][output];if(good==null)continue;
                        values.Add(s);values.Add((int?)data["classMap"][id]??3);values.Add(b["acct"]["made"]);
                        values.Add(At(state["markets"]["price"],s*K+good.Value));
                    }
                    packet["output"]=Pack(values);
                }
                var result=Defiance.Run(packet,NativeData.Tables(data));
                Put("defiantCool",k,(int)result["cool"]);
                void Reason(string act,int amount,JArray because)=>reasons.Add(new JObject{["week"]=week,["kind"]="event",
                    ["actor"]=new JObject{["type"]="nation",["id"]=Nation(n)},["act"]=act,["amount"]=amount,["because"]=because});
                Reason("defiant",g,new JArray(new JObject{["factor"]="group",["value"]=c["G"][g]}));
                if((bool?)result["boycott"]==true)Put("boycott",n,1);
                if(result["refuse"]!=null)Put("bondRefuseUntil",n,(int)result["refuse"]);
                foreach(var mod in result["mods"])((JArray)p["mods"]).Add(mod);
                if(result["rng"]!=null)
                {
                    foreach(var strike in result["strikes"])
                    {
                        world.Random["politics"].NextU32();((JArray)p["strikes"]).Add(strike);
                    }
                    if(result["general"]!=null)
                    {
                        ((JArray)p["cool"]).Add(result["general"]);
                        foreach(string key in new[]{"COMBINATION","WORKING_HOURS"})
                        {
                            int i=n*21+Law(key);Put("window",i,System.Math.Max(Get("window",i),week+(int)c["LAW"]["WINDOW_WEEKS"]));
                        }
                        ((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]="general-strike",["nation"]=Nation(n)});
                        Reason("L03",(int)result["count"],new JArray());
                        NativeEvents.Open(world,reasons,scratch,new JObject{["event"]="L03",["nation"]=n,["unit"]=n,["kind"]="situation"});
                    }
                }
                if(result["farms"]!=null)foreach(int s in result["farms"].Values<int>())NativeMovements.AddUnrest(world,s,(int)result["unrest"],null);
                if((bool?)result["petition"]==true)NativeEvents.Open(world,reasons,scratch,new JObject{["event"]="P5_PETITION",["nation"]=n,["unit"]=n});
            }
        }
    }
}
