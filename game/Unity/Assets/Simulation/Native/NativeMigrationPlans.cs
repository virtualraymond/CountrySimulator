using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static double At(NativeWorld w,JToken marker,int i,double fallback=0)
        {
            if(marker==null || marker.Type==JTokenType.Null) return fallback;
            if (marker is JArray values)
                return i >= 0 && i < values.Count ? Scalar.OptionalReal(values[i]) ?? fallback : fallback;
            var a=w.Column(marker);
            return i<a.Length?NativeWorld.NumberAt(a, i):fallback;
        }

        static int Reform(NativeWorld w,GameTables tables,int n)
        {
            int step=(int)At(w,w.State["nations"]["landReform"],n,-1);
            if(w.State["politics"] is JObject && step>=0) return step;
            var laws=tables["nations"][n]["laws"] as JObject;
            string id=Scalar.Text((laws?["land_reform"]??laws?["land_tenure"]));
            return id?.Split('.').Last() switch {
                "serfdom" or "bonded_tenancy"=>0,
                "tenant_farmers" or "estates_enclosure" or "common_land"=>1,
                "homesteading" or "settlers_grants"=>3,
                _=>2
            };
        }

        static int Freedom(NativeWorld w,int n,out JArray members)
        {
            var d=w.State["diplo"] as JObject;
            int leader=(int)At(w,d?["union"],n,-1);
            var bloc=leader<0?null:(d?["blocs"] as JArray)?.FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
            members=bloc?["members"] as JArray??new JArray();
            return Scalar.OptionalInteger((bloc?["principles"] as JObject)?["freedom_of_movement"])??0;
        }

        static byte[] Edges(NativeWorld w,GameTables t)
        {
            using var stream=new MemoryStream();
            using var writer=new BinaryWriter(stream);
            var l=w.State["legs"] as JObject;
            int i=0;
            foreach(var row in t.Rows("legs"))
            {
                int a=t["states"].IndexOf(Scalar.Text(row["from"])),b=t["states"].IndexOf(Scalar.Text(row["to"]));
                if(a<0 || b<0) throw new InvalidDataException("Unknown migration route state");
                string terrain=Scalar.Text(row["terrain"])??"";
                var modes=row["modes"] as JArray;
                bool river=modes!=null?modes.Values<string>().Contains("river"):
                    Scalar.OptionalFlag(row["navigable"])??((Scalar.Text(row["river"])??"").IndexOf("(navigable)",StringComparison.OrdinalIgnoreCase)>=0);
                bool terrainAllowsRail=row["roadFactor"]?.Type is JTokenType.Integer or JTokenType.Float
                    ? row["railFactor"]?.Type is JTokenType.Float or JTokenType.Integer &&
                      !(terrain.IndexOf("mountain",StringComparison.OrdinalIgnoreCase)>=0 && Scalar.OptionalFlag(row["pass"])==false)
                    : terrain!="MountainNoPass";
                bool tracks=At(w,l?["railOwn"],2*i)+At(w,l?["railOwn"],2*i+1)>0 || At(w,l?["railLevels"],i)>0;
                bool rail=terrainAllowsRail && tracks && (modes==null || modes.Values<string>().Contains("rail"));
                writer.Write(a); writer.Write(b);
                writer.Write((byte)((At(w,l?["closed"],i)!=0?1:0)|(rail?2:0)|(river||At(w,l?["canal"],i)!=0?4:0)));
                i++;
            }
            return stream.ToArray();
        }

        static void Sparse(BinaryWriter writer,double[] a)
        {
            for(int i=0;i<a.Length;i++) if(a[i]!=0) {writer.Write(i);writer.Write(a[i]);}
        }

        static byte[] Plans(NativeWorld w,GameTables t,JObject inputs,double mf,JArray exits)
        {
            var packet=new JObject{["edges"]=Edges(w,t)};
            var p=w.State["pop"];
            if(Scalar.Flag(p["switch"]["migration"]))
            {
                var nations=new JArray();
                var nat=w.State["nations"];
                for(int i=0;i<t["nations"].Count;i++)
                {
                    int level=Freedom(w,i,out var members);
                    nations.Add(new JArray(At(w,nat["par"],i,1),At(w,nat["landReform"],i,-1),Reform(w,t,i),
                        At(w,nat["immigration"],i,-1),level>=3?1:0,level>=2?.5:0,members));
                }
                var prof=new JArray();
                var meta=w.Data["populationMeta"];
                for(int j=0;j<Scalar.Integer(meta["nP"]);j++)
                {
                    string id=Scalar.Text(meta["ids"][j]);
                    var rule=meta["prof"][j];
                    bool low=id is "cottagers" or "farmers" or "servants" or "hands" or "operatives";
                    bool rent=meta["rentPayers"].Values<string>().Contains(id);
                    prof.Add(new JArray(meta["pw"][j],rule["m"],rule["mYeoman"]??rule["m"],low,rent));
                }
                packet["nations"]=nations; packet["professions"]=prof; packet["mf"]=mf; packet["pin"]=p["pin"];
                using var stream=new MemoryStream();
                using var writer=new BinaryWriter(stream);
                foreach(var marker in new[]{w.State["states"]["nation"],p["n"],p["freeLand"],inputs["wage"],inputs["u"],
                    inputs["ls"],inputs["wfh"],inputs["plotIncome"],inputs["yeomanShare"],inputs["rent"],inputs["plotRoom"],
                    (w.State["politics"] as JObject)?["pullMult"],w.State["households"]["onPlot"],(w.State["labour"] as JObject)?["plotWage"]})
                {
                    if(marker==null || marker.Type==JTokenType.Null) {writer.Write(-1);continue;}
                    var a=w.Column(marker);
                    writer.Write(a.Length);
                    foreach(object x in a) writer.Write(Convert.ToDouble(x));
                }
                Sparse(writer,D(w,"pop","ties"));
                packet["data"]=stream.ToArray();
            }
            var data=(byte[])MigrationPlans.Run(packet,t)["data"];
            using var reader=new BinaryReader(new MemoryStream(data));
            int S=t["states"].Count;
            var travel=reader.ReadBytes(S*S);
            while(reader.BaseStream.Position<data.Length)
                exits.Add(new JObject {
                    ["kind"]="move",["s"]=reader.ReadInt32(),["p"]=reader.ReadInt32(),["g"]=reader.ReadInt32(),
                    ["t"]=reader.ReadInt32(),["q"]=reader.ReadInt32(),
                    ["take"]=new JArray(reader.ReadDouble(),reader.ReadDouble(),reader.ReadDouble()),
                    ["xw"]=reader.ReadDouble(),["gap"]=reader.ReadDouble(),["pHome"]=reader.ReadDouble(),["pDest"]=reader.ReadDouble(),
                    ["cost"]=reader.ReadDouble(),["chain"]=reader.ReadDouble(),["land"]=reader.ReadByte(),["room"]=reader.ReadDouble()
                });
            return travel;
        }
    }
}
