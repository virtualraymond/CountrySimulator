using System;
using Input=Ledger.Simulation.LabourDecisions.Input;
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

        // Staff and explanation panels request a projected copy for one employer.
        static void Signals(NativeWorld w,JArray preview)
        {
            var inputs=new List<Input>(preview.Count);
            foreach (JObject row in preview)
            {
                int i=(int)row["b"];
                inputs.Add(new Input { Index=i, Building=(JObject)w.State["buildings"][i],
                    Need=(JArray)row["need"], PreviewEmployment=(JArray)row["emp"] });
            }
            Signals(w,inputs);
            for (int i=0;i<inputs.Count;i++)
            {
                var x=inputs[i];
                var row=preview[i];
                row["m"]=x.Margin; row["res"]=x.Reserve; row["rho"]=x.Rho; row["floor"]=x.Floor;
                row["pm"]=x.Pinned; row["rev"]=x.Revenue; row["cost"]=x.Cost; row["sold"]=x.Sold;
                var dm=new JObject { ["under"]=x.Under, ["m"]=x.DecisionMargin };
                if (x.Under) { dm["rev"]=x.DecisionRevenue; dm["cost"]=x.DecisionCost; }
                dm["wageShare"]=x.WageShare;
                row["dm"]=dm;
            }
        }

        static void Signals(NativeWorld w,List<Input> rows)
        {
            var lp=Parameters(w);int np=(int)lp["nP"];
            var h=w.State["households"];bool packages=h["payPackages"] is JObject;
            using var buffer=new MemoryStream();
            using var writer=new BinaryWriter(buffer);
            var pay=packages?w.Column<double>(h["payPackages"]):null;
            if(!packages)
            {
                foreach(var x in lp["V3_PKG"]) writer.Write((double)x);
                foreach(var x in lp["BASKET_WL"]) writer.Write((byte)x);
            }
            var groups=new List<int>();
            var lookup=new Dictionary<int,int>();
            int count=0;
            foreach(var row in rows)
            {
                if(row.Ladder!=null) continue;
                var b=row.Building;
                int s=(int)b["state"];var pin=Pin(w,b);var lines=Staff(w,b);
                writer.Write(count++);
                foreach(string key in new[]{"revE","costE","cash","wage"}) writer.Write((double?)b[key]??0);
                writer.Write(At(w,w.State["labour"]["w0Fa"],s));
                string[] keys={"margin","reserve","rho"};int mask=0;
                for(int j=0;j<3;j++) if(pin?[keys[j]]?.Type==JTokenType.Integer || pin?[keys[j]]?.Type==JTokenType.Float) mask|=1<<j;
                writer.Write((byte)mask);
                for(int j=0;j<3;j++) if((mask&(1<<j))!=0)writer.Write((double)pin[keys[j]]);
                writer.Write(lines.Length);
                for(int j=0;j<lines.Length;j++)
                {
                    var x=lines[j];int g=s*np+x.Profession;
                    if(!lookup.ContainsKey(g)) {lookup[g]=groups.Count;groups.Add(g);}
                    writer.Write(x.Ladder);writer.Write(x.PerCap);writer.Write(At(w,b["emp"],j));writer.Write(lookup[g]);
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
                for(int i=0;i<length;i++) writer.Write(packages ? pay[g*100+1+i] : At(w,h["payC"],g*4+i));
            }
            writer.Flush();
            buffer.Position=0;
            using var result=new MemoryStream(count*45);
            LabourSignals.Compute(count,packages,offset,buffer,result);
            result.Position=0;
            using var input=new BinaryReader(result);
            foreach(var row in rows)
            {
                if(row.Ladder!=null)continue;
                input.ReadInt32();
                row.Margin=input.ReadDouble();row.Reserve=input.ReadDouble();row.Rho=input.ReadDouble();
                input.ReadDouble();row.Floor=input.ReadDouble();row.Pinned=input.ReadBoolean();
                var b=row.Building;
                var lines=Staff(w,b);
                double wage=(double)b["wage"];
                if(wage<(double)row.Floor-1e-12)wage=(double)row.Floor;
                bool under=row.Need.Values<double>().Sum()>0 && (row.PreviewEmployment??row.Building["emp"]).Values<double>().Sum()<=1e-12 && !(bool)row.Pinned;
                var x=Price(w,b,lines,wage,false,!under && !(bool)row.Pinned,out double sold);
                row.Revenue=x.Revenue;row.Cost=x.Cost;row.Sold=sold;
                double payroll=0;
                for(int i=0;i<lines.Length;i++) payroll+=(under?lines[i].PerCap:At(w,b["emp"],i))*wage*lines[i].Ladder;
                double basis=(double?)b["revE"]??0;
                row.Under=under; row.DecisionMargin=row.Margin;
                if(under)
                {
                    var shortage=Price(w,b,lines,wage,true,false,out _);
                    basis=shortage.Revenue;payroll*=(double)b["capacity"];
                    row.DecisionMargin=basis>0?(basis-(double)shortage.Cost)/basis:-1;
                    row.DecisionRevenue=basis;row.DecisionCost=shortage.Cost;
                }
                row.WageShare=basis>0?payroll/basis:1;
            }
        }

        static double[] NationMean(NativeWorld w,List<Input> rows,JArray patches)
        {
            var lp=Parameters(w);int np=(int)lp["nP"];
            var num=new double[(int)w.State["dims"]["nNations"]*np];var den=new double[num.Length];
            var prior=patches.ToDictionary(x=>(int)x["b"],x=>(double?)x["fields"]["wage"]);
            foreach(var row in rows)
            {
                if(row.Ladder!=null) continue;
                int i=row.Index;var b=row.Building;
                var lines=Staff(w,b);int start=Nation(w,(int)b["state"])*np;
                prior.TryGetValue(i,out double? changed);double wage=changed??(double)b["wage"];
                for(int j=0;j<lines.Length;j++)
                {
                    int p=lines[j].Profession;double employed=(double)b["emp"][j];
                    if(employed<=0 || !Flag(lp["WP"][p]) || p==(int)lp["sv"])continue;
                    num[start+p]+=employed*wage*lines[j].Ladder;den[start+p]+=employed;
                }
            }
            for(int j=0;j<num.Length;j++)if(den[j]>0)num[j]/=den[j];
            return num;
        }

        public static void Decide(NativeWorld w,JArray reasons,JObject scratch)
        {
            var rows=new List<Input>(w.State["buildings"].Count());var e=scratch["emp"];var lp=Parameters(w);int np=(int)lp["nP"];
            var buildings=(JArray)w.State["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];if(!IsActive(b))continue;
                var row=new Input { Index=i, Building=b, Full=(JArray)e["full"][i], Need=(JArray)e["need"][i] };
                if(Public(w,b))
                {
                    var staff=Staff(w,b); int s=(int)b["state"];
                    int p=staff.Length==0?(int)lp["generic"]:staff[0].Profession;
                    if(p==(int)lp["co"])p=(int)lp["ha"];
                    row.Ladder=staff.Length==0?1:staff[0].Ladder;
                    row.StateWage=At(w,w.State["labour"]["wage"],s*np+p);
                    if((string)b["type"]=="construction")row.MeanIndex=Nation(w,s)*np+p;
                }
                else {row.Subsidised=Flag(b["subsidised"]);row.Tau=Pin(w,b)?["tau"];}
                rows.Add(row);
            }
            Signals(w,rows);
            var result=LabourDecisions.Decide((int)w.State["week"],(bool)lp["test"],true,rows,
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
