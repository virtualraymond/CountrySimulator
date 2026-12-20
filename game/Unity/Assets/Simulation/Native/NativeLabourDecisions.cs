using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeLabour
    {
        public static double LawWageFloor(NativeWorld w,int s,int p)
        {
            int n=Nation(w,s);
            if(n<0 || !(w.State["politics"] is JObject politics)) return 0;
            string id=(string)w.State["labour"]["profIds"]?[p];
            if(id=="servants" || id=="cottagers") return 0;
            var c=w.Data["politicsConstants"];
            int offset=n*(int)c["NLG"];
            double rights=At(w,politics["law"],offset+(int)c["L"]["WORKING_HOURS"]);
            int step=(int)At(w,politics["law"],offset+(int)c["L"]["POOR_RELIEF"]);
            double size=At(w,(w.State["workplace"] as JObject)?["size"],n);
            double soc=At(w,(w.State["socsec"] as JObject)?["size"],n,2);
            double extra=rights>=2 ? .1*Math.Max(1,Math.Min(5,size)) : 0;
            if(soc>0) extra+=Math.Max(1,Math.Min(5,soc))*At(w,c["WAGE_TARGET"]["RELIEF"],step);
            return extra>0?(1+extra)*At(w,w.State["households"]["basicCost"],s):0;
        }

        static void Signals(NativeWorld w,JArray rows)
        {
            var lp=Parameters(w);int np=(int)lp["nP"];
            var h=w.State["households"];bool packages=h["payPackages"] is JObject;
            using var buffer=new MemoryStream();
            using var writer=new BinaryWriter(buffer);
            if(!packages)
            {
                foreach(var x in lp["V3_PKG"]) writer.Write((double)x);
                foreach(var x in lp["BASKET_WL"]) writer.Write((byte)x);
            }
            var groups=new List<int>();
            var lookup=new Dictionary<int,int>();
            int count=0;
            foreach(JObject row in rows)
            {
                if(row["ladder"]!=null) continue;
                int index=(int)row["b"];var b=(JObject)w.State["buildings"][index];
                int s=(int)b["state"];var pin=Pin(w,b);var lines=Lines(w,b);
                writer.Write(count++);
                foreach(string key in new[]{"revE","costE","cash","wage"}) writer.Write((double?)b[key]??0);
                writer.Write(At(w,w.State["labour"]["w0Fa"],s));
                string[] keys={"margin","reserve","rho"};int mask=0;
                for(int j=0;j<3;j++) if(pin?[keys[j]]?.Type==JTokenType.Integer || pin?[keys[j]]?.Type==JTokenType.Float) mask|=1<<j;
                writer.Write((byte)mask);
                for(int j=0;j<3;j++) if((mask&(1<<j))!=0)writer.Write((double)pin[keys[j]]);
                writer.Write(lines.Count);
                for(int j=0;j<lines.Count;j++)
                {
                    var x=lines[j];int g=s*np+(int)x["p"];
                    if(!lookup.ContainsKey(g)) {lookup[g]=groups.Count;groups.Add(g);}
                    writer.Write((double)x["lad"]);writer.Write((double)x["perCap"]);writer.Write((double)b["emp"][j]);writer.Write(lookup[g]);
                }
            }
            long offset=buffer.Position;
            foreach(int g in groups)
            {
                writer.Write(LawWageFloor(w,g/np,g%np));
                writer.Write(At(w,h["rho"],g,1));double expected=At(w,h["wlE"],g);writer.Write(expected);
                if(!(At(w,h["payC"],4*g)>0 && expected>0)) {writer.Write((byte)0);continue;}
                int length=packages?99:4;writer.Write((byte)(length+1));
                writer.Write(At(w,h["payS"],g));writer.Write(At(w,h["payB"],g));
                for(int i=0;i<length;i++) writer.Write(packages ? At(w,h["payPackages"],g*100+1+i) : At(w,h["payC"],g*4+i));
            }
            var packet=new JObject {["count"]=count,["packages"]=packages,["offset"]=offset,["data"]=Convert.ToBase64String(buffer.ToArray())};
            using var input=new BinaryReader(new MemoryStream(Convert.FromBase64String((string)LabourSignals.Compute(packet)["data"])));
            foreach(JObject row in rows)
            {
                if(row["ladder"]!=null)continue;
                input.ReadInt32();
                row["m"]=input.ReadDouble();row["res"]=input.ReadDouble();row["rho"]=input.ReadDouble();
                input.ReadDouble();row["floor"]=input.ReadDouble();row["pm"]=input.ReadBoolean();
                var b=(JObject)w.State["buildings"][(int)row["b"]];
                var lines=Lines(w,b);
                double wage=(double)b["wage"];
                if(wage<(double)row["floor"]-1e-12)wage=(double)row["floor"];
                bool under=row["need"].Values<double>().Sum()>0 && row["emp"].Values<double>().Sum()<=1e-12 && !(bool)row["pm"];
                var x=Price(w,b,lines,wage,false,!under && !(bool)row["pm"],out double sold);
                row["rev"]=x["rev"];row["cost"]=x["cost"];row["sold"]=sold;
                double payroll=0;
                for(int i=0;i<lines.Count;i++) payroll+=(under?(double)lines[i]["perCap"]:(double)b["emp"][i])*wage*(double)lines[i]["lad"];
                double basis=(double?)b["revE"]??0;
                var dm=new JObject {["under"]=under,["m"]=row["m"]};
                if(under)
                {
                    var shortage=Price(w,b,lines,wage,true,false,out _);
                    basis=(double)shortage["rev"];payroll*=(double)b["capacity"];
                    dm["m"]=basis>0?(basis-(double)shortage["cost"])/basis:-1;
                    dm["rev"]=basis;dm["cost"]=shortage["cost"];
                }
                dm["wageShare"]=basis>0?payroll/basis:1;row["dm"]=dm;
            }
        }

        static double[] NationMean(NativeWorld w,JArray rows,JArray patches)
        {
            var lp=Parameters(w);int np=(int)lp["nP"];
            var num=new double[(int)w.State["dims"]["nNations"]*np];var den=new double[num.Length];
            var prior=patches.ToDictionary(x=>(int)x["b"],x=>(double?)x["fields"]["wage"]);
            foreach(var row in rows)
            {
                if(row["ladder"]!=null) continue;
                int i=(int)row["b"];var b=(JObject)w.State["buildings"][i];
                var lines=Lines(w,b);int start=Nation(w,(int)b["state"])*np;
                prior.TryGetValue(i,out double? changed);double wage=changed??(double)b["wage"];
                for(int j=0;j<lines.Count;j++)
                {
                    int p=(int)lines[j]["p"];double employed=(double)b["emp"][j];
                    if(employed<=0 || !Flag(lp["WP"][p]) || p==(int)lp["sv"])continue;
                    num[start+p]+=employed*wage*(double)lines[j]["lad"];den[start+p]+=employed;
                }
            }
            for(int j=0;j<num.Length;j++)if(den[j]>0)num[j]/=den[j];
            return num;
        }

        public static void Decide(NativeWorld w,JArray reasons,JObject scratch)
        {
            var rows=new JArray();var e=scratch["emp"];var lp=Parameters(w);int np=(int)lp["nP"];
            var buildings=(JArray)w.State["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];if(!IsActive(b))continue;
                var row=new JObject {["b"]=i,["full"]=e["full"][i],["need"]=e["need"][i]};
                foreach(string k in new[]{"wage","cool","hireWait","emp","id","capacity","opened","grewWeek","grewLv","coverShortWk","wageWk","vacWk","hireFail"})
                    if(b[k]!=null) row[k]=b[k];
                if(Public(w,b))
                {
                    var line=Lines(w,b).First;int s=(int)b["state"];
                    int p=(int?)line?["p"]??(int)lp["generic"];if(p==(int)lp["co"])p=(int)lp["ha"];
                    row["ladder"]=(double?)line?["lad"]??1;row["stateWage"]=At(w,w.State["labour"]["wage"],s*np+p);
                    if((string)b["type"]=="construction")row["meanIndex"]=Nation(w,s)*np+p;
                }
                else {row["subsidised"]=Flag(b["subsidised"]);row["tau"]=Pin(w,b)?["tau"];}
                rows.Add(row);
            }
            Signals(w,rows);
            var result=LabourDecisions.Decide(new JObject {["week"]=w.State["week"],["test"]=lp["test"],["native"]=true,["rows"]=rows},
                prior=>NationMean(w,rows,prior));
            foreach(var patch in result["rows"])
            {
                int i=(int)patch["b"];
                foreach(var f in ((JObject)patch["fields"]).Properties())
                {
                    // JObject skips assignments it considers approximately equal. A single
                    // bit of pay can change the following settlement and all later saves.
                    if(buildings[i][f.Name] is JValue old && f.Value is JValue next)
                        old.Value=next.Value;
                    else buildings[i][f.Name]=f.Value;
                }
                e["req"][i]=patch["req"];e["cut"][i]=patch["cut"];
            }
            w.State["labour"]["wk"]=result["wk"];
            foreach(var r in result["reasons"]) {r["week"]=w.State["week"];reasons.Add(r);}
        }

        public static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            Openings(w,reasons,scratch);
            NativeAllocation.Separate(w,reasons,scratch);
            NativeAllocation.Match(w,reasons,scratch);
            NativeAllocation.Plots(w,reasons,scratch);
            NativeAllocation.Groups(w,reasons,scratch);
            NativeWages.Pay(w,reasons,scratch);
            NativeWages.Update(w,reasons,scratch);
        }

        public static void Openings(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(new GameDate((int)w.State["week"]).WeekOfMonth==0)
            {
                var l=w.State["labour"];
                w.Column(l["wage"]).CopyTo(w.Column(l["wageMonth"]),0);
            }
            Needs(w,scratch);Decide(w,reasons,scratch);
        }
    }
}
