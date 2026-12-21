using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using static Ledger.Simulation.FreightBundles;

// Run Check.dll --coupled. All quantities are fractional except the separate
// whole-unit proof. No opening save, next-week injections or scripted targets.
internal static class CoupledFreightChecks
{
    const int Baseline=104, Restore=112, End=164;
    const double Required=49;
    static readonly PriceCurve Grain=new(13);
    static readonly PriceCurve Service=new(PriceCurve.ServiceCover,4,true);
    static readonly double[] Base={3,2}, Output={80,90};
    static readonly string[] Names={"origin","destination","wagons","ships"};

    static void Require(bool condition,string message)
    {
        if(!condition) throw new InvalidOperationException(message);
    }

    static DeliveryMargin.Market Market(double stock,double use,double sales,double price) =>
        new() { Stock=stock,Use=use,Sales=sales,Expected=price,Basis=20,Curve=Grain };

    static double Capacity(double wanted,double wagons,double ships)
    {
        var bid=new Bid(0,1,wanted,1,(0,1),(1,1));
        Allocate(new[]{wagons,ships},new(){bid},true);
        return bid.Filled;
    }

    static void Proof()
    {
        var quote=new DeliveryMargin {
            Source=Market(640,40,40,20),Destination=Market(54,103,30,35),
            Cost=new RouteCosts.Breakdown { SrcPrice=20,Landed=26,CostUnit=25,Before=5,
                Fx=1,ToTrader=1,Conversion=1 }, Cash=double.MaxValue,SourceShare=1,DestinationShare=1
        };
        quote.Destination.Inbound=10;
        double threshold=quote.Solve();
        // The last unconstrained bid is at the threshold. After only 20
        // units cleared there is still a positive spread, which declines
        // over the rest of the quantity instead of being multiplied by it.
        var residual=quote;
        residual.ToGold=1;
        residual.SettledPrice=quote.Ask(20);
        residual.Commit(20,20);
        double first=residual.Gain(0);
        var segment=FreightRates.Offer(residual,threshold,threshold,1,null);
        Require(first>0 && segment.Cargo<threshold && segment.Budget>0 &&
            segment.Budget<first*segment.Cargo,"Repricing at the confirmed volume");
        residual.Waiting=10;
        residual.SettledPrice=100;
        Require(residual.Gain(5)>0 && residual.Gain(11)==0,"Paid inventory is not repurchased");
        quote.Cash=4000;
        double funded=quote.Solve(),whole=Math.Floor(funded);
        int monopoly=Enumerable.Range(0,(int)whole+1).Where(x=>quote.Accept(x))
            .OrderByDescending(x=>x*(quote.Value(x)-quote.Ask(x)-5)).First();
        double limited=Capacity(whole,20,70),shipsOnly=Capacity(whole,20,155),
            wagonsOnly=Capacity(whole,70,70),both=Capacity(whole,155,155);
        Require(Math.Abs(threshold-159.182691)<1e-5 && whole==155 && monopoly==86,"Quantity proof");
        Require(limited==20 && shipsOnly==20 && wagonsOnly==70 && both==155,"Complementary expansion");
        Require(Capacity(whole,0,70)==0 && Capacity(whole,30,70)-limited==10,"Single constraint expansion");
        Console.WriteLine($"competitive={threshold:F9} funded={funded:F9} whole={whole} singleTrader={monopoly} "+
            $"limited={limited} unmet={103-54-10-limited} shipsOnly={shipsOnly} wagonsOnly={wagonsOnly} both={both}");
    }

