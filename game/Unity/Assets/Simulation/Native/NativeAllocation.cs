using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Stage 2d-f. The existing kernels consume rows in stable building, state and
    // profession order. Family transfers must run before the next kernel reads stock.
    public sealed class NativeAllocation
    {
        readonly NativeWorld w;
        readonly NativeLabour.Staffing plan;
        readonly JObject h,l,lp,emp,scratch;
        readonly JArray reasons,buildings;
        readonly int S,P,co,ha;
        readonly double[] heads,plots,ages,adults;
        readonly bool test;
        readonly byte[] wp;
        readonly bool population;

        static double D(JToken x,double fallback=0) => (double?)x ?? fallback;
        static bool Flag(JToken x) => (bool?)x ?? false;
        static bool Active(JToken b) => !Flag(b["plot"]) && !Flag(b["closed"]) && !Flag(b["mothballed"]) && D(b["capacity"])>0;
        static void Plus(JToken o,string name,double x) => NativeWorld.Put(o,name,D(o[name])+x);
        double[] Stock(JToken x) => x==null || x.Type==JTokenType.Null ? null : w.Column<double>(x);
        double[] Ensure(string key,int size)
        {
            if(Stock(l[key])?.Length!=size) l[key]=w.AddColumn(new double[size]);
            return Stock(l[key]);
        }
        NativeAllocation(NativeWorld world,JArray log,JObject work)
        {
            w=world; reasons=log; scratch=work; emp=(JObject)work["emp"];
            plan=emp?.Annotation<NativeLabour.Staffing>();
            lp=NativeLabour.Parameters(w); h=(JObject)w.State["households"]; l=(JObject)w.State["labour"];
            buildings=(JArray)w.State["buildings"];
            S=(int)w.State["dims"]["nStates"]; P=(int)lp["nP"]; co=(int)lp["co"]; ha=(int)lp["ha"];
            test=Flag(lp["test"]); wp=lp["WP"].Select(x=>(byte)(Flag(x)?1:0)).ToArray();
            heads=Stock(h["heads"]); plots=Stock(h["onPlot"]);
            population=Flag(w.State["pop"]?["on"]);
            var n=population?Stock(w.State["pop"]["n"]):null;
            if(n?.Length==heads.Length*3) adults=n;
            else ages=Stock(h["startAges"]);
        }
        JObject Packet() => new JObject { ["nS"]=S,["nP"]=P,["co"]=co,["ha"]=ha,["sv"]=lp["sv"],["test"]=test,
            ["population"]=adults!=null?1:ages!=null?2:0 };
        static BinaryReader Invoke(BinaryWriter writer,JObject packet,Action<JObject,MemoryStream,MemoryStream> kernel)
        {
            writer.Flush();
            var source=(MemoryStream)writer.BaseStream;
            source.Position=0;
            var result=new MemoryStream();
            kernel(packet,source,result);
            result.Position=0;
            return new BinaryReader(result);
        }
        static bool More(BinaryReader r) => r.BaseStream.Position<r.BaseStream.Length;
        void Reason(JToken b,string kind,string act,double amount,int? target,params (string name,double value)[] factors)
        {
            var reason=new JObject { ["week"]=w.State["week"],["kind"]=kind,["actor"]=new JObject {["type"]="building",["id"]=b["id"]},["act"]=act };
            if(target.HasValue) reason["target"]=new JObject {["type"]="profession",["id"]=lp["ids"][target.Value]};
            reason["amount"]=amount;
            reason["because"]=new JArray(factors.Select(f=>new JObject {["factor"]=f.name,["value"]=f.value}));
            reasons.Add(reason);
        }
        public static double MoveFamilies(NativeWorld w,int s,int from,int to,double wk)
        {
            if(!(wk>0)||from==to)return 0;
            var lp=NativeLabour.Parameters(w); int p=(int)lp["nP"], f=s*p+from,t=s*p+to;
            var h=w.State["households"]; var heads=w.Column<double>(h["heads"]);
            var pop=w.State["pop"];
            if(Flag(pop?["on"]) && w.Column(pop["n"]).Length==heads.Length*3)
            {
                var take=NativeMigration.FamilyTake(w,f,wk/D(lp["PW"][from]));
                return NativeMigration.MoveGroup(w,f,t,take)>0?wk:0;
            }
            double available=NativeLabour.Workers(w,s,from);
            if(!(available>0))return 0;
            var cash=w.Column<double>(h["cash"]);
            double share=Math.Min(1,wk/available), count=heads[f]*share, money=Math.Max(0,cash[f])*share;
            if(money>0){cash[f]-=money;cash[t]+=money;}
            NativeMigration.MoveLivingConditions(w,f,t,count,heads[f],heads[t]);
            heads[f]-=count; heads[t]+=count;
            return available*share;
        }
        double ToPlot(int s,int p,double amount)
        {
            if(!(amount>0))return 0;
            if(co<0||test||p==co){plots[s*P+p]+=amount;return amount;}
            return MoveFamilies(w,s,p,co,Math.Min(amount,NativeLabour.Workers(w,s,p)));
        }
        public static double Settle(NativeWorld w,JArray reasons,JObject scratch)
        {
            var lp=NativeLabour.Parameters(w);
            int co=(int)lp["co"], count=(int)lp["nP"];
            var marker=w.State["households"]["onPlot"];
            if(co<0||Flag(lp["test"])||marker==null)return 0;
            var plots=w.Column<double>(marker);
            double total=0;
            for(int i=0;i<plots.Length;i++)
            {
                int s=i/count,p=i%count;
                if(p==co||!(plots[i]>1e-9))continue;
                double moved=MoveFamilies(w,s,p,co,Math.Min(plots[i],NativeLabour.Workers(w,s,p)));
                if(moved>0){plots[i]=Math.Max(0,plots[i]-moved);total+=moved;}
            }
            return total;
        }
        public static void Separate(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Separate();
        public static void Match(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Match();
        public static void Plots(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Plots();
        public static void Groups(NativeWorld w,JArray reasons,JObject scratch) => new NativeAllocation(w,reasons,scratch).Groups();
        void Separate()
        {
            using var o=new BinaryWriter(new MemoryStream());
            o.Write(S);o.Write(P);o.Write(wp);
            long start=o.BaseStream.Position;
            o.BaseStream.Position+=S*(24+16*P);
            var owned=new double[S];var wages=Stock(l["plotWage"]);var rural=w.Column<byte>(h["rural"]);
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                if(Flag(b["plot"])||!(b["emp"] is JArray staff)||!staff.Any(x=>D(x)>0))continue;
                int s=(int)b["state"];
                if(!Active(b))
                {
                    o.Write(i);o.Write((byte)0);o.Write((ushort)staff.Count);
                    foreach(var x in staff)o.Write(D(x));
                    continue;
                }
                var lines=NativeLabour.Staff(w,b);var cut=plan==null ? (emp["cut"][i] as JArray)?.ToObject<double[]>() : plan.Cut[i];
                bool farm=rural[s]!=0, owner=NativeLabour.IsCoOwned(w,b), reserve=false;
                long header=o.BaseStream.Position;o.BaseStream.Position+=19;
                ushort count=0;
                for(int j=0;j<staff.Count;j++)
                {
                    int p=lines[j].Profession;
                    double x=D(staff[j]),pay=D(b["wage"])*lines[j].Ladder,full=(plan?.Full[i][j] ?? D(emp["full"][i][j])),need=(plan?.Need[i][j] ?? D(emp["need"][i][j]));
                    if(owner&&p==co)owned[s]+=x;
                    if(!(x>0)||(x<=full&&x<=need&&!((cut?[j]??0)>0)&&!(farm&&wp[p]!=0&&pay<=wages[s])))continue;
                    count++;reserve|=x>need;
                    o.Write((ushort)j);o.Write((ushort)p);o.Write(x);o.Write(full);o.Write(need);
                    if(cut!=null)o.Write(cut[j]);
                    if(farm)o.Write(pay);
                }
                long end=o.BaseStream.Position;o.BaseStream.Position=header;
                if(count==0)continue;
                o.Write(i);o.Write((byte)(1|(cut!=null?2:0)|(farm?4:0)));o.Write(count);o.Write(s);
                o.Write(reserve?NativeLabour.Reserve(w,i):0);o.BaseStream.Position=end;
            }
            o.BaseStream.Position=start;
            for(int s=0;s<S;s++)
            {
                double peasants=co<0?0:NativeLabour.Workers(w,s,co), land=Stock(l["plotP0"])?[s]??0;
                o.Write(rural[s]==0?0:test&&co>=0?Math.Max(land,peasants):land);
                o.Write(co<0?0:Math.Max(0,peasants-owned[s]-(Stock(l["crewPeas"])?[s]??0)));o.Write(wages[s]);
                for(int p=0;p<P;p++){o.Write(wp[p]!=0?NativeLabour.Workers(w,s,p):0);o.Write(plots[s*P+p]);}
            }
            using var r=Invoke(o,Packet(),LabourSeparation.Separate);
            var fired=Stock(w.State["politics"]?["fired"]);
            while(More(r))
            {
                int code=r.ReadByte(),i=r.ReadInt32(); double x=r.ReadDouble();
                if(code==0){plots[i]=x;continue;}
                var b=(JObject)buildings[i];int s=(int)b["state"];
                void Note(int p,double a){if(fired!=null&&a>0)fired[s*P+p]+=a;}
                if(code==1)
                {
                    Reason(b,"fire","mothball",x,null,("need",0),("employed",x));Plus(b,"firedMonth",x);
                    var lines=NativeLabour.Staff(w,b);
                    for(int k=0;k<((JArray)b["emp"]).Count;k++){Note(lines[k].Profession,D(b["emp"][k]));b["emp"][k]=0;}
                    continue;
                }
                int j=r.ReadUInt16(),profession=r.ReadUInt16();NativeWorld.Put(b["emp"],j,r.ReadDouble());
                switch(code)
                {
                    case 2: case 3: Plus(b,"excessMonth",x);if(code==3)Note(profession,x);break;
                    case 4: Plus(b,"firedMonth",x);Note(profession,x);break;
                    case 5: ToPlot(s,profession,x);Stock(l["plotIn"])[s]+=x;Stock(l["plotQuit"])[s]+=x;Plus(b,"quitMonth",x);break;
                    default: throw new InvalidDataException("Unknown separation effect");
                }
            }
        }
        void Match()
        {
            bool skilled=population&&!test;
            var pop=w.State["pop"];
            if(skilled&&pop["qualifications"]==null)
            {
                var prior=Stock(l["from"]);
                for(int s=0;s<S;s++)for(int p=0;p<P;p++)foreach(int q in lp["openingDonors"][p].Values<int>())
                {
                    double amount=prior[(s*P+p)*P+q];
                    if(amount>0&&wp[q]!=0)MoveFamilies(w,s,q,p,amount);
                }
                NativeProfessions.UpdateQualifications(w,0);
            }
            var crews=new double[S];
            if(test&&ha>=0&&w.State["sites"] is JArray sites)
                foreach(var site in sites)
                {
                    if(Flag(site["done"])||Flag(site["abandoned"]))continue;
                    double weeks=D(site["crewWeeks"]);
                    if(weeks>0)crews[(int)site["state"]]+=Math.Max(0,Math.Min(weeks/Math.Max(1,D(site["weeks"])),weeks-D(site["workDone"]))-D(site["cpLast"]))*D(lp["CREW"]);
                }
            var wages=new double[P]; var rates=new double[P];
            for(int p=0;p<P;p++) { wages[p]=D(lp["PW"][p]); rates[p]=D(lp["PART"][p])/D(lp["HPS"]); }
            int sv=(int)lp["sv"];
            var solver=new LabourMatching(S,P,co,ha,sv,skilled,adults!=null,test,wp,wages,rates,
                lp["donors"].ToObject<int[][]>(),lp[population?"donors":"openingDonors"].ToObject<int[][]>());
            var plotWage=Stock(l["plotWage"]); var coOwn=Stock(l["coOwnS"]); var svc=Stock(h["svcWant"]);
            var qualifications=skilled ? Stock(pop["qualifications"]) : null;
            for(int s=0;s<S;s++)
            {
                var region=solver.states[s]=new LabourMatching.Region {
                    PlotWage=plotWage[s],Owners=coOwn?[s]??0,Quota=NativeLabour.QuotaWeek(w,s),Crew=crews[s],
                    People=new double[P],Shares=new double[P],Plot=new double[P]
                };
                for(int p=0;p<P;p++)
                {
                    int g=s*P+p;
                    region.People[p]=adults?[3*g+1]??heads[g];
                    region.Shares[p]=ages!=null && ages[3*g]+ages[3*g+1]+ages[3*g+2]>0 ? ages[3*g+1] : -1;
                    region.Plot[p]=plots[g];
                    if (sv>=0) region.Servants+=svc[g];
                }
                if(skilled)
                {
                    region.Qualifications=new double[P*P];
                    Array.Copy(qualifications,s*P*P,region.Qualifications,0,P*P);
                }
            }
            var table=w.Data["buildings"];
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i]; if(!Active(b))continue;
                var lines=NativeLabour.Staff(w,b);
                int? row=(int?)table?["index"]?[(string)b["type"]];
                var plant=new LabourMatching.Building {
                    Id=i, State=(int)b["state"],
                    Public=(int?)b["ownerType"]==4 || row.HasValue && Flag(table["rows"][row.Value]["public"]),
                    Wage=D(b["wage"],double.NaN), Quit=D(b["quitMonth"],double.NaN),
                    Poached=D(b["poachedMonth"],double.NaN), From=D(b["poachFrom"],double.NaN),
                    Rate=D(b["hireRate"],double.NaN), Failed=(int?)b["hireFail"]??0, Vacancies=(int?)b["vacWk"]??-1
                };
                solver.buildings.Add(plant);
                for(int j=0;j<lines.Length;j++)
                {
                    var line=new LabourMatching.Line {
                        Plant=plant,Slot=j,P=lines[j].Profession,Ladder=lines[j].Ladder,Staff=D(b["emp"][j]),
                        Request=plan?.Request[i][j] ?? D(emp["req"][i][j]),
                        Need=plan?.Need[i][j] ?? D(emp["need"][i][j]), Full=plan?.Full[i][j] ?? D(emp["full"][i][j])
                    };
                    plant.Lines.Add(line);
                    solver.states[plant.State].Lines.Add(line);
                }
            }
            var peas=Ensure("crewPeas",S); var lab=Ensure("crewLab",S); var fill=Ensure("crewFill",S);
            if(l["quotaHit"]==null)l["quotaHit"]=w.AddColumn(new byte[S]);
            var quota=w.Column<byte>(l["quotaHit"]);
            var from=Stock(l["from"]); Array.Clear(from,0,from.Length);
            var plotOut=Stock(l["plotOut"]);
            foreach(var region in solver.states) solver.MatchState(region);
            foreach(var plant in solver.buildings) solver.Report(plant);
            for(int s=0;s<S;s++)
            {
                var region=solver.states[s];
                NativeWorld.Put(emp["crewNeed"],s,region.Crew);
                NativeWorld.Put(emp["crewGot"],s,lab[s]=region.CrewGot);
                peas[s]=region.CrewPeas; fill[s]=region.Crew>0 ? (lab[s]+peas[s])/region.Crew : 1;
                NativeWorld.Put(emp["svNeed"],s,region.Servants); NativeWorld.Put(emp["svGot"],s,region.ServiceGot);
                quota[s]=(byte)(region.Limited?1:0);
                for(int p=0;p<P;p++)
                {
                    int g=s*P+p;
                    plots[g]=region.Plot[p]; plotOut[s]+=region.PlotOut[p]; NativeWorld.Put(emp["J"],g,region.Jobs[p]);
                }
                Array.Copy(region.From,0,from,s*P*P,P*P);
                foreach(var move in region.Moves) MoveFamilies(w,s,move.from,move.to,move.amount);
            }
            foreach(var plant in solver.buildings)
            {
                int i=plant.Id;var b=buildings[i];
                NativeWorld.Put(b,"quitMonth",plant.Quit); NativeWorld.Put(b,"poachedMonth",plant.Poached);
                NativeWorld.Put(b,"poachFrom",plant.From);
                foreach(var x in plant.Lines)
                {
                    NativeWorld.Put(b["emp"],x.Slot,x.Staff);
                    if(plan!=null)plan.Got[i][x.Slot]=x.Got;else NativeWorld.Put(emp["got"][i],x.Slot,x.Got);
                }
                int flags=plant.Flags;
                if((flags&1)!=0)b["hiredWk"]=w.State["week"];
                if((flags&2)!=0)b["vacWk"]=plant.Vacancies;
                if((flags&4)!=0){NativeWorld.Put(b,"hireRate",plant.Rate);b["hireFail"]=plant.Failed;}
                if((flags&8)!=0)b["hireWait"]=4;
                if((flags&16)!=0)
                    Reason(b,"hire","fail",plant.Requested,null,("openings",plant.Requested),("jobseekers",plant.Hired),("hire_rate",D(b["hireRate"])));
            }
        }

        void Ages(BinaryWriter o,int g)
        {
            if(adults!=null)o.Write(adults[3*g+1]);
            else if(ages!=null)for(int a=0;a<3;a++)o.Write(ages[3*g+a]);
        }
        void Owners(BinaryReader r,bool publish)
        {
            if(!(scratch["lab"] is JObject))scratch["lab"]=new JObject {["svcPaid"]=new JArray(new double[S*P])};
            var owners=new double[S];
            for(int s=0;s<S;s++)owners[s]=r.ReadDouble();
            scratch["lab"]["coOwn"]=new JArray(owners);
            if(publish)owners.CopyTo(Ensure("coOwnS",S),0);
        }
        void Plots()
        {
            var rural=w.Column<byte>(h["rural"]);var full=w.Column<byte>(l["plotFull"]);var jobs=emp["J"];
            using var o=new BinaryWriter(new MemoryStream());
            o.Write(D(lp["HPS"]));o.Write(co<0?0d:D(lp["PW"][co]));o.Write(co<0?0d:D(lp["PART"][co]));o.Write(wp);
            for(int s=0;s<S;s++)
            {
                o.Write((byte)((rural[s]!=0?1:0)|(full[s]!=0?2:0)));
                o.Write(Stock(l["plotP0"])?[s]??0);o.Write(Stock(l["coOwnS"])?[s]??0);o.Write(Stock(l["crewPeas"])?[s]??0);
                if(co>=0){int g=s*P+co;if(adults==null)o.Write(heads[g]);Ages(o,g);}
                for(int i=s*P;i<(s+1)*P;i++)
                {
                    double job=D(jobs[i]);o.Write((byte)((plots[i]!=0?1:0)|(job>0?2:0)));
                    if(plots[i]!=0)o.Write(plots[i]);if(job>0)o.Write(job);
                }
            }
            foreach(JObject b in buildings)
            {
                if(!Active(b)||!NativeLabour.IsCoOwned(w,b)||!(b["emp"] is JArray staff))continue;
                var lines=NativeLabour.Staff(w,b);
                for(int j=0;j<lines.Length;j++)if(lines[j].Profession==co&&D(staff[j])!=0){o.Write((int)b["state"]);o.Write(D(staff[j]));}
            }
            using var r=Invoke(o,Packet(),LabourPlots.Settle);
            Owners(r,false);
            while(More(r))
            {
                int code=r.ReadByte(),i=r.ReadInt32();
                switch(code)
                {
                    case 0: plots[i]=r.ReadDouble();break;
                    case 1: MoveFamilies(w,i,co,ha,r.ReadDouble());break;
                    case 2:
                        double moved=ToPlot(i/P,i%P,r.ReadDouble());
                        NativeWorld.Put(jobs,i,D(jobs[i])-moved);Stock(l["plotIn"])[i/P]+=moved;break;
                    case 3:
                        full[i]=1;
                        ((JArray)w.State["alerts"]).Add(new JObject {["week"]=w.State["week"],["kind"]="plots-full",
                            ["state"]=w.Data["states"]["rows"][i]["id"],["amount"]=r.ReadDouble()});
                        break;
                    case 4: full[i]=0;break;
                    default:throw new InvalidDataException("Unknown plot effect");
                }
            }
        }
        void Groups()
        {
            using var o=new BinaryWriter(new MemoryStream());
            o.Write(D(lp["HPS"]));
            for(int p=0;p<P;p++){o.Write(wp[p]);o.Write(D(lp["PW"][p]));o.Write(D(lp["PART"][p]));}
            var from=Stock(l["from"]);
            for(int s=0;s<S;s++)
            {
                o.Write(D(emp["crewNeed"][s]));o.Write(D(emp["crewGot"][s]));o.Write(Stock(l["crewPeas"])?[s]??0);
                o.Write(D(emp["svNeed"][s]));o.Write(D(emp["svGot"][s]));
                for(int g=s*P;g<(s+1)*P;g++){o.Write(heads[g]);o.Write(plots[g]);Ages(o,g);}
                int count=0;
                for(int i=0;i<P*P;i++)if(from[s*P*P+i]!=0)count++;
                o.Write(count);
                for(int i=0;i<P*P;i++)
                {
                    double value=from[s*P*P+i];if(value==0)continue;
                    o.Write(i);o.Write(value);
                }
            }
            for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];bool plot=Flag(b["plot"]);
                if(!plot&&!Active(b))continue;
                o.Write((int)b["state"]);
                if(plot){o.Write((byte)1);o.Write(D(b["built"]));continue;}
                var lines=NativeLabour.Staff(w,b);double run=D(b["runPlan"],D(b["run"])),prev=D(b["staffFill"],1);
                o.Write((byte)((NativeLabour.IsCoOwned(w,b)?2:0)|(run!=1?4:0)|(prev!=1?8:0)));
                o.Write(D(b["capacity"]));if(run!=1)o.Write(run);if(prev!=1)o.Write(prev);
                o.Write((ushort)lines.Length);
                for(int j=0;j<lines.Length;j++)
                {
                    double req=(plan?.Request[i][j] ?? D((emp["req"][i] as JArray)?[j])),got=(plan?.Got[i][j] ?? D((emp["got"][i] as JArray)?[j]));
                    o.Write((ushort)lines[j].Profession);o.Write(lines[j].PerCap);o.Write((plan?.Need[i][j] ?? D(emp["need"][i][j])));o.Write(D(b["emp"][j]));
                    o.Write(req!=got);if(req!=got){o.Write(req);o.Write(got);}
                }
            }
            using var r=Invoke(o,Packet(),LabourGroups.Settle);
            Owners(r,true);Ensure("vacant",Stock(l["openProd"]).Length);
            void Read(double[] values){for(int i=0;i<values.Length;i++)values[i]=r.ReadDouble();}
            foreach(string key in new[]{"openProd","vacant","hired","supply","fillProd"})Read(Stock(l[key]));
            foreach(string key in new[]{"employed","pop","labour","jobless","onPlotS"})Read(Stock(h[key]));
            foreach(JObject b in buildings)
            {
                if(Flag(b["plot"])){NativeWorld.Put(b,"capacity",r.ReadDouble());NativeWorld.Put(b,"built",r.ReadDouble());b["run"]=r.ReadByte();b["staffFill"]=1;continue;}
                if(!Active(b))continue;
                int flags=r.ReadByte();
                NativeWorld.Put(b,"run",(flags&1)!=0?r.ReadDouble():1);
                double fill=(flags&2)!=0?r.ReadDouble():1;
                if((flags&4)!=0)
                {
                    int p=r.ReadUInt16();
                    Reason(b,"hire",(flags&8)!=0?"short":"staffed",fill,p,
                        ("openings",Stock(l["openProd"])[(int)b["state"]*P+p]),("jobseekers",r.ReadDouble()));
                }
                NativeWorld.Put(b,"staffFill",fill);
            }
            if(More(r))throw new InvalidDataException("Extra group settlement data");
        }

        public static void FitStaff(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!Flag(w.State["labour"]?["p10"])||w.State["households"]?["onPlot"]==null)return;
            // Population can run without a preceding labour phase. Construction
            // can also change the building axis between hiring and month end.
            int count=((JArray)w.State["buildings"]).Count, states=(int)w.State["dims"]["nStates"];
            int groups=w.Column(w.State["households"]["cash"]).Length;
            if(!(scratch["emp"] is JObject e)||(int?)e["nB"]!=count||(e["J"] as JArray)?.Count!=groups)
            {
                var fresh=new JObject {["nB"]=count,["lay"]=new JArray(new int[count]),["J"]=new JArray(new double[groups])};
                foreach(string key in new[]{"crewNeed","crewGot","svNeed","svGot"})fresh[key]=new JArray(new double[states]);
                foreach(string key in new[]{"need","full","req","got","cut"})
                    fresh[key]=new JArray(Enumerable.Range(0,count).Select(_=>JValue.CreateNull()));
                scratch["emp"]=fresh;
            }
            new NativeAllocation(w,reasons,scratch).FitStaff();
        }
        void FitStaff()
        {
            var byState=Enumerable.Range(0,S).Select(_=>new System.Collections.Generic.List<(JObject b,int slot,int p)>()).ToArray();
            var fired=Stock(w.State["politics"]?["fired"]);
            foreach(JObject b in buildings)
            {
                if(Flag(b["plot"])||!(b["emp"] is JArray staff))continue;
                int s=(int)b["state"];
                if(!Active(b))
                {
                    double total=0;foreach(var amount in staff)total+=D(amount);
                    if(!(total>0))continue;
                    Reason(b,"fire","mothball",total,null,("need",0),("employed",total));Plus(b,"firedMonth",total);
                    var rows=NativeLabour.Staff(w,b);
                    for(int j=0;j<staff.Count;j++)
                    {
                        if(fired!=null&&D(staff[j])>0)fired[s*P+rows[j].Profession]+=D(staff[j]);
                        staff[j]=0;
                    }
                    continue;
                }
                var lines=NativeLabour.Staff(w,b);
                for(int j=0;j<Math.Min(lines.Length,staff.Count);j++)byState[s].Add((b,j,lines[j].Profession));
            }
            int sv=(int)lp["sv"];
            var from=Stock(l["from"]);Array.Clear(from,0,from.Length);
            for(int s=0;s<S;s++)
            {
                int start=s*P,offset=start*P;
                var demand=new double[P];var free=new double[P];var shortfall=new double[P];
                foreach(var x in byState[s])demand[x.p]+=D(x.b["emp"][x.slot]);
                if(ha>=0)demand[ha]+=D(emp["crewGot"][s]);
                if(sv>=0)demand[sv]+=D(emp["svGot"][s]);
                for(int p=0;p<P;p++)
                {
                    double workers=wp[p]!=0||p==co?NativeLabour.Workers(w,s,p):0;
                    if(wp[p]!=0&&plots[start+p]>workers)plots[start+p]=workers;
                    double available=Math.Max(0,workers-(wp[p]!=0?plots[start+p]:0));
                    double own=Math.Min(available,demand[p]);from[offset+p*P+p]=own;
                    free[p]=available-own;shortfall[p]=demand[p]-own;
                }
                for(int p=0;p<P;p++)
                {
                    foreach(int q in lp["donors"][p].Values<int>())
                    {
                        if(!(shortfall[p]>1e-12))break;
                        if(wp[q]==0)continue;
                        double take=Math.Min(shortfall[p],free[q]);
                        if(take>0){from[offset+p*P+q]+=take;shortfall[p]-=take;free[q]-=take;}
                    }
                    if(!(shortfall[p]>1e-12*Math.Max(1,demand[p])))continue;
                    double k=demand[p]>0?(demand[p]-shortfall[p])/demand[p]:0;
                    foreach(var x in byState[s])
                    {
                        if(x.p!=p)continue;
                        double before=D(x.b["emp"][x.slot]),cut=before*(1-k);
                        NativeWorld.Put(x.b["emp"],x.slot,before-cut);Plus(x.b,"quitMonth",cut);
                    }
                    if(p==ha)NativeWorld.Put(emp["crewGot"],s,D(emp["crewGot"][s])*k);
                    if(p==sv)NativeWorld.Put(emp["svGot"],s,D(emp["svGot"][s])*k);
                }
                double jobless=0,onPlot=0;
                for(int p=0;p<P;p++)
                {
                    double hired=0,employed=0;
                    for(int q=0;q<P;q++){hired+=from[offset+p*P+q];employed+=from[offset+q*P+p];}
                    int g=start+p;
                    Stock(l["hired"])[g]=hired;Stock(h["employed"])[g]=employed;onPlot+=plots[g];
                    if(wp[p]!=0)
                    {
                        double supply=NativeLabour.Workers(w,s,p);
                        Stock(l["supply"])[g]=supply;jobless+=Math.Max(0,supply-employed-plots[g]);
                    }
                }
                Stock(h["jobless"])[s]=jobless;Stock(h["onPlotS"])[s]=onPlot;
            }
        }
    }
}
