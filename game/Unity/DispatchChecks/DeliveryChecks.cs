using System;
using System.Linq;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

internal static class DeliveryChecks
{
    static void Require(bool ok,string message)
    {
        if(!ok) throw new Exception(message);
    }

    internal static void Run(NativeWorld world)
    {
        var reasons=new JArray();
        var state=world.State;
        int week=(int)state["week"];
        var sv=state["services"];
        int cell=Array.IndexOf(NativeServices.Names(NativeData.Tables(world.Data)),"haulage");
        Require(cell>=0,"Fixture requires haulage");
        double[] Field(string key)=>world.Column<double>(sv[key]);
        Field("base")[cell]=10;
        Field("price")[cell]=9;
        if(sv["floor"]!=null) Field("floor")[cell]=.7;
        NativeServices.OpenFreightRates(world);
        Require(Field("price")[cell]==9 && sv["freightDueWeek"]==null,"Old-save rate was replaced");
        var next=new double[Field("price").Length];
        next[cell]=12;
        sv["nextFreightPrice"]=world.AddColumn(next);
        sv["freightDueWeek"]=week+1;
        var fork=world.Fork();
        fork.Column<double>(fork.State["services"]["nextFreightPrice"])[cell]=15;
        Require(Field("nextFreightPrice")[cell]==12,"Pending rates alias the published save");

        // The route is gone by the time the old cargo arrives. Its owner
        // and destination are still present, so the lot must still land.
        var trade=state["trade"];
        trade["routes"]=new JArray();
        trade["lots"]=new JArray(new JObject {
            ["route"]="retired",["nation"]=0,["good"]=0,["src"]=1,["dst"]=0,
            ["arrive"]=week+1,["qty"]=7,["unitCost"]=1
        });
        world.Column<double>(state["stocks"]["inTransit"])[0]=7;
        world.Column<double>(state["stocks"]["qty"])[0]=0;
        world.TradeValues(trade["held"])[0]=0;
        NativeFreight.Land(world,reasons,new JObject());
        var row=new TradeRow { Key="current",Nation=0,Good=0,Src=1,Dst=0,Booked=4,Confirmed=4,ReceiptCost=3 };
        var scratch=new JObject();
        var invalid=new TradeRow { Key="last",Nation=0,Good=0,Src=1,Dst=0,Booked=1,Confirmed=2 };
        bool failed=false;
        try { NativeDispatch.CreditInbound(world,reasons,scratch,new[]{row,invalid}); }
        catch(InvalidOperationException) { failed=true; }
        Require(failed,"Invalid final shipment accepted");
        CheckStock(world,0,7);
        NativeDispatch.CreditInbound(world,reasons,scratch,new[]{row});
        bool rejected=false;
        try { NativeDispatch.CreditInbound(world,reasons,scratch,new[]{row}); }
        catch(InvalidOperationException) { rejected=true; }
        Require(rejected,"Duplicate delivery accepted");
        CheckStock(world,4,7);
        var loaded=Reload(world);
        loaded.State["week"]=week+1;
        NativeServices.OpenFreightRates(loaded);
        NativeFreight.Land(loaded,reasons,new JObject());
        CheckStock(loaded,11,0);
        Require(loaded.TradeValues(loaded.State["trade"]["heldBasis"])[0]==19,"Lost arrival cost");
        var sale=loaded.Fork();
        NativeTraders.TakeHeld(sale,0,0,0,6);
        Require(NativeFreightAudit.Equal(sale.TradeValues(sale.State["trade"]["heldBasis"])[0],95d/11) &&
            loaded.TradeValues(loaded.State["trade"]["heldBasis"])[0]==19,"Average cost or fork isolation");
        var after=Reload(loaded);
        NativeServices.OpenFreightRates(after);
        var promoted=after.State["services"];
        Require(after.Column<double>(promoted["price"])[cell]==12 &&
                after.Column<double>(promoted["lastPrice"])[cell]==9 &&
                after.Column<double>(promoted["pe"])[cell]==12 && promoted["freightDueWeek"]==null,
                "Promotion repeated or was lost on reload");
        after.State["week"]=week+2;
        NativeFreight.Land(after,reasons,new JObject());
        CheckStock(after,11,0);
        CheckRegion(after,reasons);
        CheckPartialFallback(after,reasons);
    }

    static NativeWorld Reload(NativeWorld w) =>
        new NativeWorld(new SaveEnvelope(w.Capture().Serialize()),w.Data);

    static void CheckStock(NativeWorld w,double held,double transit)
    {
        var s=w.State;
        Require(w.TradeValues(s["trade"]["held"])[0]==held &&
            w.Column<double>(s["stocks"]["qty"])[0]==held &&
            w.Column<double>(s["stocks"]["inTransit"])[0]==transit &&
            s["trade"]["lots"].Count()==(transit>0?1:0),"Mismatch in physical cargo after reload");
    }

