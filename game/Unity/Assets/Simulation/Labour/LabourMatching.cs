using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Allocate incumbents before hiring. Decisions in one profession can
    // consume another's qualifications, so preserve both pass and line order.
    public sealed class LabourMatching
    {
        const double Eps=1e-12;
        internal sealed class Line
        {
            public Building Plant;
            public int Slot, P, Ordinal;
            public double Ladder, Staff, Request, Need, Full, Got, Given;
            public double Initial = -1;
            public double Open => Request-Got;
            public double Pay => Plant.Wage*Ladder;
            public double Available
            {
                get { if (Initial<0) Initial=Staff; return .02*Initial-Given; }
            }
        }
        internal sealed class Building
        {
            public int Id, State, Vacancies, Failed;
            public bool Public;
            internal int Flags;
            internal double Requested,Hired;
            public double Wage, Quit, Poached, From, Rate;
            public readonly List<Line> Lines=new List<Line>();
        }
        internal sealed class Region
        {
            public readonly List<Line> Lines=new List<Line>();
#if LEDGER_PROFILE
            internal long ProfilePoach, ProfileSkilled;
#endif
            public readonly List<(int from,int to,double amount)> Moves=new List<(int,int,double)>();
            public double[] People, Shares, Plot, Qualifications;
            public double PlotWage, Owners, Quota, Crew, Servants;
            public bool Limited;
            internal double CrewGot,CrewPeas,ServiceGot;
            internal double[] PlotOut,Jobs,From;
        }
        // One transaction owns this workspace. No report or published world
        // retains references to the transient matching rows.
        internal sealed class Workspace
        {
            readonly List<Region> regions=new List<Region>();
            readonly List<Building> plants=new List<Building>();
            readonly List<Line> lines=new List<Line>();
            int used;
            internal void Begin()=>used=0;
            internal Region RegionAt(int index,int count)
            {
                if(index==regions.Count)regions.Add(new Region());
                var row=regions[index];
                row.Lines.Clear();
                row.Moves.Clear();
                row.Limited=false;
                row.Servants=row.CrewGot=row.CrewPeas=row.ServiceGot=0;
                row.Qualifications=row.From=null;
                if(row.People==null || row.People.Length!=count)
                {
                    row.People=new double[count];
                    row.Shares=new double[count];
                    row.Plot=new double[count];
                    row.PlotOut=new double[count];
                    row.Jobs=new double[count];
                }
                return row;
            }
            internal Building PlantAt(int index)
            {
                if(index==plants.Count)plants.Add(new Building());
                var row=plants[index];
                row.Lines.Clear();
                row.Flags=0;
                row.Requested=row.Hired=0;
                return row;
            }
            internal Line NextLine()
            {
                if(used==lines.Count)lines.Add(new Line());
                var row=lines[used++];
                row.Initial=-1;
                row.Got=row.Given=0;
                return row;
            }
        }

        readonly int count, peasants, hands, servants;
        readonly bool skilled, adults, test;
        readonly bool[] working;
        readonly double[] pw, participation;
        readonly int[][] donors, allocation;
        internal readonly Region[] states;
        internal readonly List<Building> buildings=new List<Building>();

        internal LabourMatching(int size,int professions,int co,int ha,int sv,bool skilled,bool adults,bool test,
            byte[] active,double[] wages,double[] rates,int[][] donors,int[][] allocation)
        {
            count=professions; peasants=co; hands=ha; servants=sv;
            this.skilled=skilled; this.adults=adults; this.test=test;
            working=Array.ConvertAll(active,x=>x!=0);
            pw=wages; participation=rates; this.donors=donors; this.allocation=allocation;
            states=new Region[size];
        }

        LabourMatching(JObject packet,MemoryStream stream)
        {
            count=(int)packet["P"]; peasants=(int)packet["co"]; hands=(int)packet["ha"]; servants=(int)packet["sv"];
            skilled=(bool)packet["skilled"]; adults=(bool)packet["adults"]; test=(bool)packet["test"];
            working=packet["wp"].ToObject<bool[]>();
            donors=packet["donors"].ToObject<int[][]>();
            allocation=packet["allocation"].ToObject<int[][]>();
            states=new Region[(int)packet["S"]];
            using var r=new BinaryReader(stream);
            double D()=>r.ReadDouble();
            int I()=>r.ReadInt32();
            pw=new double[count]; participation=new double[count];
            for (int p=0;p<count;p++) { pw[p]=D(); participation[p]=D(); }
            for (int s=0;s<states.Length;s++)
            {
                var region=states[s]=new Region { PlotWage=D(), Owners=D(), Quota=D(), Crew=D(),
                    People=new double[count], Shares=new double[count], Plot=new double[count] };
                for (int p=0;p<count;p++)
                {
                    region.People[p]=D();region.Shares[p]=D();region.Plot[p]=D();
                    double demand=D();
                    if (servants>=0) region.Servants+=demand;
                }
                if (skilled)
                {
                    region.Qualifications=new double[count*count];
                    for (int i=0;i<count*count;i++) region.Qualifications[i]=D();
                }
            }
            while (stream.Position<stream.Length)
            {
                var b=new Building { Id=I(),State=I(),Public=I()!=0,Wage=D(),Quit=D(),Poached=D(),From=D(),
                    Rate=D(),Failed=I(),Vacancies=I() };
                buildings.Add(b);
                int slots=I();
                for (int j=0;j<slots;j++)
                {
                    var x=new Line {Plant=b,Slot=j,P=I(),Ladder=D(),Staff=D(),Request=D(),Need=D(),Full=D()};
                    b.Lines.Add(x);
                    states[b.State].Lines.Add(x);
                }
            }
        }

        double Workers(Region s,int p) => adults ? s.People[p]*pw[p] :
            s.Shares[p]>=0 ? s.People[p]*s.Shares[p]*pw[p] : s.People[p]*participation[p];

        // Only working-age population and skills affect subsequent offers.
        // The ordered move list also transfers dependants, assets and mood.
        void Move(Region s,int q,int p,double workers)
        {
            if (workers<=0 || p==q) return;
            s.Moves.Add((q,p,workers));
            double source=s.People[q];
            if (source<=0) return;
            double moved=source*Math.Min(1, adults ? workers/pw[q]/source : workers/Workers(s,q));
            if (adults && s.Qualifications!=null && moved>0)
            {
                for (int j=0;j<count;j++)
                {
                    int i=q*count+j;
                    if (j==p) s.Qualifications[i]=Math.Max(0,s.Qualifications[i]-moved);
                    else
                    {
                        double share=s.Qualifications[i]*(moved/source);
                        s.Qualifications[i]-=share;
                        s.Qualifications[p*count+j]+=share;
                    }
                }
            }
            s.People[q]-=moved;
            s.People[p]+=moved;
            if (adults && s.People[q]<Eps) s.People[q]=0;
        }

        double Eligible(Region s,int q,int p)
        {
            if (p==q || !working[p] || p==servants) return 0;
            if (p==hands) return double.PositiveInfinity;
            return skilled ? s.Qualifications[q*count+p]*pw[p] : 0;
        }

        static double Fill(List<Line> lines,double amount,double? floor=null,bool openOnly=false)
        {
            bool Accept(Line x)=>(!openOnly || x.Open>Eps) && (!floor.HasValue || x.Pay>=floor.Value);
            double requested=0;
            foreach (var line in lines) if(Accept(line)) requested+=Math.Max(0,line.Open);
            if (requested<=0 || amount<=0) return 0;
            double give=Math.Min(requested,amount);
            foreach (var line in lines) if(Accept(line)) line.Got+=Math.Max(0,line.Open)*give/requested;
            return give;
        }

        void Allocate(Region s,double[] demand,double[] free,double[] unmet,double[] from,int start=0)
        {
            if(from!=null)Array.Clear(from,start,count*count);
            for (int p=0;p<count;p++)
            {
                double workers=working[p] || p==peasants ? Workers(s,p) : 0;
                double avail=Math.Max(0,workers-(working[p]?s.Plot[p]:0));
                double own=Math.Min(avail,demand[p]);
                if(from!=null)from[start+p*count+p]=own;
                free[p]=avail-own;
                unmet[p]=demand[p]-own;
            }
            for (int p=0;p<count;p++) foreach (int q in allocation[p])
            {
                if (unmet[p]<=Eps) break;
                if (!working[q]) continue;
                double take=Math.Min(unmet[p],free[q]);
                if (take>0) { if(from!=null)from[start+p*count+q]+=take; unmet[p]-=take; free[q]-=take; }
            }
        }

        static void Poach(Line target,Line donor,double amount,double ratio,double wage)
        {
            donor.Staff-=amount/ratio; donor.Given+=amount/ratio;
            target.Got+=amount;
            target.Plant.Poached+=amount;
            double prior=target.Plant.From;
            target.Plant.From=prior>0 ? Math.Min(prior,wage) : wage;
        }

        // A plant belongs to one region. Only the scratch lists and totals
        // need separate storage for each worker. Transfers remain ordered.
        sealed class Scratch
        {
            internal readonly List<Line> Seeking=new List<Line>(), Sources=new List<Line>();
            internal readonly List<Line>[] Requests,Incumbents;
            internal readonly double[] Demand,Unmet,Pool;
            internal double[] Qualifications;
            internal Scratch(int count)
            {
                Demand=new double[count];Unmet=new double[count];Pool=new double[count];
                Requests=new List<Line>[count];Incumbents=new List<Line>[count];
                for(int p=0;p<count;p++){Requests[p]=new List<Line>();Incumbents[p]=new List<Line>();}
            }
        }

        Scratch serial;
        internal void MatchState(Region s,BinaryWriter output=null) =>
            MatchState(s,output,serial??=new Scratch(count));

        internal void MatchRegions(double[] qualifications,double[] origins)
        {
            int workers=states.Length<128 ? 1 : Math.Max(1,Math.Min(6,Environment.ProcessorCount/2));
            void Solve(int worker)
            {
                var scratch=new Scratch(count);
                for(int i=worker;i<states.Length;i+=workers)
                {
                    var state=states[i];
                    int start=i*count*count;
                    // Moves adjust eligibility within a region. Keep these writes
                    // local until the ordered family transfer pass.
                    if(qualifications!=null)
                    {
                        state.Qualifications=scratch.Qualifications??=new double[count*count];
                        Array.Copy(qualifications,start,state.Qualifications,0,count*count);
                    }
                    MatchState(state,null,scratch,origins,start);
                    state.Qualifications=null;
                }
            }
            if(workers==1)Solve(0);
            else System.Threading.Tasks.Parallel.For(0,workers,Solve);
        }

        void MatchState(Region s,BinaryWriter output,Scratch scratch,double[] origins=null,int start=0)
        {
#if LEDGER_PROFILE
            long profileWages=0, profileCandidates=0;
#endif
            var demand=scratch.Demand;var free=s.Jobs??new double[count];var unmet=scratch.Unmet;
            var from=origins??new double[count*count];var plotOut=s.PlotOut??new double[count];
            if(s.PlotOut!=null)Array.Clear(plotOut,0,count);
            if(s.Jobs!=null)Array.Clear(free,0,count);
            var requests=scratch.Requests;var incumbents=scratch.Incumbents;
            Array.Clear(demand,0,count);
            for(int p=0;p<count;p++){requests[p].Clear(); incumbents[p].Clear();}
            foreach (var line in s.Lines)
            {
                line.Ordinal=incumbents[line.P].Count;
                demand[line.P]+=line.Staff;
                incumbents[line.P].Add(line);
                if(line.Request>0) requests[line.P].Add(line);
            }
            Allocate(s,demand,free,unmet,null);
            for(int p=0;p<count;p++) if(unmet[p]>Eps*Math.Max(1,demand[p]))
            {
                double scale=demand[p]>0 ? (demand[p]-unmet[p])/demand[p] : 0;
                foreach(var x in incumbents[p])
                {
                    double cut=x.Staff*(1-scale);
                    x.Staff-=cut; x.Plant.Quit+=cut;
                }
            }
            // Each pass covers every profession before moving to the next source.
            for(int p=0;p<count;p++) free[p]-=Fill(requests[p],free[p]);
            for(int p=0;p<count;p++) if(working[p] && s.Plot[p]>0)
            {
                double hired=Fill(requests[p],s.Plot[p],1.10*s.PlotWage);
                s.Plot[p]-=hired; plotOut[p]=hired;
            }
            for(int p=0;p<count;p++) foreach(int q in donors[p])
                if(working[q] && free[q]>0) free[q]-=Fill(requests[p],free[q]);

            if(skilled) for(int p=0;p<count;p++)
            {
                if(!requests[p].Exists(x=>x.Open>Eps)) continue;
                var pool=scratch.Pool; Array.Clear(pool,0,count);
                double available=0;
                for(int q=0;q<count;q++) if(working[q] && free[q]>Eps)
                {
                    pool[q]=Math.Min(Eligible(s,q,p),free[q]/pw[q]*pw[p]);
                    available+=pool[q];
                }
                double hired=Fill(requests[p],available);
                if(hired>0) for(int q=0;q<count;q++) if(pool[q]>0)
                {
                    double take=hired*pool[q]/available/pw[p]*pw[q];
                    Move(s,q,p,take); free[q]-=take;
                }
            }
            double PeasantPool()=>Math.Max(0,Workers(s,peasants)-s.Owners);
            if(!test && peasants>=0 && s.PlotWage>0)
            {
                double initial=PeasantPool(),left=initial;
                double limit=s.Quota>=1 ? double.PositiveInfinity : s.Quota*Workers(s,peasants),quota=limit;
                for(int p=0;p<count && left>Eps;p++)
                {
                    if(!working[p] || p==servants || requests[p].Count==0) continue;
                    double room=Math.Min(left,Math.Min(quota,Eligible(s,peasants,p)));
                    if(room<=Eps) continue;
                    double hired=Fill(requests[p],room,1.10*s.PlotWage,true);
                    if(hired>0){Move(s,peasants,p,hired);left-=hired;quota-=hired;}
                }
                s.Limited=initial>Eps && quota<=Eps && limit<initial-Eps && s.Lines.Exists(x=>x.Open>Eps);
            }
            for(int p=0;p<count;p++)
            {
                if (requests[p].Count==0 || incumbents[p].Count==0) continue;
                var seeking=scratch.Seeking; seeking.Clear();
                foreach(var x in requests[p]) if(x.Open>Eps && !x.Plant.Public) seeking.Add(x);
                if(seeking.Count==0)continue;
                var sources=incumbents[p];
                if(seeking.Count>1) seeking.Sort((a,b)=>{
                    int c=b.Plant.Wage.CompareTo(a.Plant.Wage);
                    return c!=0?c:a.Ordinal.CompareTo(b.Ordinal);
                });
                if(sources.Count>1) sources.Sort((a,b)=>{
                    int c=a.Plant.Wage.CompareTo(b.Plant.Wage);
                    return c!=0?c:a.Ordinal.CompareTo(b.Ordinal);
                });
                foreach(var r in seeking) foreach(var d in sources)
                {
                    if(r.Open<=Eps)break;
                    // CompareTo puts NaNs first. A strict failure excludes the sorted tail.
#if LEDGER_PROFILE
                    profileWages++;
#endif
                    if(d.Plant.Wage*1.10>r.Plant.Wage) break;
                    if(d.Plant==r.Plant) continue;
                    double amount=Math.Min(r.Open,Math.Min(d.Available,d.Staff));
                    if(amount>0) Poach(r,d,amount,1,d.Plant.Wage);
                }
            }
            // Got is posted only after poaching. Staff can only decrease here.
            var candidates=scratch.Sources; candidates.Clear();
            bool indexed=false;
            if(skilled) foreach(var r in s.Lines)
            {
                if(r.Open<=Eps)continue;
                if(!indexed)
                {
                    foreach(var x in s.Lines)
                        if(working[x.P] && !(x.Staff<=Eps) && !(x.Initial>=0 && x.Available<=0))
                            candidates.Add(x);
                    indexed=true;
                }
                foreach(var d in candidates)
                {
                    if(r.Open<=Eps)break;
#if LEDGER_PROFILE
                    profileCandidates++;
#endif
                    if(d.P==r.P || !working[d.P] || d.Staff<=Eps || d.Pay*1.10>r.Pay)continue;
                    double ratio=pw[r.P]/pw[d.P];
                    double take=Math.Min(Math.Min(r.Open,Eligible(s,d.P,r.P)),Math.Min(ratio*d.Staff,ratio*d.Available));
                    if(take>Eps)
                    {
                        Move(s,d.P,r.P,take/ratio);
                        Poach(r,d,take,ratio,d.Pay/r.Ladder);
                    }
                }
            }
            double crew=0,crewPeas=0,service=0;
            if(hands>=0 && s.Crew>0)
            {
                double left=s.Crew;
                for(int j=-1;j<donors[hands].Length;j++)
                {
                    int q=j<0?hands:donors[hands][j];
                    if(left<=0)break;
                    if(!working[q])continue;
                    double take=Math.Min(left,Math.Max(0,free[q]));
                    if(take>0){free[q]-=take; left-=take; crew+=take;}
                }
                if(!test && left>0 && peasants>=0)crewPeas=Math.Min(left,Math.Min(.30*Workers(s,peasants),PeasantPool()));
            }
            if(servants>=0 && s.Servants>0) service=Math.Min(s.Servants,Math.Max(0,free[servants]));
            Array.Clear(demand,0,count);
            foreach(var x in s.Lines){x.Staff+=x.Got;demand[x.P]+=x.Staff;}
            if(hands>=0)demand[hands]+=crew;
            if(servants>=0)demand[servants]+=service;
#if LEDGER_PROFILE
            s.ProfilePoach=profileWages; s.ProfileSkilled=profileCandidates;
#endif
            Allocate(s,demand,free,unmet,from,start);
            if (output==null)
            {
                s.CrewGot=crew; s.CrewPeas=crewPeas; s.ServiceGot=service;
                s.PlotOut=plotOut; s.Jobs=free; if(origins==null)s.From=from;
                for(int p=0;p<count;p++) free[p]=working[p]?Math.Max(0,free[p]):0;
                return;
            }
            output.Write(s.Crew);output.Write(crew);output.Write(crewPeas);output.Write(s.Crew>0?(crew+crewPeas)/s.Crew:1);
            output.Write(s.Servants);output.Write(service);output.Write(s.Limited?1:0);
            for(int p=0;p<count;p++)
            {
                output.Write(s.Plot[p]);output.Write(plotOut[p]);output.Write(working[p]?Math.Max(0,free[p]):0);
            }
            output.Write(from.Count(x=>x!=0));
            for(int i=0;i<from.Length;i++)if(from[i]!=0){output.Write(i);output.Write(from[i]);}
            output.Write(s.Moves.Count);
            foreach(var move in s.Moves){output.Write(move.from);output.Write(move.to);output.Write(move.amount);}
        }

        internal void Report(Building b,BinaryWriter w=null)
        {
            if (w!=null) { w.Write(b.Id);w.Write(b.Quit);w.Write(b.Poached);w.Write(b.From); }
            double req=0,got=0,need=0,staff=0,full=0;
            foreach(var x in b.Lines)
            {
                req+=x.Request;got+=x.Got;need+=x.Need;staff+=x.Staff;full+=x.Full;
                if (w!=null) { w.Write(x.Staff);w.Write(x.Got); }
            }
            int flags=full>0 && got>=.001*full?1:0;
            if(!b.Public)
            {
                if(!test)
                {
                    if(!(need-staff>.01*need) || (req>0 && got>=.90*req)){flags|=2;b.Vacancies=0;}
                    else if(!states[b.State].Limited && (req>0 || b.Failed==1)){flags|=2;b.Vacancies=Math.Max(0,b.Vacancies)+1;}
                }
                if(req>0 && got/req>=.90){flags|=4;b.Rate=Math.Min(.10,b.Rate+.01);b.Failed=0;}
                else if(req>0 && got/req<.50)
                {
                    flags|=4|8;
                    if(b.Failed!=1) flags|=16;
                    b.Rate=Math.Max(.01,b.Rate-.01);b.Failed=1;
                }
            }
            if (w==null) { b.Flags=flags; b.Requested=req; b.Hired=got; return; }
            w.Write(flags);
            if((flags&2)!=0)w.Write(b.Vacancies);
            if((flags&4)!=0){w.Write(b.Rate);w.Write(b.Failed);}
            if((flags&16)!=0){w.Write(req);w.Write(got);}
        }

        public static JObject Match(JObject packet)
        {
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var result=new MemoryStream();
            Match(packet,source,result);
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }

        internal static void Match(JObject packet,MemoryStream source,MemoryStream buffer)
        {
            var solver=new LabourMatching(packet,source);
            using var writer=new BinaryWriter(buffer,System.Text.Encoding.UTF8,true);
            foreach(var region in solver.states) solver.MatchState(region,writer);
            foreach(var b in solver.buildings) solver.Report(b,writer);
        }
    }
}
