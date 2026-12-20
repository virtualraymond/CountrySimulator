using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BudgetLines
    {
        const int Lines = 18, Admin = 0, Education = 1, Health = 2, Infra = 5, StateWorks = 6,
            Relief = 7, Works = 8, Interest = 9, Repay = 10;
        static readonly int[] Obligations = { 4, 11, 12, 13, 14, 15, 16, 17 };

        internal readonly struct Building
        {
            public readonly int Line;
            public readonly bool StateOwned, Capped;
            public Building(GameTables tables, string type)
            {
                var row = tables.Find("buildings", type);
                bool isPublic = (bool?)row?["public"] == true;
                StateOwned = type == "construction" || isPublic;
                Line = type switch {
                    "tax_offices" or "government_offices" => Admin,
                    "school" or "trade_school" or "university" => Education,
                    "hospital" or "sanitation_works" => Health,
                    "telegraph_office" or "cable_station" or "telephone_exchange" or "tramway" => Infra,
                    _ when isPublic => (string)row["line"] switch {
                        "education" => Education, "health" => Health,
                        "infra" or "infrastructure" => Infra, _ => Admin
                    },
                    "railway" or "port" or "wagons" or "wagonyard" => Infra,
                    _ => StateWorks
                };
                Capped = Line <= Health || (Line == Infra && isPublic);
            }
        }

        static double ReliefRate(int step, double size)
        {
            double level = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
            return step > 0 ? (.2 + (step >= 3 ? .1 : 0)) * level : 0;
        }

        // Both the import/check adapter and the live simulation feed these
        // accumulators in state and building order. No packet on the live path.
        internal sealed class Plan
        {
            readonly int professions;
            internal readonly double[] Levels, Need, ReliefDue, Floor;
            internal readonly int[] Owner, Step;
            readonly double[] rate;
            internal readonly List<(int building,int line,double amount)> Bonuses=new List<(int,int,double)>();

            internal Plan(int nations,int states,int professions)
            {
                this.professions=professions;
                Levels=new double[nations*Lines]; Need=new double[Levels.Length];
                ReliefDue=new double[states*professions]; Floor=new double[states];
                Owner=new int[states]; Step=new int[nations]; rate=new double[nations];
            }

            internal int Nation(int n,int spending,bool forced,int step,double size,double pace,double debt,
                double[] original,int start,double[] records,int recordStart)
            {
                double cap=spending switch { 1=>1.25,2=>1.5,_=>1 };
                Step[n]=step;
                rate[n]=ReliefRate(step,size);
                int offset=n*Lines,changed=forced?512:0;
                for(int l=0;l<=Works;l++)
                {
                    double before=original[start+l];
                    double level=l==StateWorks?1:Math.Min(before,forced && l<=Relief ? .8 : cap);
                    Levels[offset+l]=level;
                    if(l==StateWorks || level!=before)changed|=1<<l;
                }
                if(records!=null)foreach(int line in Obligations)
                    Need[offset+line]=(records[recordStart++]+records[recordStart++]+records[recordStart++]+records[recordStart++])/4;
                Need[offset+Repay]=pace*debt;
                return changed;
            }

            internal void State(int s,int n,double wage)
            {
                Owner[s]=n;
                if(Step[n]>0)Floor[s]=rate[n]*wage;
            }
            internal void Jobless(int s,int p,double supply,double jobs,double plot)
            {
                if(rate[Owner[s]]>0)ReliefDue[s*professions+p]=Floor[s]*Math.Max(0,supply-jobs-plot);
            }
            internal void Bond(int issuer,double coupon,double face)
            {
                if(face>0)Need[issuer*Lines+Interest]+=coupon/52*face;
            }
            internal (bool Assign,bool Capped,double Limit) Plant(int index,Building b,int n,bool missing,bool government,
                double run,double wages,double inputs,double revenue,double? mixed)
            {
                bool assign=missing && b.StateOwned;
                bool treasury=assign || government;
                double fraction=mixed??(treasury?1:0);
                int key=n*Lines+b.Line;
                double f=Levels[key];
                bool setCap=fraction>0 && b.Capped;
                if(fraction>0)
                {
                    double costs=(wages+inputs)*fraction;
                    Need[key]+=setCap?costs/Math.Max(run,.01):Math.Max(0,costs-revenue*fraction);
                }
                if(treasury && fraction>0 && b.Line<=Health && f>1)
                    Bonuses.Add((index,b.Line,(f-1)*wages));
                return (assign,setCap,Math.Min(1,f));
            }
            internal void Staff(int s,int p,double paid,double employed)
            {
                if(Floor[s]>0 && paid<Floor[s])ReliefDue[s*professions+p]+=(Floor[s]-paid)*employed;
            }
            internal void TotalRelief()
            {
                for(int s=0;s<Owner.Length;s++)
                    for(int p=0;p<professions;p++)Need[Owner[s]*Lines+Relief]+=ReliefDue[s*professions+p];
            }
            internal void Project(int n,bool state,double cost,double weeks)=>
                Need[n*Lines+(state?StateWorks:Works)]+=cost/Math.Max(1,weeks);
            internal double Fund(int n)=>Math.Min(1,Levels[n*Lines+Education]);
            internal double Payment(int s,int p)
            {
                double level=Levels[Owner[s]*Lines+Relief];
                return level>0?level*ReliefDue[s*professions+p]:0;
            }
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            int nations = (int)packet["nations"], states = (int)packet["states"], professions = (int)packet["professions"];
            var types = packet["types"].Values<string>().Select(type => new Building(tables, type)).ToArray();
            using var input = new MemoryStream((byte[])packet["data"], false);
            using var reader = new BinaryReader(input);
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            int Int() => reader.ReadInt16();
            double Num() => reader.ReadDouble();

            var plan=new Plan(nations,states,professions);
            var original=new double[9];
            var records=(bool)packet["records"]?new double[32]:null;
            for(int n=0;n<nations;n++)
            {
                int spending=reader.ReadByte();
                bool forced=reader.ReadBoolean();
                int step=Int();
                double size=Num(),pace=Num(),debt=Num();
                for(int i=0;i<9;i++)original[i]=Num();
                if(records!=null)for(int i=0;i<32;i++)records[i]=Num();
                int changed=plan.Nation(n,spending,forced,step,size,pace,debt,original,0,records,0);
                writer.Write(changed);
                for(int l=0;l<=Works;l++)if((changed&(1<<l))!=0)writer.Write(plan.Levels[n*Lines+l]);
            }

            var covered = reader.ReadBytes(professions);
            for(int s=0;s<states;s++)
            {
                int n=Int();
                plan.State(s,n,Num());
                if(plan.Step[n]<=0)continue;
                for(int p=0;p<professions;p++)if(covered[p]!=0)plan.Jobless(s,p,Num(),Num(),Num());
            }
            for(int i=0;i<(int)packet["bonds"];i++)plan.Bond(Int(),Num(),Num());

            // Works need includes both the loss at operating plants and the
            // sites under construction. Preserve building-before-site addition.
            long projects = input.Position;
            int projectsCount = (int)packet["projects"];
            input.Position += projectsCount * 19;
            while (input.Position < input.Length)
            {
                int index = reader.ReadInt32(), s = Int(), flags = reader.ReadByte();
                if ((flags & 1) != 0)
                {
                    var b = types[Int()];
                    int n = Int();
                    double run = Num(), wages = Num(), inputs = Num(), revenue = Num();
                    double? mixed=null;
                    if ((flags & 8) != 0)
                    {
                        double owned = 0, all = 0;
                        int count = Int();
                        for (int i = 0; i < count; i++)
                        {
                            bool direct = reader.ReadBoolean();
                            double levelsHeld = Num();
                            all += levelsHeld;
                            if (direct) owned += levelsHeld;
                        }
                        mixed = all > 0 ? owned / all : 0;
                    }
                    var change=plan.Plant(index,b,n,(flags&2)!=0,(flags&4)!=0,run,wages,inputs,revenue,mixed);
                    if(change.Assign || change.Capped)
                    {
                        writer.Write(index);
                        writer.Write((byte)((change.Assign?1:0)|(change.Capped?2:0)));
                        if(change.Capped)writer.Write(change.Limit);
                    }
                }
                int staff = Int();
                if (staff == 0) continue;
                double wage = Num();
                for (int i = 0; i < staff; i++)
                {
                    int p = Int();
                    double paid = wage * Num(), employed = Num();
                    plan.Staff(s,p,paid,employed);
                }
            }
            writer.Write(-1);
            plan.TotalRelief();
            input.Position = projects;
            for (int i = 0; i < projectsCount; i++)
            {
                plan.Project(Int(),reader.ReadBoolean(),Num(),Num());
            }
            for(int n=0;n<nations;n++)
            {
                writer.Write(plan.Fund(n));
                for(int l=0;l<Lines;l++)writer.Write(plan.Need[n*Lines+l]);
            }
            // The runtime pays in this order so the household ledger observes
            // building bonuses before any profession's relief top-up.
            foreach (var bonus in plan.Bonuses)
            {
                writer.Write(bonus.building);
                writer.Write((byte)bonus.line);
                writer.Write(bonus.amount);
            }
            writer.Write(-1);
            for (int s = 0; s < states; s++)
            {
                for(int p=0;p<professions;p++)
                {
                    double amount=plan.Payment(s,p);
                    if (!(amount > 0)) continue;
                    writer.Write(p);
                    writer.Write(amount);
                }
                writer.Write(-1);
            }
            return new JObject { ["data"] = output.ToArray() };
        }
    }
}
