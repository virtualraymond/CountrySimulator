using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Operating and pay signals before any floor adjustment, including the
    // fallback used for an empty employer's largest staffing line.
    public static class LabourSignals
    {
        internal sealed class Baskets
        {
            readonly double[] prices = new double[100];
            readonly int[] levels = new int[4];

            internal Baskets(JToken price,JToken level)
            {
                for (int i=0;i<prices.Length;i++) prices[i]=(double)price[i];
                for (int i=0;i<levels.Length;i++) levels[i]=(byte)level[i];
            }

            internal Baskets(BinaryReader input)
            {
                for (int i=0;i<prices.Length;i++) prices[i]=input.ReadDouble();
                for (int i=0;i<levels.Length;i++) levels[i]=input.ReadByte();
            }

            double Level(double price)
            {
                if (!(price>0)) return 0;
                if (price>=prices[99]) return 99;
                int i=0;
                while (prices[i+1]<=price) i++;
                return i+(price-prices[i])/(prices[i+1]-prices[i]);
            }

            double Interpolate(double position)
            {
                if (!(position>0)) return 0;
                if (position<1) return Level(position*prices[levels[0]]);
                if (position>=4) return levels[3];
                int k=(int)Math.Floor(position)-1;
                double a=prices[levels[k]], b=prices[levels[k+1]];
                return Level(a+(position-k-1)*(b-a));
            }

            internal double Affordable(double[] costs, double income)
            {
                if (!(income>0)) return 0;
                if (income>=costs[3]) return Math.Min(99,Level(income/costs[3]*prices[levels[3]]));
                if (income<costs[0]) return Interpolate(income/costs[0]);
                for (int k=0;k<3;k++)
                {
                    double a=costs[k], b=costs[k+1];
                    if (income<b) return Interpolate(k+1+(b>a ? (income-a)/(b-a) : 1));
                }
                return levels[3];
            }
        }

        internal sealed class Group
        {
            internal readonly double Law;
            readonly double fallback, expected, saving, basic;
            readonly double[] costs;
            readonly Baskets baskets;

            readonly int offset;
            internal Group(double law,double fallback,double expected,double saving,double basic,
                Baskets baskets,double[] costs,int offset)
            {
                Law=law; this.fallback=fallback; this.expected=expected; this.saving=saving;
                this.basic=basic; this.baskets=baskets; this.costs=costs; this.offset=offset;
            }

            internal Group(BinaryReader input, Baskets baskets)
            {
                this.baskets=baskets;
                Law=input.ReadDouble();
                fallback=input.ReadDouble();
                expected=input.ReadDouble();
                int length=input.ReadByte()-1;
                if (length<0) return;
                saving=input.ReadDouble();
                basic=input.ReadDouble();
                costs=new double[length];
                for (int i=0;i<costs.Length;i++) costs[i]=input.ReadDouble();
            }

            double PayLevel(double pay)
            {
                double income=Math.Max(0,pay-saving*Math.Max(0,pay-basic));
                if (baskets!=null) return baskets.Affordable(costs,income);
                // The 99 priced packages need not be monotone.
                for (int i=offset==0 ? costs.Length-1 : offset+98;i>=offset;i--)
                    if (costs[i]>0 && costs[i]<=income) return i-offset+1;
                return 0;
            }

            internal double PayRho(double pay) => costs==null ? fallback : PayLevel(pay)/(.67*expected);
        }

        public static JObject Compute(JObject packet)
        {
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var result=new MemoryStream();
            Compute((int)packet["count"],(bool)packet["packages"],(long)packet["offset"],source,result);
            return new JObject { ["data"]=Convert.ToBase64String(result.GetBuffer(),0,(int)result.Length) };
        }

        internal static void Compute(int count,bool packages,long offset,MemoryStream source,MemoryStream target)
        {
            using var input=new BinaryReader(source);
            using var output=new BinaryWriter(target,System.Text.Encoding.UTF8,true);
            var baskets=packages ? null : new Baskets(input);
            var groups=new List<Group>();
            long rows=source.Position;
            source.Position=offset;
            while (source.Position<source.Length) groups.Add(new Group(input,baskets));
            source.Position=rows;
            for (int b=0;b<count;b++)
            {
                int index=input.ReadInt32();
                double rev=input.ReadDouble(), cost=input.ReadDouble(), cash=input.ReadDouble();
                double wage=input.ReadDouble(), floor=.5*input.ReadDouble();
                double reserve=4*Math.Max(0,cost);
                int flags=input.ReadByte();
                bool pinned=(flags&1)!=0, fixedPressure=(flags&4)!=0;
                double margin=pinned ? input.ReadDouble() : rev>0 ? (rev-cost)/rev : -1;
                double share=(flags&2)!=0 ? input.ReadDouble() : reserve>0 ? cash/reserve : 0;
                double pressure=fixedPressure ? input.ReadDouble() : 1;
                int lines=input.ReadInt32();
                double staff=0, weighted=0, largest=-1, fallbackPay=0;
                Group fallback=null;
                for (int j=0;j<lines;j++)
                {
                    double ladder=input.ReadDouble(), perCap=input.ReadDouble(), employed=input.ReadDouble();
                    var group=groups[input.ReadInt32()];
                    if (ladder>0)
                    {
                        double legal=group.Law/ladder;
                        if (legal>floor) floor=legal;
                    }
                    if (fixedPressure) continue;
                    if (employed>0)
                    {
                        staff+=employed;
                        weighted+=employed*group.PayRho(wage*ladder);
                    }
                    if (perCap>largest)
                    {
                        largest=perCap;
                        fallback=group;
                        fallbackPay=wage*ladder;
                    }
                }
                if (!fixedPressure) pressure=staff>0 ? weighted/staff : fallback?.PayRho(fallbackPay) ?? 1;
                output.Write(index);
                output.Write(margin);
                output.Write(share);
                output.Write(pressure);
                output.Write(reserve);
                output.Write(floor);
                output.Write(pinned);
            }
            if (source.Position!=offset) throw new InvalidDataException("Unexpected signal input length");
        }
    }
}