    // At stationarity imports must equal 103-54. Invert each service's
    // independent offered quantity K*(1-.2*(base/p)^4) at that volume.
    // Solve the domestic price equality at fixed combined physical stock.
    static double[] Equilibrium(double inventory,out bool feasible)
    {
        var answer=new double[4];
        for(int i=0;i<2;i++)
            answer[2+i]=Base[i]*Math.Max(.7,Math.Pow(.2/(1-Required/Output[i]),.25));
        // Inverse carrier prices must be legal and actually support the
        // required volume. Both endpoints bracket the inventory equality.
        double Gap(double stock) => Grain.ShelfPrice(20,inventory-stock,103)-
            Grain.ShelfPrice(20,stock,40)*(1+RouteCosts.MinimumMargin)-answer[2]-answer[3];
        feasible=inventory>=0 && Gap(0)<=0 && Gap(inventory)>=0;
        for(int i=0;i<2;i++)
        {
            double price=answer[2+i];
            feasible &= price>=.7*Base[i] && price<=1.75*Base[i] &&
                Output[i]*(1-.2*Math.Pow(Base[i]/price,4))>=Required-1e-8;
        }
        double lo=0,hi=inventory;
        for(int i=0;i<70;i++)
        {
            double x=(lo+hi)*.5;
            double source=Grain.ShelfPrice(20,x,40);
            double dest=Grain.ShelfPrice(20,inventory-x,103);
            if(dest<source*(1+RouteCosts.MinimumMargin)+answer[2]+answer[3])lo=x;
            else hi=x;
        }
        feasible &= Math.Abs(Gap(lo))<1e-8;
        answer[0]=Grain.ShelfPrice(20,lo,40);
        answer[1]=Grain.ShelfPrice(20,inventory-lo,103);
        return answer;
    }

    // Diagnostic only. Replace BOTH service rates on the complete shipment.
    // Reclear the native seller schedules at the least legal rates offering
    // 49 units, then reserve the uniform bill once against opening cash.
    static void CheckLift(Week row,DeliveryMargin request)
    {
        row.StockAvailable=request.Source.Available;
        row.OpeningCash=request.Cash;
        double combined=0;
        var offered=new double[2];
        for(int i=0;i<2;i++)
        {
            double price=Base[i]*Math.Max(.7,Math.Pow(.2/(1-Required/Output[i]),.25));
            row.LiftRates[i]=price;
            combined+=price;
            var book=new OrderBook();
            book.Reset(0,i,true);
            book.AddSell(Holder.Building,i,Output[i],sales:Output[i]);
            book.AddBuy(Holder.Trader,0,Required,price*1.75,BuyerClass.Trader);
            book.ClearUniform(Base[i],Service,default,current:price,floor:price,cap:price);
            offered[i]=book.Buyers[0].Got;
            Require(Math.Abs(offered[i]-Required)<1e-8,"Inverted supply did not clear");
        }
        var cost=request.Cost;
        cost.Before=combined;
        cost.CostUnit=cost.SrcPrice+combined;
        cost.Landed=cost.SrcPrice*cost.Conversion+combined;
        request.Cost=cost;
        row.LiftAsk=request.Ask(Required);
        row.LiftValue=request.Value(Required);
        row.LiftMargin=row.LiftValue-cost.Conversion*row.LiftAsk-combined;
        row.LiftBill=Required*cost.GrossN(row.LiftAsk);
        row.LiftExtraCost=Required*(combined-row.Price[2]-row.Price[3]);
        row.LiftFeasible=row.StockAvailable>=Required && request.Accept(Required) &&
            Capacity(Required,offered[0],offered[1])>=Required-1e-8;
        if(row.LiftFeasible)
        {
            Require(row.LiftMargin>=-1e-8 && row.OpeningCash>=row.LiftBill,"Unsupported joint uplift");
            var poor=request;
            poor.Cash=row.LiftBill-1;
            Require(!poor.Accept(Required),"Gross bill counted twice or funding exceeded");
            var scarce=request;
            scarce.Source.Stock=scarce.Source.Use+Required-1;
            Require(scarce.Solve()<Required,"Missing stock was invented");
        }
    }

