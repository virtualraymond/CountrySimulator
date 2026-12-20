using System;
using System.IO;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class LabourDemand
    {
        const double Keep = .35;
        sealed class Plant
        {
            public int Index, Nation;
            public bool Private;
            public double Wage;
            public int[] Occupations;
            public double[] Ladders, Employees, Full, Need;
        }

        readonly List<Plant> plants = new List<Plant>();
        readonly Dictionary<int,Plant> byIndex = new Dictionary<int,Plant>();
        readonly int professions, servants, nations;
        readonly bool[] working;
        public readonly JObject Result;

        public LabourDemand(JObject packet)
        {
            professions = (int)packet["prof"];
            servants = (int)packet["servants"];
            working = packet["working"].ToObject<bool[]>();
            var reform = (JArray)packet["reform"];
            nations = reform.Count;
            var emancipated = new JArray();
            if (packet["previous"] is JArray previous)
                for (int n=0;n<nations;n++)
                    if ((int)previous[n] == 0 && (int)reform[n] != 0) emancipated.Add(n);
            using var input = new MemoryStream(Convert.FromBase64String((string)packet["data"]), false);
            using var reader = new BinaryReader(input);
            using var output = new MemoryStream();
            using var writer = new BinaryWriter(output);
            while (input.Position < input.Length) ReadPlant(reader,writer);
            Result = new JObject { ["reform"] = reform, ["emancipated"] = emancipated,
                ["prof"] = professions, ["data"] = Convert.ToBase64String(output.ToArray()) };
        }

        void ReadPlant(BinaryReader input, BinaryWriter output)
        {
            var plant = new Plant { Index=input.ReadInt32(), Nation=input.ReadInt32() };
            int flags=input.ReadInt32();
            double capacity=input.ReadDouble(), idle=input.ReadDouble(), run=input.ReadDouble();
            bool active=(flags & 3)==0 && capacity>0;
            plant.Private=active && (flags & 4)==0;
            plant.Wage=input.ReadDouble();
            int count=input.ReadInt32();
            var jobs=plant.Occupations=new int[count];
            var ladder=plant.Ladders=new double[count];
            var rates=new double[count];
            for (int j=0;j<count;j++)
            {
                jobs[j]=input.ReadInt32();
                ladder[j]=input.ReadDouble();
                rates[j]=input.ReadDouble();
            }
            int length=input.ReadInt32();
            bool known=length>=0;
            if (!known) length=~length;
            var old=new int[length];
            var prior=new double[length];
            bool changed=length!=count;
            for (int j=0;j<length;j++)
            {
                old[j]=input.ReadInt32();
                prior[j]=input.ReadDouble();
                if (known && !changed && jobs[j]!=old[j]) changed=true;
            }
            double cap=Math.Max(0,capacity);
            double open=(flags & 2)!=0 ? 0 : cap - Math.Min(cap, Math.Max(0,idle));
            if (active && idle>0)
            {
                run=open>0 ? Math.Min(1,run*cap/open) : 0;
                cap=open;
            }
            var emp=plant.Employees=changed ? new double[count] : prior;
            var full=plant.Full=new double[count];
            var need=plant.Need=new double[count];
            // Profession pools retain first appearance order for fired totals.
            Dictionary<int,double> pool=null;
            List<int> order=null;
            if (known && changed)
            {
                pool=new Dictionary<int,double>();
                order=new List<int>();
                for (int j=0;j<length;j++) if (prior[j]>0)
                {
                    if (!pool.TryGetValue(old[j],out var current)) order.Add(old[j]);
                    pool[old[j]]=current+prior[j];
                }
            }
            output.Write(cap);
            output.Write(count);
            for (int j=0;j<count;j++)
            {
                if (pool!=null && pool.TryGetValue(jobs[j],out double left) && left>0)
                {
                    emp[j]=Math.Min(left,rates[j]*open);
                    pool[jobs[j]]=left-emp[j];
                }
                full[j]=rates[j]*cap;
                need[j]=active ? full[j]*Math.Max(run,Keep) : 0;
                output.Write(jobs[j]);output.Write(emp[j]);output.Write(full[j]);output.Write(need[j]);
            }
            int fired=0;
            if (order!=null) foreach (int p in order) if (pool[p]>0) fired++;
            output.Write(fired);
            if (fired>0) foreach (int p in order) if (pool[p]>0)
            {
                output.Write(p);
                output.Write(pool[p]);
            }
            plants.Add(plant);
            byIndex.Add(plant.Index,plant);
        }

        public void SupplyStaff(JArray rows)
        {
            foreach (JObject row in rows)
            {
                var plant=byIndex[(int)row["b"]];
                row["emp"]=new JArray(plant.Employees);
                row["full"]=new JArray(plant.Full);
                row["need"]=new JArray(plant.Need);
            }
        }

        // Called lazily by the first construction employer. Earlier decisions
        // have already set some private wages at that point in the week.
        public double[] NationMean(JArray prior)
        {
            foreach (JObject row in prior)
                if (row["fields"]?["wage"] is JValue wage) byIndex[(int)row["b"]].Wage=(double)wage;
            var num=new double[nations*professions];
            var den=new double[num.Length];
            foreach (var plant in plants)
            {
                if (!plant.Private) continue;
                for (int j=0;j<plant.Employees.Length;j++)
                {
                    int p=plant.Occupations[j];
                    double employed=plant.Employees[j];
                    if (employed<=0 || !working[p] || p==servants) continue;
                    int i=plant.Nation*professions+p;
                    num[i]+=employed*plant.Wage*plant.Ladders[j];
                    den[i]+=employed;
                }
            }
            for (int i=0;i<num.Length;i++) num[i]=den[i]>0 ? num[i]/den[i] : 0;
            return num;
        }
    }
}
