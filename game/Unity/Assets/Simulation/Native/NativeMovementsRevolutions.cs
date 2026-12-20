using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMovements
    {
        static void ReasonRev(NativeWorld w,JArray reasons,int n,string act,JToken amount,JArray because)=>
            Record(w,reasons,new JObject {["kind"]="event",["actor"]=new JObject {["type"]="nation",["id"]=w.Data["nations"]["rows"][n]["id"]},
                ["act"]=act,["target"]=new JObject {["type"]="event",["id"]="L11"},["amount"]=amount,["because"]=because});

        public static void Revolutions(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=w.State["politics"];
            if(!(p is JObject)) return;
            var m=Ensure(w);
            if(!(w.Data["movements"]?["rows"] is JArray types) || types.Count==0) return;
            var byId=m["list"].ToDictionary(x=>Scalar.Integer(x["id"]));
            var nations=new JArray();
            for(int i=0;i<Scalar.Integer(w.State["dims"]["nNations"]);i++)
            {
                var rev=m["rev"][i] as JObject;
                nations.Add(new JArray(rev?["id"]??JValue.CreateNull(),rev?["last"]??0,rev?["progress"]??0,
                    At(w,p["revCool"],i),Security(w,i)["revolution"]));
            }
            var week=w.State["week"];
            var result=Ledger.Simulation.Revolutions.Run(new JObject {["week"]=week,["nations"]=nations,
                ["movements"]=new JArray(m["list"].Select(x=>new JArray(x["nation"],x["id"],x["activism"])))});
            foreach(var row in result["rows"])
            {
                int n=Scalar.Integer(row["n"]);
                var nation=w.Data["nations"]["rows"][n]["id"];
                var rev=m["rev"];
                var percent=w.Column<sbyte>(p["rev"]);
                if(Scalar.Flag(row["stop"]))
                {
                    var prior=rev[n];
                    byId.TryGetValue(Scalar.Integer(prior["id"]),out var old);
                    ReasonRev(w,reasons,n,"organising_stopped",prior["progress"],new JArray(
                        old==null?Line("disbanded",1):Line("activism",Scalar.Real(old["activism"]))));
                    rev[n]=null;percent[n]=0;
                }
                if(row["id"]==null) continue;
                var x=byId[Scalar.Integer(row["id"])];
                void Alert(string kind)=>Record(w,(JArray)w.State["alerts"],new JObject {["kind"]=kind,["nation"]=nation,["movement"]=x["typeId"]});
                JArray Terms()=>new JArray(Line("activism",Scalar.Real(x["activism"])),Line("support",Scalar.Real(x["support"])));
                if(Scalar.Flag(row["start"]))
                {
                    rev[n]=new JObject {["id"]=x["id"],["typeId"]=x["typeId"],["progress"]=0,["last"]=week};
                    Alert("revolution-brewing");
                    ReasonRev(w,reasons,n,"brewing",x["activism"],Terms());
                }
                rev[n]["last"]=row["last"];
                NativeWorld.Put(rev[n],"progress",Scalar.Real(row["progress"]));
                percent[n]=(sbyte)Scalar.Integer(row["percent"]);
                if(!Scalar.Flag(row["trigger"])) continue;
                var rise=Rise(w,n,x);
                m["uprising"]??=new JArray();
                Set(m["uprising"],n,new JObject {["movement"]=x["typeId"],["states"]=rise["states"],["week"]=week});
                Alert("revolution");
                var terms=Terms();
                terms.Add(Line("states",rise["states"].Count()));
                ReasonRev(w,reasons,n,"revolution",x["support"],terms);
                NativeEvents.Open(w,reasons,scratch,new JObject {["event"]="L11",["nation"]=n,["kind"]="situation",
                    ["unit"]=new JObject {["rebels"]=rise["rebels"],["movement"]=x["id"],["typeId"]=x["typeId"],["states"]=rise["states"]}});
                rev[n]=null;percent[n]=0;
            }
        }
        static JObject Rise(NativeWorld w,int n,JToken x)
        {
            var p=w.State["politics"];
            int np=w.Data["professions"]["rows"].Count();
            var owners=Numbers(w,w.State["states"]["nation"]);
            var states=Enumerable.Range(0,owners.Length).Where(s=>owners[s]==n).ToArray();
            var edges=new JArray();
            var index=w.Data["states"]["index"];
            foreach(var leg in w.Data["legs"]?["rows"]??new JArray())
            {
                int a=Scalar.OptionalInteger(index[Scalar.Text(leg["from"])])??-1,b=Scalar.OptionalInteger(index[Scalar.Text(leg["to"])])??-1;
                if(states.Contains(a)&&states.Contains(b)) edges.Add(new JArray(a,b));
            }
            var values=new List<double>();
            for(int j=0;j<np*8;j++) values.Add(At(w,p["lean"],n*np*8+j));
            foreach(int s in states)
            {
                for(int g=0;g<8;g++) values.Add(At(w,p["weightS"],s*8+g));
                values.Add(At(w,p["revAcc"],s));
                for(int j=s*np;j<(s+1)*np;j++)
                {
                    values.Add(At(w,p["rad"],j));
                    values.Add(p["revAcc"]!=null?At(w,p["headsPrev"],j):0);
                }
            }
            var result=Ledger.Simulation.Revolutions.Run(new JObject {["states"]=new JArray(states),["edges"]=edges,
                ["P"]=np,["NG"]=8,["support"]=x["support"],["influences"]=x["influences"],["supports"]=x["supports"],
                ["igSupport"]=new JArray(Numbers(w,x["igSupport"])),["data"]=Encode(values)});
            w.Column<int>(p["revCool"])[n]=Scalar.Integer(w.State["week"])+Scalar.Integer(result["cooldown"]);
            var data=Decode(result["data"]);
            int i=0;
            foreach(int s in states)
            {
                if(p["revAcc"]!=null) w.Column<double>(p["revAcc"])[s]=data[i];
                Array.Copy(data,++i,w.Column<double>(p["rad"]),s*np,np);
                i+=np;
            }
            return result;
        }
    }
}