    sealed class Week
    {
        internal double[] Price;
        internal double Origin,Destination,Unmet,Delivered,Cash,Tied,Requested,MaxError;
        internal double[] Utilization=new double[2],Supply=new double[2],Single=new double[2];
        internal double Joint,Used,Sales,Lifted;
        internal double StockAvailable,OpeningCash,LiftAsk,LiftValue,LiftMargin,LiftBill,LiftExtraCost;
        internal readonly double[] LiftRates=new double[2];
        internal bool LiftFeasible;
        internal void Write(TextWriter csv,double speed,double opening,bool shock,int week)
        {
            csv.WriteLine(string.Join(",",new object[]{speed,opening,Output[0],Output[1],shock,week+1,
                shock && week>=Baseline && week<Restore ? 71.5 : 143,
                Origin,Destination,Price[0],Price[1],Price[2],Price[3],Supply[0],Supply[1],
                Output[0]-Supply[0],Output[1]-Supply[1],Requested,Delivered,
                Utilization[0],Utilization[1],Single[0],Single[1],Joint,Sales,Used,Unmet,Cash,Tied,MaxError,
                StockAvailable,OpeningCash,LiftRates[0],LiftRates[1],LiftAsk,LiftValue,LiftMargin,LiftBill,LiftExtraCost,LiftFeasible,Lifted}));
        }
    }

    static Week[] Simulate(double speed,bool shock,double opening,bool coordinated)
    {
        var history=new Week[End];
        double origin=opening*.55, dest=opening-origin;
        double expected=Grain.ShelfPrice(20,dest,103);
        double cash=30000, held=0,tied=0;
        var rates=(double[])Base.Clone();
        var books=new[]{new OrderBook(),new OrderBook()};
        for(int week=0;week<End;week++)
        {
            double production=shock && week>=Baseline && week<Restore ? .5 : 1;
            double previous=origin+dest;
            origin+=89*production;
            dest+=54*production;
            double local=Math.Min(40,origin), freight=rates.Sum();
            double source=Grain.ShelfPrice(20,origin-local,40);
            var cost=new RouteCosts.Breakdown { SrcPrice=source,Before=freight,Fx=1,ToTrader=1,
                Conversion=1+RouteCosts.MinimumMargin,CostUnit=source+freight,
                Landed=source*(1+RouteCosts.MinimumMargin)+freight };
            var request=new DeliveryMargin {
                Source=Market(origin,40,40,source),Destination=Market(dest,103,103,expected),
                SourceShare=1,DestinationShare=1,Cash=cash,Cost=cost
            };
            double wanted=request.Solve();
            var available=new double[2];
            for(int i=0;i<2;i++)
            {
                var book=books[i];
                book.Reset(0,i,true);
                book.AddSell(Holder.Building,i,Output[i],sales:Output[i]);
                // Match ReserveFreight: aggregate trader bid, floor and cap
                // locked at the opening rate. Compare with the analytic offer.
                book.AddBuy(Holder.Trader,0,wanted,1.75*rates[i],BuyerClass.Trader);
                book.ClearUniform(Base[i],Service,default,current:rates[i],floor:rates[i],cap:rates[i]);
                available[i]=book.OfferAtPrice.Value;
                double inverse=rates[i]>=Base[i]*Service.Top ? Output[i] :
                    Output[i]*Math.Max(0,1-.2*Math.Pow(Base[i]/rates[i],4));
                Require(Math.Abs(available[i]-inverse)<1e-8,"Price-dependent carrier supply");
                if(wanted>0)Require(Math.Abs(book.Buyers[0].Got-Math.Min(wanted,available[i]))<1e-8,
                    "Opening carrier grant");
                book.Reset(0,i,true);
                book.AddSell(Holder.Building,i,Output[i],sales:Output[i]);
            }
            double Gain(double amount) => Math.Max(0,request.Value(amount)-cost.Landed-
                cost.Conversion*(request.Ask(amount)-cost.SrcPrice));
            var bid=new Bid(0,1,wanted,Gain(wanted),(0,1),(1,1));
            var bids=new List<Bid>{bid};
            Allocate(available,bids,true);
            double q=bid.Filled;
            var residual=request;
            residual.SettledPrice=request.Ask(q);
            residual.ToGold=1;
            residual.Commit(q,q);
            var marginal=new Bid(0,1,wanted-q,residual.Gain(0),(0,1),(1,1));
            var gaps=Diagnose(available,new(){marginal},2,2);
            var row=history[week]=new Week { Requested=wanted,Delivered=q,Price=new double[4] };
            var schedules=new FreightRates.Schedule[2];
            var vector=new FreightRepricing(schedules,new[]{1d,1d},new[]{cash});
            var trip=new FreightRepricing.Trip {
                Owner=0,Confirmed=q,Margin=residual.Gain(0),Curve=residual,
                Principal=cost.GrossN(cost.MaxBid(request.Value(wanted)))
            };
            trip.Add(0,1);trip.Add(1,1);
            vector.Trips.Add(trip);
            for(int i=0;i<2;i++)
            {
                var book=books[i];
                book.AddBuy(Holder.Trader,0,q,rates[i],BuyerClass.Trader);
                book.ClearUniform(Base[i],Service,default,bookedPrice:rates[i]);
                var schedule=new FreightRates.Schedule(book,Base[i]*.7,Base[i]*1.75);
                Require(Math.Abs(book.SoldTotal-q)<1e-8,"Carrier receipts");
                row.Utilization[i]=schedule.Supply>0?q/schedule.Supply:0;
                schedule.Winners.Add((q,rates[i]+residual.Gain(0)));
                schedules[i]=schedule;
                row.Supply[i]=schedule.Supply;
                row.Price[i+2]=rates[i];
            }
            foreach(var gap in gaps)
            {
                if(gap.AllocationMiss || !(gap.AdditionalBudget>0))continue;
                var first=gap.Missing.First();
                bool single=gap.SingleService(2);
                var offer=FreightRates.Offer(residual,gap.Cargo,first.Value,1,single?schedules[first.Key]:null,trip,first.Key);
                if(!single) { trip.Joint=offer.Cargo; trip.Missing=gap.Missing; trip.Curve=residual; }
                if(single)row.Single[first.Key]+=offer.Cargo;
                else row.Joint+=offer.Cargo;
                residual.Commit(offer.Cargo,offer.Cargo);
            }
            for(int i=0;i<2;i++)
            {
                rates[i]=schedules[i].Next(q+row.Single[i],speed);
            }

            vector.Apply(rates,coordinated,speed);
            row.Lifted=vector.ExtraCargo;
            CheckLift(row,request);
            // Local output sells first. Only actual sales of trader inventory
            // replenish this trader's cash. Remaining stock carries average cost.
            double bill=q*cost.GrossN(request.Ask(q));
            Require(bill<=cash+1e-7 && q<=wanted+1e-8,"Unfunded purchase");
            origin-=local+q;
            double localDest=Math.Min(103,dest-held);
            held+=q;
            tied+=bill;
            double sold=Math.Min(103-localDest,held);
            dest+=q-localDest-sold;
            if(held>0)tied*=1-sold/held;
            held-=sold;
            row.Price[0]=Grain.ShelfPrice(20,origin,40);
            row.Price[1]=expected=Grain.ShelfPrice(20,dest,103);
            cash+=sold*expected-bill;
            row.Cash=cash; row.Tied=tied;
            row.Origin=origin; row.Destination=dest;
            row.Used=local+localDest+sold;
            row.Sales=sold;
            row.Unmet=143-row.Used;
            row.MaxError=Math.Abs(origin+dest-previous-production*143+143-row.Unmet);
            Require(row.MaxError<1e-8 && origin>=-1e-8 && dest>=-1e-8 && held<=dest+1e-8 &&
                cash>=-1e-8 && row.Price.All(x=>x>0 && double.IsFinite(x)),"Stock or cash reconciliation");
        }
        return history;
    }

