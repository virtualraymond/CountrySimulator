using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        public static void RebuildMembership(NativeWorld w) => new GroupContext(w).Count(null,null);
        public static void Clout(NativeWorld w,JArray reasons,JObject scratch) => new GroupContext(w).Count(reasons,scratch);
        sealed partial class GroupContext
        {
            int Law(string name)=>Scalar.Integer(c["L"][name]);
            int LawAt(int n,string name)=>(int)Get("law",n*21+Law(name));
            int Row(int lg,int step)=>(int)At(info["rowOf"][lg],step,-1);
            bool Knows(int n,string id)
            {
                var tech=data["techs"];
                return tech?["index"]?[id]!=null && At(state["nations"]["tech"],n*tech["rows"].Count()+Scalar.Integer(tech["index"][id]))==1;
            }
            static bool Exists(JToken token)=>token!=null && token.Type!=JTokenType.Null;
            byte[] Pack(params JToken[] arrays)
            {
                using var bytes=new MemoryStream();
                using var writer=new BinaryWriter(bytes);
                foreach(var token in arrays.Where(Exists))
                {
                    if(token is JArray a) foreach(var x in a) writer.Write(Scalar.Real(x));
                    else foreach(var x in world.Column(token)) writer.Write(Convert.ToDouble(x));
                }
                return bytes.ToArray();
            }
            JObject CountPacket(JObject pin,JObject scratch)
            {
                var policy=new JArray(); var nations=state["nations"];
                var laws="LAND_REFORM EDUCATION BUREAUCRACY CHURCH_AND_STATE PRESS FRANCHISE ECONOMIC_SYSTEM".Split(' ');
                for(int n=0;n<N;n++)
                {
                    foreach(var key in laws) policy.Add(LawAt(n,key));
                    double police=At(nations["policing"],n),home=At(nations["internalSecurity"],n);
                    double ps=Math.Max(1,At(state["security"]?["police"]?["size"],n));
                    double hs=Math.Max(1,At(state["security"]?["home_affairs"]?["size"],n));
                    double health=At(nations["healthSystem"],n),size=At(state["health"]?["size"],n);
                    int fr=LawAt(n,"FRANCHISE");
                    var confidence=fr==0?0:(1-Get("confidence",n,1))*Math.Max(0,(fr==1?.8:1)-Get("reliefNow",n));
                    foreach(double x in new[]{Get("cabinet",n),At(state["schools"]?["level"],n),At(state["schools"]?["size"],n),
                        At(state["health"]?["food"],n),confidence,police==1?.05*ps:0,police==3?.1*ps:0,
                        home==1?.05*hs:0,home==1?-.25:home==2?.25:0,health==1?2:health==2?6:-1,
                        (health==1||health==2)&&size>0?.1*Math.Max(1,Math.Min(5,size)):0}) policy.Add(x);
                    foreach(string id in new[]{"S-PT12","S-PT5","S-ED4","S-PT10"}) policy.Add(Knows(n,id)?1:0);
                }
                var jobs=new JArray();
                foreach(var prof in data["professions"]["rows"])
                {
                    string id=Scalar.Text(prof["id"]),type=Scalar.Text(c["V3TYPE"][id])??"";
                    jobs.Add(new JArray(id,type,Scalar.Text(c["V3STRATA"][type])??"lower",Scalar.OptionalReal(c["V3_FARM"][id])??0));
                }
                var fix=p["fix"] as JObject;
                var h=state["households"];
                JToken[] optional={h["wl"],state["health"]?["solAdd"],h["fE"],p["rad"],p["loy"],
                    fix?["sol"],fix?["lit"],fix?["city"],fix?["clout"],scratch?["localSupport"]};
                return new JObject {["week"]=week,["professions"]=jobs,["mods"]=p["orgMods"],["boosts"]=p["orgMult"] as JArray??new JArray(),
                    ["optional"]=new JArray(optional.Select(Exists)),
                    ["data"]=Pack(new JToken[]{policy,owner,pin["heads"],pin["lit"],pin["city"]}.Concat(optional).ToArray())};
            }
            static BinaryReader ReadPacket(JObject result)=>new BinaryReader(new MemoryStream((byte[])result["data"]));
            static double[] ReadValues(BinaryReader reader,int count)
            {
                var a=new double[count];for(int i=0;i<count;i++)a[i]=reader.ReadDouble();return a;
            }
            public void Count(JArray reasons,JObject scratch)
            {
                var pin=(JObject)scratch?["politicsPin"]??Inputs();
                if(scratch!=null)
                {
                    p["leanNow"]=0;
                    if(Scalar.Integer(p["started"])==0)
                    {
                        pin["lit"].Values<double>().ToArray().CopyTo(world.Column(p["lit0"]),0);
                        pin["city"].Values<double>().ToArray().CopyTo(world.Column(p["city0"]),0);
                        Draw(reasons,pin,true);p["started"]=1;
                    }
                    var tiers=new byte[N];
                    for(int n=0;n<N;n++) Taxes(n,out tiers[n]);
                    p["taxPressure"]=world.AddColumn(tiers);
                }
                int size=N*8,local=S*P*8;
                var kernel=new Ledger.Simulation.Clout();
                using var reader=ReadPacket(kernel.Count(CountPacket(pin,scratch),NativeData.Tables(data)));
                ReadValues(reader,size*P).CopyTo(world.Column(p["lean"]),0);
                var support=ReadValues(reader,local);
                ReadValues(reader,size).CopyTo(world.Column(p["supporters"]),0);
                if(scratch==null){p["memberShares"]=world.AddColumn(support);return;}
                scratch["localSupport"]=new JArray(support);
                var ballots=ReadValues(reader,size);
                JObject Entries()
                {
                    var obj=new JObject();int length=reader.ReadByte();
                    for(int i=0;i<length;i++)obj[System.Text.Encoding.UTF8.GetString(reader.ReadBytes(reader.ReadByte()))]=reader.ReadDouble();
                    return obj;
                }
                var detail=new JArray();
                for(int k=0;k<size;k++)detail.Add(new JObject{["professions"]=Entries(),["effects"]=Entries(),["wealth"]=reader.ReadDouble(),
                    ["election"]=0,["modifier"]=reader.ReadDouble(),["bonuses"]=Entries()});
                p["cloutDetail"]=detail;
                var elected=new bool[N];
                for(int n=0;n<N;n++)elected[n]=ElectionStep(world,reasons,scratch,n,ballots);
                using var shares=ReadPacket(kernel.Shares(new JObject{["data"]=Pack(p["elected"])}));
                ReadValues(shares,size).CopyTo(world.Column(p["clout"]),0);
                ReadValues(shares,S*8).CopyTo(world.Column(p["weightS"]),0);
                scratch["politicsWPG"]=new JArray(ReadValues(shares,size*P));
                scratch["politicsWSPG"]=new JArray(ReadValues(shares,local));
                for(int k=0;k<size;k++)detail[k]["election"]=Get("elected",k);
                for(int n=0;n<N;n++)UpdateGovernment(world,reasons,scratch,n,elected[n]);
                p["memberShares"]=world.AddColumn(support);
            }
        }
    }
}
