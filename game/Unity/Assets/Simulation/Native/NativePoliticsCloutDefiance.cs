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
                System.Collections.Generic.SortedDictionary<int,double[]> production=null;
                var packet=new JObject{["week"]=week,["n"]=n,["g"]=g,["cool"]=Get("defiantCool",k),["refuse"]=Get("bondRefuseUntil",n)};
                if(g==3)
                {
                    packet["rng"]=new JArray(world.Random["politics"].Capture());
                    var states=new JArray();
                    for(int s=0;s<S;s++)if(Country(s)==n)
                    {
                        var row=new JArray(s);
                        for(int j=0;j<P;j++)row.Add(At(scratch["politicsPin"]["heads"],s*P+j));
                        states.Add(row);
                    }
                    packet["states"]=states;
                    packet["strikes"]=new JArray(p["strikes"].Where(x=>Country(Scalar.Integer(x["state"]))==n).Select(x=>new JArray(x["state"],x["until"])));
                    packet["general"]=new JArray(p["cool"].Where(x=>Scalar.Text(x["code"])=="L03"&&Scalar.Integer(x["nation"])==n).Select(x=>new JArray(x["state"],x["until"])));
                }
                if(g==4)
                {
                    production=new System.Collections.Generic.SortedDictionary<int,double[]>();
                    foreach(var b in state["buildings"])
                    {
                        int s=Scalar.Integer(b["state"]);string id=Scalar.Text(b["type"]);
                        if(Country(s)!=n||!(WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Made)>0))continue;
                        int? index=Scalar.OptionalInteger(data["buildings"]["index"][id]);if(index==null)continue;
                        string output=Scalar.Text(data["buildings"]["rows"][index.Value]["output"]);
                        int? good=output==null?null:Scalar.OptionalInteger(data["goods"]["index"][output]);if(good==null)continue;
                        if(!production.TryGetValue(s,out var sums)) production.Add(s,sums=new double[4]);
                        int cls=Scalar.OptionalInteger(data["classMap"][id])??3;
                        sums[cls]+=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Made)*At(state["markets"]["price"],s*K+good.Value);
                    }
                }
                var result=Defiance.Run(packet,NativeData.Tables(data),production);
                Put("defiantCool",k,Scalar.Integer(result["cool"]));
                void Reason(string act,int amount,JArray because)=>reasons.Add(new JObject{["week"]=week,["kind"]="event",
                    ["actor"]=new JObject{["type"]="nation",["id"]=Nation(n)},["act"]=act,["amount"]=amount,["because"]=because});
                Reason("defiant",g,new JArray(new JObject{["factor"]="group",["value"]=c["G"][g]}));
                if(Scalar.OptionalFlag(result["boycott"])==true)Put("boycott",n,1);
                if(result["refuse"]!=null)Put("bondRefuseUntil",n,Scalar.Integer(result["refuse"]));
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
                            int i=n*21+Law(key);Put("window",i,System.Math.Max(Get("window",i),week+Scalar.Integer(c["LAW"]["WINDOW_WEEKS"])));
                        }
                        ((JArray)state["alerts"]).Add(new JObject{["week"]=week,["kind"]="general-strike",["nation"]=Nation(n)});
                        Reason("L03",Scalar.Integer(result["count"]),new JArray());
                        NativeEvents.Open(world,reasons,scratch,new JObject{["event"]="L03",["nation"]=n,["unit"]=n,["kind"]="situation"});
                    }
                }
                if(result["farms"]!=null)foreach(int s in result["farms"].Values<int>())NativeMovements.AddUnrest(world,s,Scalar.Integer(result["unrest"]),null);
                if(Scalar.OptionalFlag(result["petition"])==true)NativeEvents.Open(world,reasons,scratch,new JObject{["event"]="P5_PETITION",["nation"]=n,["unit"]=n});
            }
        }
    }
}