    static string Prices(double[] values)=>string.Join("/",values.Select(x=>x.ToString("F4")));

    // Fixed benchmark: close of week 151, before the entire 13-week test.
    // The 1% physical tolerance means at most 0.49 missing deliveries in
    // any week AND at most that much cumulative displacement at either end.
    static bool Conditional(Week[] shock,Week[] control,double[] original,double speed,double opening,
        double lost,double missed,TextWriter report)
    {
        const int start=End-13;
        var before=shock[start-1];
        double frozen=before.Origin+before.Destination;
        var recovered=Equilibrium(frozen,out bool feasible);
        double movement=0,unmet=0,delivery=0,drift=0,error=0,shift=0,matched=0;
        double minCash=double.MaxValue;
        for(int t=start;t<End;t++)
        {
            var w=shock[t];
            unmet+=Math.Max(0,w.Unmet);
            minCash=Math.Min(minCash,w.OpeningCash-Required*(recovered[0]+recovered[2]+recovered[3]));
            delivery=Math.Max(delivery,Math.Abs(w.Delivered-Required));
            drift=Math.Max(drift,Math.Max(Math.Abs(w.Origin-before.Origin),Math.Abs(w.Destination-before.Destination)));
            for(int i=0;i<4;i++)
            {
                movement=Math.Max(movement,Math.Abs(w.Price[i]/shock[t-1].Price[i]-1));
                error=Math.Max(error,Math.Abs(w.Price[i]/recovered[i]-1));
                shift=Math.Max(shift,Math.Abs(recovered[i]/original[i]-1));
                matched=Math.Max(matched,Math.Abs(w.Price[i]/control[t].Price[i]-1));
            }
        }
        var reasons=new List<string>();
        if(!feasible || minCash<0)reasons.Add("infeasible");
        if(unmet>1e-8)reasons.Add("unmet");
        if(delivery>Required*.01)reasons.Add("flow");
        if(drift>Required*.01)reasons.Add("drift");
        if(movement>=.02)reasons.Add("movement");
        if(error>=.05)reasons.Add("conditionalPrice");
        report.WriteLine(string.Join(",",new object[]{speed,opening,Output[1],lost,missed,frozen,feasible,
            Prices(shock.Last().Price),Prices(recovered),shift,error,matched,movement,unmet,delivery,drift,minCash,
            reasons.Count==0?"pass":string.Join("+",reasons)}));
        return reasons.Count==0;
    }

