using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    internal struct Shipment
    {
        internal int Src,Dst,Good,Nation,Lag,Guarantor;    // Guarantor -1 if none
        internal double Order,Bought;
        internal double SrcPrice,Border,Conv,Fixed;        // landed = Conv*SrcPrice + Fixed
        internal double HalfOut,HalfIn;                    // fee quoted at each end, per bulk
        internal double Tariff,Subsidy,ExpTariff,ImpSub;
        internal double Earn;                              // profit per bulk, for ranking
        internal double CostUnit;                          // landed less the merchant's margin
        internal bool Unfunded;                            // cut by the merchant's cash this week; not saved
        internal double Landed => Conv*SrcPrice+Fixed;
    }

    // This week's orders. Saved as plain columns under trade.shipments.
    internal sealed class ShipmentList
    {
        internal Shipment[] Rows=new Shipment[256]; internal int Count;
        internal int[] First,Next;    // chain per source cell, index+1, 0 = none

        internal void Clear(int cells)
        {
            Count=0;
            if(First==null || First.Length!=cells)First=new int[cells];
            else Array.Clear(First,0,cells);
        }
        internal void Add(in Shipment s)
        {
            if(Count==Rows.Length)Array.Resize(ref Rows,Count*2);
            Rows[Count++]=s;
        }
        // Built backwards so equal bids keep row order.
        internal void Chain(int goods)
        {
            if(Next==null || Next.Length<Count)Next=new int[Rows.Length];
            for(int i=Count-1;i>=0;i--)
            {
                ref var r=ref Rows[i];
                Next[i]=0;
                if(r.Src<0 || !(r.Order>0))continue;
                int cell=r.Src*goods+r.Good;
                Next[i]=First[cell]; First[cell]=i+1;
            }
        }

        const int Ints=6, Reals=15;
        internal void Save(NativeWorld w)
        {
            var row=Row(w);
            var ints=new int[Count*Ints]; var reals=new double[Count*Reals];
            for(int i=0;i<Count;i++)
            {
                ref var s=ref Rows[i];
                int a=i*Ints,b=i*Reals;
                ints[a]=s.Src; ints[a+1]=s.Dst; ints[a+2]=s.Good; ints[a+3]=s.Nation; ints[a+4]=s.Lag; ints[a+5]=s.Guarantor;
                reals[b]=s.Order; reals[b+1]=s.Bought; reals[b+2]=s.SrcPrice; reals[b+3]=s.Border; reals[b+4]=s.Conv;
                reals[b+5]=s.Fixed; reals[b+6]=s.HalfOut; reals[b+7]=s.HalfIn; reals[b+8]=s.Tariff; reals[b+9]=s.Subsidy;
                reals[b+10]=s.ExpTariff; reals[b+11]=s.ImpSub; reals[b+12]=s.Earn; reals[b+13]=s.CostUnit;
            }
            row["ints"]=w.AddColumn(ints); row["reals"]=w.AddColumn(reals);
        }

        internal static JObject Row(NativeWorld w)
        {
            var trade=w.State["trade"];
            var row=trade["shipments"] as JObject;
            if(row==null)trade["shipments"]=row=new JObject();
            return row;
        }

        internal static ShipmentList Get(NativeWorld w)
        {
            if(w.Shipments!=null)return w.Shipments;
            var list=new ShipmentList();
            int goods=Scalar.Integer(w.State["dims"]["nGoods"]), states=Scalar.Integer(w.State["dims"]["nStates"]);
            list.Clear(goods*states);
            if(w.State["trade"]["shipments"] is JObject row && row["ints"] is JObject a && row["reals"] is JObject b)
            {
                var ints=w.Column<int>(a); var reals=w.Column<double>(b);
                for(int i=0;i<ints.Length/Ints;i++)
                {
                    int x=i*Ints,y=i*Reals;
                    list.Add(new Shipment { Src=ints[x],Dst=ints[x+1],Good=ints[x+2],Nation=ints[x+3],Lag=ints[x+4],
                        Guarantor=ints[x+5],Order=reals[y],Bought=reals[y+1],SrcPrice=reals[y+2],Border=reals[y+3],
                        Conv=reals[y+4],Fixed=reals[y+5],HalfOut=reals[y+6],HalfIn=reals[y+7],Tariff=reals[y+8],
                        Subsidy=reals[y+9],ExpTariff=reals[y+10],ImpSub=reals[y+11],Earn=reals[y+12],CostUnit=reals[y+13] });
                }
            }
            list.Chain(goods);
            return w.Shipments=list;
        }
    }
}
