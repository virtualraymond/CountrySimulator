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
                    else if(world.Column(token) is double[] values)
                    {
                        int length=checked(values.Length*8);
                        int offset=checked((int)bytes.Position);
                        bytes.SetLength(offset+length);
                        Buffer.BlockCopy(values,0,bytes.GetBuffer(),offset,length);
                        bytes.Position=offset+length;
                    }
                    else foreach(double number in NativeWorld.Numbers(world.Column(token))) writer.Write(number);
                }
                return bytes.ToArray();
            }
            JObject CountPacket(JObject pin,JObject scratch,Ledger.Simulation.Clout.Pass pass)
            {
                var policy=new System.Collections.Generic.List<double>(N*22); var nations=state["nations"];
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
                double[] ReadColumn(JToken token)=>Exists(token)?NativeMovements.Numbers(world,token):null;
                pass.Policy=policy.ToArray();
                pass.Owners=ReadColumn(owner);
                pass.Heads=ReadColumn(pin["heads"]);
                pass.Literacy=ReadColumn(pin["lit"]);
                pass.City=ReadColumn(pin["city"]);
                pass.Optional=optional.Select(ReadColumn).ToArray();
                if(pass.Optional[9]!=null)pass.Optional[9]=(double[])pass.Optional[9].Clone();
                return new JObject { ["week"]=week,["professions"]=jobs,["mods"]=p["orgMods"],
                    ["boosts"]=p["orgMult"] as JArray??new JArray() };
            }
            public void Count(JArray reasons,JObject scratch)
            {
                var pin=(JObject)scratch?["politicsPin"]??Inputs();
                if(scratch!=null)
                {
                    p["leanNow"]=0;
                    if(Scalar.Integer(p["started"])==0)
                    {
                        NativeMovements.Numbers(world,pin["lit"]).CopyTo(world.Column(p["lit0"]),0);
                        pin["city"].Values<double>().ToArray().CopyTo(world.Column(p["city0"]),0);
                        Draw(reasons,pin,true);p["started"]=1;
                    }
                    var tiers=new byte[N];
                    for(int n=0;n<N;n++) Taxes(n,out tiers[n]);
                    p["taxPressure"]=world.AddColumn(tiers);
                }
                int size=N*8;
                var kernel=new Ledger.Simulation.Clout();
                var pass=new Ledger.Simulation.Clout.Pass();
                kernel.Count(CountPacket(pin,scratch,pass),NativeData.Tables(data),pass);
                pass.Lean.CopyTo(world.Column(p["lean"]),0);
                var support=pass.Support;
                pass.Supporters.CopyTo(world.Column(p["supporters"]),0);
                if(scratch==null){p["memberShares"]=world.AddColumn(support);return;}
                scratch["localSupport"]=world.LiveAccounts?world.AddColumn(support):new JArray(support);
                var ballots=pass.Ballots;
                var detail=pass.Details;
                var elected=new bool[N];
                for(int n=0;n<N;n++)elected[n]=ElectionStep(world,reasons,scratch,n,ballots);
                var shares=kernel.Shares(NativeMovements.Numbers(world,p["elected"]));
                shares.Shares.CopyTo(world.Column(p["clout"]),0);
                shares.State.CopyTo(world.Column(p["weightS"]),0);
                scratch["politicsWPG"]=world.LiveAccounts?world.AddColumn(shares.Profession):new JArray(shares.Profession);
                scratch["politicsWSPG"]=world.LiveAccounts?world.AddColumn(shares.Local):new JArray(shares.Local);
                for(int k=0;k<size;k++)detail.Rows[k].Election=Get("elected",k);
                if(world.LiveAccounts)
                {
                    var marker=new JArray();
                    marker.AddAnnotation(detail);
                    p["cloutDetail"]=marker;
                }
                else p["cloutDetail"]=detail.Export();
                for(int n=0;n<N;n++)UpdateGovernment(world,reasons,scratch,n,elected[n]);
                p["memberShares"]=world.AddColumn(support);
            }
        }
    }
}