    static bool Compare(double speed,double opening,TextWriter csv,TextWriter report,ref int conditional,bool coordinated)
    {
        var control=Simulate(speed,false,opening,coordinated);
        var shocked=Simulate(speed,true,opening,coordinated);
        var equilibrium=Equilibrium(opening,out bool baselineFeasible);
        Require(baselineFeasible,"Equilibrium not bracketed");
        for(int i=0;i<End;i++)
        {
            control[i].Write(csv,speed,opening,false,i);
            shocked[i].Write(csv,speed,opening,true,i);
        }
        double worst=0,change=0,amplitude=0,last13=0;
        string cell="",moving="";
        int streak=0,cycles=0;
        for(int t=Baseline-26;t<Baseline;t++)
        {
            for(int i=0;i<4;i++)
            {
                double p=control[t].Price[i],last=control[t-1].Price[i],prior=control[t-2].Price[i];
                double error=Math.Abs(p/equilibrium[i]-1),step=Math.Abs(p/last-1);
                if(error>worst){worst=error;cell=Names[i];}
                if(step>change){change=step;moving=Names[i];}
                if((p-last)*(last-prior)<0 && step>.0001)
                {
                    amplitude=Math.Max(amplitude,step);
                    cycles++;
                }
            }
        }
        for(int t=Restore;t<End;t++)
        {
            double error=0;
            for(int i=0;i<4;i++)
                error=Math.Max(error,Math.Abs(shocked[t].Price[i]/control[t].Price[i]-1));
            streak=error<=.05 ? streak+1 : 0;
            if(t>=End-13)last13=Math.Max(last13,error);
        }
        var baseline=control.Skip(Baseline-26).Take(26).ToArray();
        var stress=shocked.Skip(Baseline).Take(8).ToArray();
        var recovery=shocked.Skip(End-13).ToArray();
        double lost=control.Last().Origin+control.Last().Destination-shocked.Last().Origin-shocked.Last().Destination;
        double missed=shocked.Sum(x=>x.Unmet)-control.Sum(x=>x.Unmet);
        Require(Math.Abs(lost+missed-572)<1e-6,"Shock recovery accounting");
        Console.WriteLine($"speed={speed:P0} opening={opening} shipCapacity={Output[1]} equilibrium={Prices(equilibrium)} "+
            $"baseline={Prices(control[Baseline-1].Price)} error={worst:P4}({cell}) move={change:P4}({moving}) "+
            $"gate={(worst<=.05 && change<.02?"pass":"fail")} reversals={cycles} amplitude={amplitude:P4} "+
            $"deliveries={baseline.Average(x=>x.Delivered):F4} unmet={baseline.Sum(x=>x.Unmet):F4} "+
            $"utilization={baseline.Average(x=>x.Utilization[0]):P2}/{baseline.Average(x=>x.Utilization[1]):P2}");
        Console.WriteLine($"shockUnmet={stress.Sum(x=>x.Unmet):F4} shockDeliveries={stress.Average(x=>x.Delivered):F4} "+
            $"recovery={Prices(shocked.Last().Price)} matchError={last13:P4} bandWeeks={streak} "+
            $"recoveryGate={(streak>=13?"pass":"fail")} recoveryDeliveries={recovery.Average(x=>x.Delivered):F4} "+
            $"additionalUnmet={missed:F4} lostStock={lost:F4} endStocks={shocked.Last().Origin:F4}/{shocked.Last().Destination:F4} "+
            $"minCash={shocked.Min(x=>x.Cash):F2} peakTied={shocked.Max(x=>x.Tied):F2} "+
            $"joint={recovery.Average(x=>x.Joint):F3} singleWagons={recovery.Average(x=>x.Single[0]):F3} "+
            $"maxResidual={shocked.Max(x=>x.MaxError):E2}");
        if(Conditional(shocked,control,equilibrium,speed,opening,lost,missed,report))conditional++;
        if(speed==.1 && Output[1]==90)
        {
            foreach(int t in new[]{Baseline+1,Restore,End-1})
            {
                var r=shocked[t];
                Console.WriteLine($"week={t+1} opening={opening} offered={Prices(r.Supply)} delivered={r.Delivered:F6} "+
                    $"available={r.StockAvailable:F6} cash={r.OpeningCash:F6} inverse={Prices(r.LiftRates)} "+
                    $"ask={r.LiftAsk:F6} value={r.LiftValue:F6} margin={r.LiftMargin:F6} "+
                    $"bill={r.LiftBill:F6} extraServiceBill={r.LiftExtraCost:F6} feasible={r.LiftFeasible}");
            }
            if(!coordinated)Require(shocked.Last().LiftFeasible,"Stocked joint case lacks a feasible counterfactual");
        }
        return worst<=.05 && change<.02 && streak>=13;
    }