    internal static void CheckAlternativePressure()
    {
        // A carrier receives only its own final share. A missing ship seller
        // recorded the original hold, which must fall when wagons substitute.
        foreach(var (ships,roadLimit,expected) in new[]{(10d,6d,0d),(4d,6d,2d),(5d,10d,5d),(0d,10d,10d)})
        {
            var f=new NativeTraders.FreightOrders();
            f.Reset(2,2);
            var plan=f.Reservations=new NativeClearing.Bookings();
            plan.Reset(2,1);
            plan.Gain=new[]{2d,1d};
            plan.Pair(0,1,roadLimit);
            double fallback=ships>0?roadLimit-4:roadLimit;
            plan.Desired=new[]{10d,fallback};
            plan.First=new double[2];plan.Extra=new double[2];
            plan.Demand[0]=10;plan.Demand[1]=fallback*2;
            plan.Grant[0]=ships;plan.Grant[1]=20;
            if(ships==0)plan.MissingAt[0]=0;
            double[] held={ships==0?10d:0d};
            f.Add(0,0,0,1,1);
            f.Add(1,1,64,1,2);
            var rows=new System.Collections.Generic.List<TradeRow> {
                new TradeRow { Key="main",Order=10,Guaranteed=-1 },
                new TradeRow { Key="main#road",Order=fallback,Guaranteed=-1 }
            };
            NativeClearing.AllocateJourneys(rows,f,plan,true,null,new[]{10d,fallback});
            foreach(var row in rows)row.Confirmed=row.Shipped=row.Booked;
            Require(rows[0].Booked==ships && rows[1].Booked==expected,"Road allocation changed main priority");
            NativeClearing.ReconcileAlternativeDemand(rows,f,held);
            Require(plan.Demand[0]==10-expected && plan.Demand[1]==2*expected && held[0]==0,
                "Provisional pressure leaked into freight evidence");
            NativeClearing.FoldAlternatives(rows,plan);
            Require(rows.Count==1 && rows[0].Shipped==ships+expected,"Alternate counted in history twice");
        }
    }

    static void CheckPartialFallback(NativeWorld w,JArray reasons)
    {
        var state=w.State;
        var t=NativeData.Tables(w.Data);
        var graph=RouteUnits.For(t);
        var names=NativeServices.Names(t);
        int road=Array.IndexOf(names,"haulage"),ship=Array.IndexOf(names,"shipping");
        int g=t["goods"].IndexOf("grain"),goods=t["goods"].Count,states=t["states"].Count;
        var owner=w.Column<int>(state["states"]["nation"]);
        var edge=Enumerable.Range(0,t["legs"].Count).Select(graph.GetLeg).First(l=>owner[l.From]==owner[l.To]);
        int src=edge.From,dst=edge.To,n=owner[src];
        int cells=states*names.Length;
        int supply=src*names.Length+ship;
        var pe=w.Column<double>(state["markets"]["pe"]);
        pe[src*goods+g]=1; pe[dst*goods+g]=1000;
        state["trade"]["routes"]=new JArray();
        using var scope=TradeRows.Open(w);
        var rows=TradeRows.Get(w);
        var freight=new NativeTraders.FreightOrders();
        freight.Reset(cells,1);
        var plan=freight.Reservations=new NativeClearing.Bookings();
        plan.Reset(cells,1);
        var curve=FlowPlanning.Prices(t)[g];
        plan.Margins=new[]{new DeliveryMargin {
            Source=new DeliveryMargin.Market { Curve=curve,Stock=10,Sales=1,Basis=1,Expected=1 },
            Destination=new DeliveryMargin.Market { Curve=curve,Use=10,Sales=10,Basis=1000,Expected=1000 },
            SourceShare=1,DestinationShare=1,Cash=1e9
        }};
        plan.Gain=new[]{1e6};plan.Origin=new[]{1000d};plan.UnitCash=new[]{1d};
        plan.Cash=Enumerable.Repeat(1e9,t["nations"].Count).ToArray();
        for(int c=road;c<cells;c+=names.Length)
        {
            w.Column<double>(state["services"]["price"])[c]=.01;
            plan.Sellers[c]=new(){(0,1000)};
        }
        var path=new RouteUnits.Route { Good=g,Legs=new[]{src,-1,dst},Modes=new[]{4,5,4},Dir=new int[3] };
        var row=new TradeRow { Key="partial",Good=g,Nation=n,Src=src,Dst=dst,Order=10,Path=path,
            Guaranteed=-1,Fill=new[]{1d,1d,1d},SharedNeed=10 };
        rows.Add(row);
        plan.Desired[0]=plan.Demand[supply]=10; plan.Grant[supply]=4;
        freight.Add(supply,0,1,1,1);
        NativeClearing.AllocateJourneys(rows,freight,plan,true,w);
        Require(row.Booked==4,"Primary must receive exactly four before redistribution");
        NativeClearing.AddRoadAlternatives(w,rows,freight,plan,names.Length,road,c=>plan.Grant[c]=1000);
        Require(rows.Count==2 && rows[1].Booked==0 && rows[1].Order==6,"Fallback must only offer the residual");
        // Road is profitable through six units total. Released ship slots
        // must still carry all ten when no wagon booking is necessary.
        plan.Alternatives.Clear();
        plan.Pair(0,1,6);
        plan.Grant[supply]=10;
        NativeClearing.AllocateJourneys(rows,freight,plan,true,w,new[]{10d,2d});
        Require(row.Booked==10 && rows[1].Booked==0,"Unused road quote capped the primary");
        plan.Grant[supply]=4;
        NativeClearing.AllocateJourneys(rows,freight,plan,true,w,new[]{10d,2d});
        Require(row.Booked==4 && rows[1].Booked==2,"Active road ignored marginal ceiling");
        plan.Alternatives.Clear();
        plan.Pair(0,1,10);
        // Released capacity is allowed to increase the primary from four to five.
        // The fallback must give up one of its six units, even with ample wagons.
        plan.Grant[supply]=5;
        NativeClearing.RedistributeFreight(w,rows,freight,new[]{10d,6d});
        Require(row.Booked==5 && rows[1].Booked==5,"Primary and fallback counted the same demand twice");
        var stock=w.Column<double>(state["stocks"]["qty"]);
        double before=stock[dst*goods+g];
        stock[src*goods+g]=10;
        foreach(var r in rows)
        {
            r.Confirmed=r.Booked;
            r.Bought=r.Waiting=r.Booked.Value;
            Array.Fill(r.Fill,1d);
        }
        NativeClearing.ReconcileAlternativeDemand(rows,freight,null);
        Require(plan.Demand[supply]==5,"Road delivery kept duplicate shipping pressure");
        for(int j=0;j<cells;j++)
        {
            var posted=freight.Cells[j];
            if(posted==null) continue;
            double paid=posted.Sum(o=>rows[o.Route].Confirmed.Value*o.Share*o.Units);
            Require(NativeFreightAudit.Equal(plan.Demand[j],paid),"Provisional road demand survived confirmation");
        }
        var scratch=new JObject();
        NativeDispatch.CreditInbound(w,reasons,scratch,rows);
        NativeDispatch.Run(w,reasons,scratch);
        NativeClearing.FoldAlternatives(rows,plan);
        Require(rows.Count==1 && row.Shipped==10 && row.Arrived==10 && row.Bought==10 &&
            stock[src*goods+g]==0 && stock[dst*goods+g]==before+10 && !state["trade"]["lots"].Any(),
            "Partial fallback must leave one history row, one purchase and ten same-week receipts");
    }

