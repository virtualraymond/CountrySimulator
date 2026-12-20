using System;
using System.IO;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TradeCash
    {
        struct Order
        {
            internal int Nation;
            internal bool Guaranteed;
            internal double Cost, Rank;
        }

        public static JObject Allocate(JObject packet, GameTables tables)
        {
            int n=(int)packet["n"], count=(int)packet["count"];
            using var source=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(source);
            var cash=new double[n];
            var par=new double[n];
            var prior=new byte[n];
            for (int i=0;i<n;i++)
            {
                cash[i]=input.ReadDouble();
                par[i]=input.ReadDouble();
                prior[i]=input.ReadByte();
            }
            // Waiting goods already belong to the trader. Pay their freight
            // again in the trader's currency, without buying those goods twice.
            var orders=new Order[count];
            var needed=new double[n];
            for (int k=0;k<count;k++)
            {
                ref Order order=ref orders[k];
                order.Nation=input.ReadInt32();
                int flags=input.ReadByte();
                order.Guaranteed=(flags&4)!=0;
                if ((flags&1)!=0) order.Cost+=input.ReadDouble()*input.ReadDouble();
                if ((flags&2)!=0)
                {
                    double waiting=input.ReadDouble(), freight=input.ReadDouble();
                    int destination=input.ReadInt32();
                    order.Cost+=waiting*(freight*Tariffs.FxRate(par,destination,order.Nation));
                }
                if ((flags&3)!=0)
                {
                    double landed=input.ReadDouble(), margin=input.ReadDouble();
                    order.Rank=landed>0 ? margin/landed : margin;
                }
                needed[order.Nation]+=order.Cost;
            }
            if (source.Position!=source.Length) throw new InvalidDataException("Trade cash input length mismatch");
            var changes=new JArray();
            var scale=new double[n];
            var shortfalls=new List<int>[n];
            bool limited=false;
            for (int i=0;i<n;i++)
            {
                scale[i]=FlowPlanning.CashScale(cash[i],needed[i]);
                if (scale[i]<1)
                {
                    shortfalls[i]=new List<int>();
                    limited=true;
                }
                int no=needed[i]>0 && scale[i]==0 ? 1 : 0;
                if (no==prior[i]) continue;
                changes.Add(new JObject { ["n"]=i, ["reason"]=new JObject { ["kind"]="trade",
                    ["actor"]=new JObject { ["type"]="trader", ["id"]=(string)tables["nations"][i]["id"] },
                    ["act"]=no==1 ? "no_cash" : "cash_ok", ["amount"]=cash[i],
                    ["because"]=new JArray { new JObject { ["factor"]="needed", ["value"]=needed[i] } } } });
            }

            // Only write exceptions to full funding. Nonpositive-cost routes
            // still take the national scale if their trader is short of cash.
            using var target=new MemoryStream();
            using var output=new BinaryWriter(target);
            void Share(int k,double value)
            {
                if (value==1) return;
                output.Write(k);
                output.Write(value);
            }
            int Compare(int a,int b)
            {
                int first=orders[b].Guaranteed.CompareTo(orders[a].Guaranteed);
                if (first!=0) return first;
                double diff=orders[b].Rank-orders[a].Rank;
                return diff>0 ? 1 : diff<0 ? -1 : a.CompareTo(b);
            }
            if (limited)
            {
                for (int k=0;k<count;k++)
                {
                    int i=orders[k].Nation;
                    if (shortfalls[i]==null) continue;
                    if (orders[k].Cost>0) shortfalls[i].Add(k);
                    else Share(k,scale[i]);
                }
                for (int i=0;i<n;i++)
                {
                    var list=shortfalls[i];
                    if (list==null) continue;
                    list.Sort(Compare);
                    double left=Math.Max(0,cash[i]);
                    foreach (int k in list)
                    {
                        double cost=orders[k].Cost;
                        Share(k,left>=cost ? 1 : left/cost);
                        left=Math.Max(0,left-cost);
                    }
                }
            }
            return new JObject { ["count"]=count, ["changes"]=changes,
                ["data"]=Convert.ToBase64String(target.GetBuffer(),0,(int)target.Length) };
        }
    }
}
