using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Sends what merchants bought, and pays each state's half of the fee to
    // whoever supplies its infrastructure.
    internal static class FlatDispatch
    {
        const int Gold=-1, Building=1, Treasury=4, Trader=5;
        const int FoodGuarantee=11, BudgetLines=18;

        static double[] Ensure(NativeWorld w,JObject obj,string key,int count)
        {
            if(obj[key] is JObject marker && w.Column(marker) is double[] values && values.Length==count)
                return values;
            var fresh=new double[count];
            obj[key]=w.AddColumn(fresh);
            return fresh;
        }

        internal static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            var world=w.State;
            var tables=NativeData.Tables(w.Data);
            var graph=TradeMap.For(tables);
            var list=ShipmentList.Get(w);
            int goods=Scalar.Integer(world["dims"]["nGoods"]), states=Scalar.Integer(world["dims"]["nStates"]);
            int nations=Scalar.Integer(world["dims"]["nNations"]);
            var spent=Ensure(w,scratch,"tradeSpent",nations);
            var owner=w.Column<int>(world["states"]["nation"]);
            var payments=new NativeTrade.MarketPayments(w);
            var infra=w.Infra??Infrastructure.Read(w);
            double[] Col(string obj,string key) => w.Column<double>(world[obj][key]);
            var trade=world["trade"];
            var lots=(JArray)trade["lots"];
            var buffers=w.PoolBuffers??=new PoolPlanner.Buffers();
            if(buffers.Owed==null || buffers.Owed.Length!=nations*states)buffers.Owed=new double[nations*states];
            else Array.Clear(buffers.Owed,0,nations*states);
            var owed=buffers.Owed;
            double[] stock=null,outgoing=null,incoming=null,transit=null;
            double[] marketPrice=null,inbound=null,wkSent=null;
            double[] spendWeek=null,spendTotal=null,spendMonth=null;
#if LEDGER_PROFILE
            long profileShipments=0;
#endif
            int week=Scalar.Integer(world["week"]);
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                int src=r.Src,dst=r.Dst,g=r.Good,n=r.Nation;
                int a=src<0 ? Gold : owner[src], b=dst<0 ? Gold : owner[dst];
                double q=src<0 ? r.Order : r.Bought;
                if(!(q>0)){r.Bought=0;continue;}
                if(src<0)
                {
                    double ask=NativeTrade.AskPrice(w,~src,g);
                    q=NativeTrade.BuyFrom(w,reasons,scratch,~src,g,q,n);
                    r.Bought=q;
                    if(!(q>0))continue;
                    spent[n]+=q*ask*Tariffs.FxRate(payments.Par,Gold,n);
                }
                else
                {
                    int i=src*goods+g;
                    (stock??=Col("stocks","qty"))[i]-=q;
                    (outgoing??=Col("flows","shippedOut"))[i]+=q;
                }
                if(dst<0)
                {
                    int i=(~dst)*goods+g;
                    (inbound??=w.Column<double>(world["continent"]["overseas"]["inbound"]))[i]+=q;
                    (wkSent??=w.Column<double>(world["continent"]["overseas"]["wkSent"]))[i]+=q;
                }
                else
                {
                    int i=dst*goods+g;
                    (incoming??=Col("flows","shippedIn"))[i]+=q;
                    (transit??=Col("stocks","inTransit"))[i]+=q;
                }
                double duty=0;
                if(a!=b)
                {
                    double border=q*r.Border,value=q*r.SrcPrice;
                    if(dst>=0 && r.Tariff>0)
                        duty=NativeTrade.ChargeTariff(w,reasons,scratch,n,border,r.Tariff,g,payments);
                    if(dst>=0 && r.ImpSub>0)
                        NativeTrade.PaySubsidy(w,reasons,scratch,b,n,border,r.ImpSub,g,"import",payments);
                    if(a!=Gold && b!=Gold)NativeTrade.NoteTrade(w,b,a,g,border*payments.Par[b],payments);
                    if(a!=Gold && r.Subsidy>0)
                        NativeTrade.PaySubsidy(w,reasons,scratch,a,n,value,r.Subsidy,g,"export",payments);
                    if(a!=Gold && r.ExpTariff>0)
                    {
                        NativeTrade.ChargeExportTariff(w,reasons,scratch,a,n,value,r.ExpTariff,g,payments);
                        duty+=value*r.ExpTariff*Tariffs.FxRate(payments.Par,a,n);
                    }
                }
                spent[n]+=duty;
                double bulk=graph.BulkAt(g)*q;
                if(src>=0)owed[n*states+src]+=r.HalfOut*bulk;
                if(dst>=0)owed[n*states+dst]+=r.HalfIn*bulk;
                int guarantor=r.Guarantor;
                if(guarantor>=0 && dst>=0)
                {
                    double loss=Math.Max(0,r.CostUnit-(marketPrice??=Col("markets","price"))[dst*goods+g])*q;
                    if(loss>0)
                    {
                        double paid=loss*Tariffs.FxRate(payments.Par,owner[dst],guarantor);
                        NativeTrade.PayAcross(w,reasons,scratch,Treasury,guarantor,Trader,n,paid,null,guarantor,n,payments);
                        if(world["fiscal"] is JObject && paid>0)
                        {
                            int i=guarantor*BudgetLines+FoodGuarantee;
                            (spendWeek??=Col("flows","spendWeek"))[i]+=paid;
                            (spendTotal??=Col("fiscal","spendTotal"))[i]+=paid;
                            (spendMonth??=Col("fiscal","spendMonth"))[guarantor]+=paid;
                        }
                        reasons.Add(new JObject {
                            ["kind"]="finance",["actor"]=new JObject { ["type"]="nation",["id"]=tables["nations"][guarantor]["id"] },
                            ["act"]="guarantee",["target"]=new JObject { ["type"]="good",["id"]=tables["goods"][g]["id"] },
                            ["amount"]=loss
                        });
                    }
                }
#if LEDGER_PROFILE
                profileShipments++;
#endif
                var lot=new ShipmentLedger.Shipment { Route=null,Nation=n,Good=g,Source=src,Destination=dst,
                    Quantity=q,Arrival=week+Math.Max(1,r.Lag),Cost=r.CostUnit };
                if(w.LiveAccounts)(w.Dispatched??=new List<ShipmentLedger.Shipment>()).Add(lot);
                else lots.Add(lot.Export());
            }
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.DispatchedLots, profileShipments);
#endif
            Carry(w,list,states);
            PayFees(w,reasons,scratch,owed,infra,payments);
            list.Save(w);
        }

        // Goods into and out of each state a week, smoothed, for trade centres.
        static void Carry(NativeWorld w,ShipmentList list,int states)
        {
            if(!(w.State["infra"] is JObject row))return;
            var carried=Ensure(w,row,"carried",states);
            for(int s=0;s<states;s++)carried[s]*=.75;
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                if(!(r.Bought>0))continue;
                if(r.Src>=0)carried[r.Src]+=.25*r.Bought;
                if(r.Dst>=0)carried[r.Dst]+=.25*r.Bought;
            }
        }

        static void PayFees(NativeWorld w,JArray reasons,JObject scratch,
            double[] owed,Infrastructure infra,NativeTrade.MarketPayments pay)
        {
            var world=w.State;
            int states=Scalar.Integer(world["dims"]["nStates"]), nations=Scalar.Integer(world["dims"]["nNations"]);
            var owner=w.Column<int>(world["states"]["nation"]);
            var spent=Ensure(w,scratch,"tradeSpent",nations);
            var tolls=Ensure(w,(JObject)world["flows"],"roadTolls",nations);
            var transport=NativeCarriers.Transport(w);
            var rows=(JArray)world["buildings"];
            // Carriers of each state, with their open levels.
            var buffers=w.PoolBuffers??=new PoolPlanner.Buffers();
            if(buffers.Rail==null || buffers.Rail.Length!=states)
            {
                buffers.Rail=new List<(int,double)>[states]; buffers.Port=new List<(int,double)>[states];
                for(int s=0;s<states;s++){buffers.Rail[s]=new List<(int,double)>();buffers.Port[s]=new List<(int,double)>();}
            }
            var rail=buffers.Rail; var port=buffers.Port;
            for(int s=0;s<states;s++){rail[s].Clear();port[s].Clear();}
            // Hiring expects each carrier's fees to go on, smoothed like its sales.
            void Fade(List<int> ids)
            {
                foreach(int id in ids)
                    if(Scalar.OptionalReal(rows[id]["fees"]) is double old)rows[id]["fees"]=old*.75;
            }
            Fade(transport.RailRows); Fade(transport.PortRows);
            void Gather(List<(int State,JObject Building)> from,List<int> ids,List<(int,double)>[] into)
            {
                for(int i=0;i<from.Count;i++)
                {
                    double open=NativeCarriers.Open(from[i].Building);
                    if(open>0)into[from[i].State].Add((ids[i],open));
                }
            }
            Gather(transport.Railways,transport.RailRows,rail); Gather(transport.Ports,transport.PortRows,port);
            for(int n=0;n<nations;n++)
                for(int s=0;s<states;s++)
                {
                    double fee=owed[n*states+s];
                    int to=owner[s];
                    if(!(fee>0) || (uint)to>=(uint)nations || !(infra.Supply[s]>0))continue;
                    double amount=fee*Tariffs.FxRate(pay.Par,to,n);
                    double railPart=rail[s].Count==0 ? 0 : amount*infra.Rail[s]/infra.Supply[s];
                    double portPart=port[s].Count==0 ? 0 : amount*infra.Port[s]/infra.Supply[s];
                    Share(rail[s],railPart); Share(port[s],portPart);
                    double road=amount-railPart-portPart;
                    if(road>0)tolls[to]+=NativeTrade.PayAcross(w,reasons,scratch,Trader,n,Treasury,to,road,null,n,to,pay);
                    spent[n]+=amount;

                    void Share(List<(int Id,double Levels)> carriers,double part)
                    {
                        if(!(part>0))return;
                        double levels=0;
                        foreach(var c in carriers)levels+=c.Levels;
                        foreach(var c in carriers)
                        {
                            double got=NativeTrade.PayAcross(w,reasons,scratch,Trader,n,Building,c.Id,
                                part*c.Levels/levels,null,n,to,pay);
                            rows[c.Id]["fees"]=(Scalar.OptionalReal(rows[c.Id]["fees"])??0)+.25*got;
                            var account=rows[c.Id]["acct"];
                            if(account!=null)WeeklyAccount.Add(account,WeeklyAccount.Field.Revenue,got);
                        }
                    }
                }
        }
    }
}