    static void CheckRegion(NativeWorld w,JArray reasons)
    {
        var ocean=w.State["continent"]["overseas"];
        int width=(int)w.State["dims"]["nGoods"];
        double[] Field(string key)=>w.Column<double>(ocean[key]);
        int cell=Enumerable.Range(0,Field("price").Length).First(i=>NativeTrade.BidPrice(w,i/width,i%width)>0);
        int region=cell/width,good=cell%width;
        Field("price")[cell]=2;
        Field("normalPurse")[region]=10;
        Field("purse")[region]=10;
        double bid=NativeTrade.BidPrice(w,region,good);
        Require(bid==2,"Fixture needs an active regional buyer");
        Field("inbound")[cell]=7;
        double sold=Field("wkSold")[cell];
        bool rejected=false;
        TradeRow Export(int n)=>new TradeRow {
            Key="export"+n,Nation=n,Good=good,Src=0,Dst=~region,Booked=3,Confirmed=3
        };
        try { NativeDispatch.CreditInbound(w,reasons,new JObject(),new[]{Export(0),Export(1)}); }
        catch(InvalidOperationException) { rejected=true; }
        Require(rejected && Field("purse")[region]==10 && Field("wkSold")[cell]==sold,
            "Two exporters each spent the same regional balance");
        rejected=false;
        try { NativeTrade.SellSpot(w,reasons,new JObject(),region,good,6,0,2); }
        catch(InvalidOperationException) { rejected=true; }
        Require(rejected && Field("purse")[region]==10 && Field("wkSold")[cell]==sold,
            "An unfunded spot sale changed the region");
        NativeTrade.SellSpot(w,reasons,new JObject(),region,good,4,0,2);
        Require(Field("purse")[region]==2 && Field("inbound")[cell]==7 && Field("wkSold")[cell]==sold+4,
            "Spot settlement consumed old cargo or charged the wrong purse");
        Field("purse")[region]=Math.Max(100*bid,Field("normalPurse")[region]);
        NativeTrade.SellTo(w,reasons,new JObject(),region,good,7,0);
        Require(Field("inbound")[cell]==0 && Field("wkSold")[cell]==sold+11,
            "Legacy overseas cargo was not consumed once");
    }
}
