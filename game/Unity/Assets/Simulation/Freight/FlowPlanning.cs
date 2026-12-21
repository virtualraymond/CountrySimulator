using System;
using System.IO;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class FlowPlanning
    {
        const double Horizon=8, Minimum=.01;
        static readonly ConditionalWeakTable<GameTables,PriceCurve[]> Curves=new ConditionalWeakTable<GameTables,PriceCurve[]>();

        public static double TargetFlow(double flow,double margin,double slopeDst,double slopeSrc)
        {
            double slope=slopeDst+slopeSrc;
            return slope>0 ? Math.Max(0,flow+margin/slope) : flow;
        }

        public static double StepFlow(double flow,double target,bool isNew=false,bool losing=false,bool blocked=false)
        {
            double f=blocked ? 0 : isNew ? Math.Min(5,target) : losing ? flow*.75 : flow+.25*(target-flow);
            return f<Minimum ? 0 : f;
        }

        public static double CashScale(double cash,double needed) =>
            !(needed>0) ? 1 : !(cash>0) ? 0 : Math.Min(1,cash/needed);

        static PriceCurve[] BuildCurves(GameTables tables)
        {
            var all=new PriceCurve[tables["goods"].Count];
            for (int g=0;g<all.Length;g++)
            {
                var row=tables["goods"][g];
                all[g]=PriceCurve.ForGood((string)row["id"],(string)row["spoil"],
                    (double?)row["spoilWeek"]??0,(double?)row["cover"]??0,(double?)row["eta"]??0);
            }
            return all;
        }

        internal struct Cell
        {
            internal int Good;
            internal bool Region, In, Out;
            internal double Exports, Imports, Sales, Use;
            internal double Base, Avg, Shelf, Price, Net, BuySlope, SellSlope;

            internal void Offer(double normal,double price)
            {
                SellSlope=normal>0 ? price*.3*52/normal : 0;
            }

            internal void Bid(double normal,double price,double purse,double yard,double reference,
                double cycle,double inbound,double shipped)
            {
                double pf=Overseas.PurseFactor(purse,yard);
                Price=pf==0 ? 0 : price;
                double bid=pf==0 ? 0 : reference*cycle*Overseas.DepthFactor(shipped+Math.Max(0,inbound),normal)*pf;
                BuySlope=normal>0 ? bid*.3*52/normal : 0;
            }

            internal static Cell Read(BinaryReader input,double growth)
            {
                Cell c=default;
                c.Good=input.ReadInt32();
                int side=input.ReadByte();
                c.Region=side!=0 && side!=3;
                if (!c.Region)
                {
                    c.Base=input.ReadDouble();
                    c.Avg=input.ReadDouble();
                    c.Shelf=input.ReadDouble();
                    c.Price=input.ReadDouble();
                    if(side==3){c.Sales=input.ReadDouble(); c.Use=input.ReadDouble();}
                    return c;
                }
                double normal=input.ReadDouble(), price=input.ReadDouble();
                c.Offer(normal,price);
                if(side==1)
                {
                    double purse=input.ReadDouble(), yard=input.ReadDouble()*growth;
                    double reference=input.ReadDouble(), cycle=input.ReadDouble(), inbound=input.ReadDouble();
                    double shipped=0;
                    for (int i=0;i<52;i++) shipped+=input.ReadDouble();
                    c.Bid(normal,price,purse,yard,reference,cycle,inbound,shipped);
                }
                return c;
            }
        }

        internal struct Route
        {
            internal int Src, Dst;
            internal bool Kept, Blocked, Guaranteed, New, Current;
            internal double Margin, Conv, Flow, Waiting, Anchor, Extra, Seed, First, Cost, Target;
            internal double? Average;

            internal static Route Read(BinaryReader input, Cell[] cells,ref DeliveryMargin bid,PriceCurve[] curves)
            {
                Route r=default;
                r.Src=input.ReadInt32();
                r.Dst=input.ReadInt32();
                int f=input.ReadUInt16();
                r.Kept=(f&1)!=0;
                r.Blocked=(f&2)!=0;
                r.Guaranteed=(f&4)!=0;
                r.New=r.Kept && (f&24)==24;
                if (r.Kept) { r.Margin=input.ReadDouble(); r.Conv=input.ReadDouble(); }
                if ((f&32)!=0) r.Flow=input.ReadDouble();
                if ((f&64)!=0) r.Waiting=input.ReadDouble();
                if ((f&128)!=0) r.Anchor=input.ReadDouble();
                if ((f&256)!=0) r.Extra=input.ReadDouble();
                if ((f&512)!=0) r.Seed=input.ReadDouble();
                if ((f&1024)!=0) r.First=input.ReadDouble();
                if ((f&2048)!=0) r.Average=input.ReadDouble();
                if (cells[r.Src].Region || cells[r.Dst].Region) r.Cost=input.ReadDouble();
                if ((f&4096)!=0)
                {
                    r.Current=true;
                    DeliveryMargin.Market Market(Cell c) => new DeliveryMargin.Market {
                        Stock=c.Shelf,Use=c.Use,Sales=c.Sales,Basis=c.Base,Expected=c.Price,Curve=curves[c.Good]
                    };
                    bid=new DeliveryMargin {
                        Cash=input.ReadDouble(),Source=Market(cells[r.Src]),Destination=Market(cells[r.Dst]),
                        SourceShare=1,DestinationShare=1,Waiting=r.Waiting,
                        Cost=new RouteCosts.Breakdown {
                            Conversion=r.Conv,SrcPrice=input.ReadDouble(),Landed=input.ReadDouble(),
                            CostUnit=input.ReadDouble(),After=input.ReadDouble(),Tariff=input.ReadDouble(),
                            Border=input.ReadDouble(),ExpTariff=input.ReadDouble(),Fx=input.ReadDouble(),
                            ToTrader=input.ReadDouble()
                        }
                    };
                }
                if (r.Guaranteed) r.Target=input.ReadDouble()+input.ReadDouble();
                return r;
            }

            internal (double Seed,double Flow,double Order,bool Unship,double Average) Result(Cell[] cells)
            {
                bool source=cells[Src].Region, destination=cells[Dst].Region;
                bool domestic=!source && !destination;
                bool losing=!domestic && !Guaranteed && cells[Dst].Price<Cost;
                double seed=Guaranteed ? 0 : Math.Min(Anchor,Seed+.25*(First-Seed));
                double flow;
                if (Current) flow=Target;
                else if (domestic && Kept && !Guaranteed && !Blocked)
                {
                    double f=New ? Math.Min(5,Target) : Target;
                    flow=f<Minimum ? 0 : f;
                }
                else flow=StepFlow(Flow,Target,New,losing && Kept,Blocked);
                bool unship=Blocked && !source && Waiting>0;
                double order=source || unship ? flow : Math.Max(0,flow-Waiting);
                double basis=Average??flow;
                return (seed,flow,order,unship,basis+(flow-basis)/52);
            }

            internal void Write(BinaryWriter output,Cell[] cells)
            {
                var (seed,flow,order,unship,average)=Result(cells);
                int flags=(seed!=0?1:0)|(Anchor!=0?2:0)|(Target!=0?4:0)|(flow!=0?8:0)|(unship?16:0)|(order!=flow?32:0);
                output.Write((byte)flags);
                if (seed!=0) output.Write(seed);
                if (Anchor!=0) output.Write(Anchor);
                if (Target!=0) output.Write(Target);
                if (flow!=0) output.Write(flow);
                if (cells[Dst].Region) output.Write(average);
                if (order!=flow) output.Write(order);
            }
        }

        // One transfer over eight weeks. The solver reuses both end prices and
        // the same price curve without allocating a callback per route.
        struct Transfer
        {
            PriceCurve curve;
            double margin, conversion, pipe, srcStock, dstStock, srcPrice, dstPrice;
            Cell src, dst;

            double Gap(double amount)
            {
                double drop=dst.Region ? dst.BuySlope*(dst.Net+amount)/Horizon :
                    amount==0 ? 0 : dstPrice-curve.ShelfPrice(dst.Base,Math.Max(0,dstStock+amount),dst.Avg);
                double rise=src.Region ? src.SellSlope*(-src.Net+amount)/Horizon :
                    amount==0 && srcStock==Math.Max(0,src.Shelf) ? 0 : curve.ShelfPrice(src.Base,Math.Max(0,srcStock-amount),src.Avg)-srcPrice;
                return margin-pipe-drop-conversion*rise;
            }

            double Solve(double lo,double hi,double flo,double fhi)
            {
                int side=0;
                for (int i=0;i<60;i++)
                {
                    if (hi-lo<=1e-12*Math.Max(1,Math.Max(Math.Abs(lo),Math.Abs(hi)))) break;
                    double x=flo-fhi>0 ? lo+(hi-lo)*flo/(flo-fhi) : .5*(lo+hi);
                    if (!(x>lo && x<hi)) x=.5*(lo+hi);
                    double value=Gap(x);
                    if (value>0)
                    {
                        lo=x; flo=value;
                        if (side==1) fhi*=.5;
                        side=1;
                    }
                    else
                    {
                        hi=x; fhi=value;
                        if (side==-1) flo*=.5;
                        side=-1;
                    }
                }
                return .5*(lo+hi);
            }

            internal double PlanStock(in Route route,in Cell source,in Cell destination,in PriceCurve price)
            {
                src=source; dst=destination; curve=price;
                pipe=0; // Regional destinations have no pipeline adjustment.
                margin=route.Margin;
                conversion=route.Conv;
                double lo=-route.Anchor*Horizon, hi=Math.Max(4*Math.Max(route.Anchor,1),1)*Horizon;
                if (!dst.Region)
                {
                    dstStock=Math.Max(0,dst.Shelf+route.Extra+dst.Net);
                    dstPrice=curve.ShelfPrice(dst.Base,dstStock,dst.Avg);
                    pipe=dstStock==Math.Max(0,dst.Shelf) ? 0 : curve.ShelfPrice(dst.Base,Math.Max(0,dst.Shelf),dst.Avg)-dstPrice;
                    lo=-dstStock;
                }
                if (!src.Region)
                {
                    double onHand=Math.Max(0,src.Shelf);
                    srcStock=Math.Max(0,onHand+src.Net);
                    srcPrice=curve.ShelfPrice(src.Base,onHand,src.Avg);
                    hi=srcStock;
                }
                double g0=Gap(0);
                if (route.Anchor==0 && g0<=0) return 0;
                if (g0>0)
                {
                    double gh=Gap(hi);
                    return (gh>=0 ? hi : Solve(0,hi,g0,gh))/Horizon;
                }
                double gl=Gap(lo);
                return (gl<=0 ? lo : Solve(lo,0,gl,g0))/Horizon;
            }
        }

        public static JObject Plan(JObject packet, GameTables tables)
        {
            var curves=Curves.GetValue(tables,BuildCurves);
            using var buffer=new MemoryStream(Convert.FromBase64String((string)packet["data"]),false);
            using var input=new BinaryReader(buffer);
            double gold=(double)packet["gold"], start=(double)packet["startGold"];
            double growth=gold>0 && start>0 ? gold/start : 1;
            var cells=new Cell[(int)packet["cells"]];
            int offset=(int)packet["offset"];
            buffer.Position=offset;
            for (int i=0;i<cells.Length;i++) cells[i]=Cell.Read(input,growth);
            if (buffer.Position!=buffer.Length) throw new InvalidDataException("Flow cell packet length mismatch");
            int solo=(int)packet["solo"], count=solo+(int)packet["order"];
            buffer.Position=4L*count;
            var routes=new Route[(int)packet["routes"]];
            var bids=new DeliveryMargin[routes.Length];
            for (int i=0;i<routes.Length;i++) routes[i]=Route.Read(input,cells,ref bids[i],curves);
            if (buffer.Position!=offset) throw new InvalidDataException("Flow route packet length mismatch");
            buffer.Position=0;
            var order=new int[count];
            for(int i=0;i<count;i++) order[i]=input.ReadInt32();
            Compete(bids,cells,routes,order,count);
            Allocate(curves,cells,routes,order,solo);
            using var answer=new MemoryStream();
            using var output=new BinaryWriter(answer);
            foreach (var r in routes) r.Write(output,cells);
            return new JObject { ["data"]=Convert.ToBase64String(answer.GetBuffer(),0,(int)answer.Length) };
        }

        internal static PriceCurve[] Prices(GameTables tables) => Curves.GetValue(tables,BuildCurves);

        // Freeze independent requests, then price each share against the
        // aggregate change at both endpoints. A reduction only improves the
        // other requests on those same sides of the market.
        internal static void Compete(DeliveryMargin[] bids,Cell[] cells,Route[] routes,int[] order,int count)
        {
            for(int i=0;i<count;i++)
            {
                int k=order[i];
                ref var r=ref routes[k];
                if (!r.Current) continue;
                double requested=bids[k].Solve();
                r.Target=requested;
                cells[r.Src].Exports+=Math.Max(0,requested-bids[k].Waiting);
                cells[r.Dst].Imports+=requested;
            }
            for(int i=0;i<count;i++)
            {
                int k=order[i];
                ref var r=ref routes[k];
                if (!r.Current || !(r.Target>0)) continue;
                ref var bid=ref bids[k];
                double buy=r.Target-bid.Waiting;
                bid.SourceShare=buy>0 ? cells[r.Src].Exports/buy : 1;
                bid.DestinationShare=cells[r.Dst].Imports/r.Target;
                if (bid.SourceShare>1 || bid.DestinationShare>1)
                    r.Target=Math.Min(r.Target,bid.Solve());
            }
        }

        internal static void Allocate(PriceCurve[] curves,Cell[] cells,Route[] routes,int[] order,int solo,int start=0,int end=-1)
        {
            if(end<0)end=order.Length;
            Transfer transfer=default;
            for (int i=start;i<end;i++)
            {
                ref Route r=ref routes[order[i]];
                if(r.Current) continue;
                ref Cell src=ref cells[r.Src];
                ref Cell dst=ref cells[r.Dst];
                bool opposed=i>=solo && (dst.Out || src.In);
                if (opposed && r.Anchor==0) continue;
                double change=Math.Max(-r.Anchor,transfer.PlanStock(r,src,dst,curves[dst.Good]));
                if (opposed && change>0) change=0;
                double planned=Math.Max(0,r.Anchor+change);
                // A guarantee supersedes the target only after the solo plan
                // has marked its direction for subsequent bookings.
                if (!r.Guaranteed) r.Target=planned;
                if (planned>0)
                {
                    if (!src.Region) src.Out=true;
                    if (!dst.Region) dst.In=true;
                }
                if (i>=solo && change!=0)
                {
                    dst.Net+=change*Horizon;
                    src.Net-=change*Horizon;
                }
            }
        }
    }
}
