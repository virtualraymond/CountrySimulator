using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static JObject Factor(string key,double value)=>new JObject{["factor"]=key,["value"]=value};
        static void ApplyLimits(NativeWorld w,GameTables t,JArray reasons,JArray exits,double mf,
            Action<int,int,double> across,Func<JObject,double[],double> emigrate)
        {
            int S=t["states"].Count,R=t.Rows("overseas_regions").Count(),P=Scalar.Integer(w.State["pop"]["nP"]);
            int co=t.Has("professions")?t["professions"].IndexOf("cottagers"):-1;
            var ties=D(w,"pop","ties");
            var noted=D(w,"pop","migNoted");
            var capped=D(w,"pop","outNoted");
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            writer.Write(mf);writer.Write(co>=0?Scalar.Real(w.Data["populationMeta"]["pw"][co]):0);
            for(int s=0;s<S;s++)
            {
                int n=(int)At(w,w.State["states"]["nation"],s);
                writer.Write(Freedom(w,n,out _)>0?.25:0);
                writer.Write(At(w,w.State["households"]["jobless"],s));
                writer.Write(capped[s]);
            }
            foreach(var e in exits)
            {
                writer.Write(Scalar.Integer(e["s"])); writer.Write(Scalar.Integer(e["p"])); writer.Write(Scalar.Integer(e["g"]));
                writer.Write(Scalar.Text(e["kind"])=="move"?Scalar.Integer(e["t"]):S+Scalar.Integer(e["r"]));
                writer.Write(Scalar.OptionalInteger(e["q"])??0); writer.Write(Scalar.OptionalReal(e["room"])??0);
                foreach(var age in e["take"]) writer.Write(Scalar.Real(age));
            }
            Sparse(writer,ties); writer.Write(-1);
            Sparse(writer,noted); writer.Write(-1);
            var result=MigrationLimits.Run(new JObject{
                ["states"]=S,["regions"]=R,["professions"]=P,["co"]=co,["exits"]=exits.Count,
                ["ages"]=Encode(D(w,"pop","n")),["data"]=stream.ToArray()
            });
            using var reader=new BinaryReader(new MemoryStream((byte[])result["data"]));
            int Int()=>reader.ReadInt32();
            double Num()=>reader.ReadDouble();
            JObject State(int i)=>new JObject{["type"]="state",["id"]=t["states"][i]["id"]};
            Num();
            for(int s=Int();s>=0;s=Int())
            {
                capped[s]=Num();
                reasons.Add(new JObject{["kind"]="migrate",["actor"]=State(s),["act"]="cap",["amount"]=capped[s],
                    ["because"]=new JArray(Factor("planned",Num()),Factor("cap_limit",Num()))});
            }
            for(int i=Int();i>=0;i=Int()) ties[i]=Num();
            Transfers transfers=null;
            for(int i=0;i<exits.Count;i++)
            {
                var e=(JObject)exits[Int()];
                double young=Num(),workers=Num(),old=Num();
                Num();
                double expected=Num(),moved;
                if(Scalar.Text(e["kind"])=="move")
                {
                    transfers??=new Transfers(w);
                    moved=transfers.Move(Scalar.Integer(e["g"]),Scalar.Integer(e["t"])*P+Scalar.Integer(e["q"]),young,workers,old,false,across);
                    ties[Scalar.Integer(e["s"])*S+Scalar.Integer(e["t"])]+=moved;
                }
                else moved=emigrate(e,new[]{young,workers,old});
                if(moved!=expected) throw new InvalidDataException("Migration accounting mismatch at exit "+i);
            }
            while(reader.BaseStream.Position<reader.BaseStream.Length)
            {
                int key=Int(),i=Int(),s=key/(S+R),d=key%(S+R);
                double amount=Num();
                noted[key]=Math.Max(0,amount);
                var because=new JArray();
                if(i>=0)
                {
                    var e=exits[i];
                    because.Add(Factor("gap",Scalar.Real(e["gap"])));
                    because.Add(Factor("p_home",Scalar.Real(e["pHome"])));
                    because.Add(Factor("p_dest",Scalar.Real(e["pDest"])));
                    because.Add(Factor("cost_weeks",Scalar.Real(e["cost"])));
                    because.Add(Factor("chain",Scalar.Real(e["chain"])));
                    because.Add(Factor("land",Scalar.OptionalReal(e["land"])??0));
                }
                reasons.Add(new JObject{
                    ["kind"]="migrate",["actor"]=State(s),["act"]=d<S?"move":"emigrate",
                    ["target"]=d<S?State(d):new JObject{["type"]="region",["id"]=t["overseas_regions"][d-S]["id"]},
                    ["amount"]=amount,["because"]=because
                });
            }
        }
    }
}