    internal static void Run(string path,bool coordinated)
    {
        System.Globalization.CultureInfo.CurrentCulture=System.Globalization.CultureInfo.InvariantCulture;
        Proof();
        using var csv=path==null ? TextWriter.Null : new StreamWriter(path);
        csv.WriteLine("step,opening,wagonCapacity,shipCapacity,shock,week,output,originStock,destinationStock,"+
            "originPrice,destinationPrice,wagonPrice,shipPrice,wagonOffer,shipOffer,wagonsWithheld,shipsWithheld,"+
            "requested,delivered,wagonUtilization,shipUtilization,wagonOnly,shipOnly,joint,traderSales,used,unmet,"+
            "cash,tied,stockResidual,stockAvailable,openingCash,wagonRate49,shipRate49,ask49,value49,"+
            "netOfRequiredMargin49,bill49,extraServiceBill49,feasible49,quotedExtra");
        using var report=path==null ? TextWriter.Null : new StreamWriter(Path.ChangeExtension(path,"conditional.csv"));
        report.WriteLine("speed,opening,ships,lostStock,additionalUnmet,frozenStock,bracketed,actual,conditional,"+
            "stockShift,conditionalResidual,matchedResidual,maxMovement,unmet,maxFlowError,maxDrift,minCashAfter49,conditionalGate");
        int failures=0,conditional=0;
        foreach(double ships in new[]{90d,600d})
        {
            Output[1]=ships;
            foreach(double opening in new[]{700d,2600d})
                foreach(double speed in new[]{.05,.10,.20}) if(!Compare(speed,opening,csv,report,ref conditional,coordinated))failures++;
        }
        Console.WriteLine($"Coordinated={coordinated} original coupled failures {failures}/12; independent conditional passes {conditional}/12");
        if(failures>0)Environment.ExitCode=2;
    }
}
