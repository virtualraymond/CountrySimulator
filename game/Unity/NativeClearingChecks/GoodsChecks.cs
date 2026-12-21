using System;
using Newtonsoft.Json.Linq;
using System.Collections.Generic;
using Ledger.Simulation;
using Ledger.Simulation.Markets;
using Input = Ledger.Simulation.NativeClearing.GoodsInput;

internal static class GoodsChecks
{
    static void Equal(double actual,double expected)
    {
        if(!NativeFreightAudit.Equal(actual,expected))
            throw new InvalidOperationException($"Expected {expected}, got {actual}");
    }

    static Input Capture(OrderBook b) => new Input(b,new RationPolicy { Law=EconomicSystem.Market },
        new PriceCurve(13),1,1,double.PositiveInfinity);

    static void Stockout()
    {
        var w=new NativeWorld(new SaveEnvelope(JObject.Parse(@"{
          'format':'lon-save','saveVersion':1,'gameVersion':'test','seed':'1','tablesHash':null,
          'rng':{'seed':'1','streams':{}},'week':0,'inbox':[],
          'ids':{'states':['a'],'goods':['grain'],'nations':['n']},
          'state':{'week':0,'dims':{'nStates':1,'nGoods':1,'nNations':1},'trade':{'routes':[]}}
        }")));
        w.State["trade"]["held"]=w.AddColumn(new double[]{0});
        w.State["trade"]["soldAvg"]=w.AddColumn(new double[]{-1});
        NativeTraders.NoteSold(w,0,0,0,130);
        var book=new OrderBook(1);
        double expected=130;
        for(int week=0;week<13;week++)
        {
            if(week==6)w=new NativeWorld(w.Capture());
            var orders=new NativeTraders.Orders(w);
            book.Reset(0,0,false);
            NativeTraders.PostSells(orders,book,false);
            Equal(book.SellCount,0);
            Equal(orders.Sold[0],expected);
            NativeTraders.CommitHistory(orders,book);
            expected*=12d/13;
            Equal(orders.Sold[0],expected);
        }
        w.TradeValues(w.State["trade"]["held"])[0]=20;
        w=new NativeWorld(w.Capture());
        var restocked=new NativeTraders.Orders(w);
        NativeTraders.PostSells(restocked,book);
        Equal(book.SellCount,1);
        Equal(book.Sellers[0].Quantity,20);
        Equal(book.Sellers[0].Sales,expected);
        Equal(restocked.Sold[0],expected);
    }

    static void MixedPrice()
    {
        OrderBook Resolve(double sales,double request,double bid,double localBid,bool household,bool separate)
        {
            var b=new OrderBook(2);
            b.Reset(0,0,false);
            b.AddSell(Holder.Trader,0,1,-3,sales);
            b.AddBuy(household?Holder.Households:Holder.Building,0,5,localBid,
                household?BuyerClass.Household:BuyerClass.Building);
            b.AddBuy(Holder.Trader,2,request,bid,BuyerClass.Trader,tag:1);
            var input=Capture(b);
            input.Incoming=new List<int>{0};
            var confirmed=new double[]{10,0};
            input.Clear(new[]{new TradeRow { Nation=separate?1:0 }},new double[]{0,request},
                confirmed,new double[]{localBid*5},1);
            Equal(input.Result.SellerFill,input.Result.BuyerFill);
            return input.Result;
        }
        foreach(bool separate in new[]{false,true})
        foreach(bool household in new[]{false,true})
        foreach(double localBid in new[]{1.25,1.75})
        {
            var large=Resolve(0,100,1.75,localBid,household,separate);
            var small=Resolve(0,1,1.75,localBid,household,separate);
            Equal(large.Price,.25); Equal(large.Price,small.Price);
            Equal(large.Buyers[0].Got,5); Equal(large.Buyers[1].Got,1);
            Equal(large.Rationed,99);
            var plausible=Resolve(1,.8,1.4,localBid,household,separate);
            var control=Resolve(1,0,1.4,localBid,household,separate);
            Equal(plausible.Price,control.Price);
            Equal(plausible.Buyers[1].Got,0);
            Equal(plausible.Buyers[0].Got,5);
        }
        // A household can buy above its bid at reduced quantity. The price
        // calculation must read that schedule, not its full posted quantity.
        var elastic=Resolve(1,.8,1.4,1,true,false);
        Equal(elastic.Buyers[0].Got*elastic.Price,5);
        Equal(elastic.Buyers[1].Got,0);
        Equal(elastic.Price,Resolve(1,0,1.4,1,true,false).Price);
    }

    internal static void Run()
    {
        MixedPrice();
        Stockout();
        // A high export bid cannot consume an imported lot. Its refusal
        // leaves the complete offer available to the local building.
        foreach(int opening in new[]{0,3})
        {
            var market=new OrderBook(3);
            market.Reset(0,0,false);
            market.AddSell(Holder.Building,0,opening,sales:0);
            market.AddBuy(Holder.Trader,1,10,30,BuyerClass.Trader,tag:1);
            market.AddBuy(Holder.Building,2,10,20,BuyerClass.Building);
            var input=Capture(market);
            input.Incoming=new List<int>{0};
            var awards=new double[]{10,0};
            input.Clear(new[]{new TradeRow { Nation=0 }},new double[]{0,10},awards,Array.Empty<double>(),1);
            Equal(awards[1],opening);
            Equal(input.Result.Buyers[1].Got,10);
            Equal(input.Result.SoldTotal,10+opening);
            Equal(input.Result.SellerFill,input.Result.BuyerFill);
            Equal(input.Result.Rationed,10-opening);
            Equal(input.Result.ShelfLeft,0);
        }
        foreach(int a in new[]{0,2})
        foreach(int local in new[]{0,6,10})
        {
            int b=1,c=2-a;
            var routes=new[]{
                new TradeRow { Key="ab",Src=a,Dst=b,Good=0,Nation=0,Guaranteed=-1 },
                new TradeRow { Key="bc",Src=b,Dst=c,Good=0,Nation=0,Guaranteed=-1 }
            };
            var cells=new Input[3];
            var book=new OrderBook(2);
            book.Reset(a,0,false);
            book.AddSell(Holder.Building,0,10,sales:0);
            book.AddBuy(Holder.Trader,0,10,10,BuyerClass.Trader,tag:0);
            cells[a]=Capture(book);
            book.Reset(b,0,false);
            if(local>0)book.AddBuy(Holder.Households,0,local,10,BuyerClass.Household);
            else book.AddBuy(Holder.Trader,0,10,10,BuyerClass.Trader,tag:1);
            cells[b]=Capture(book);
            cells[b].Incoming=new List<int>{0};
            book.Reset(c,0,false);
            cells[c]=Capture(book);
            cells[c].Incoming=new List<int>{1};
            var bids=new double[]{10,local==0?10:0};
            var confirmed=new double[2];
            var budget=new double[]{100};
            foreach(int i in NativeClearing.Dependencies(cells,routes,1,bids,new[]{0},3))
            {
                cells[i].Clear(routes,bids,confirmed,budget,1);
                cells[i].Spend(budget);
            }
            Equal(confirmed[0],10);
            Equal(confirmed[1],0);
            Equal(cells[b].Result.SoldTotal,local);
            Equal(cells[b].Result.ShelfLeft,10-local);
            Equal(budget[0],100-local*cells[b].Result.Price);
        }
        foreach(int first in new[]{0,1})
        {
            var book=new OrderBook(2);
            book.Reset(0,0,false);
            book.AddSell(Holder.Building,0,10,sales:0);
            foreach(int k in new[]{first,1-first})book.AddBuy(Holder.Trader,k,8,10,BuyerClass.Trader,tag:k);
            var fills=new double[2];
            Capture(book).Clear(Array.Empty<TradeRow>(),new double[]{8,8},fills,Array.Empty<double>(),1);
            Equal(fills[0],5); Equal(fills[1],5);
        }
        // At 1.4 the seller withholds more than the three opening units.
        // At the legal ceiling all three are released, never the 100 imports.
        foreach(var (bid,expected) in new[]{(1.4,0d),(1.75,3d),(10d,3d)})
        {
            var history=new NativeWorld.TradeColumn(1,-1);
            Equal(NativeTraders.SalesHistory(history,0),0);
            history[0]=1;
            var shelf=new OrderBook(2);
            shelf.Reset(0,0,false);
            shelf.AddSell(Holder.Trader,0,3,-3,NativeTraders.SalesHistory(history,0),output:500);
            shelf.AddBuy(Holder.Trader,1,8,bid,BuyerClass.Trader,tag:1);
            var flood=Capture(shelf);
            flood.Incoming=new List<int>{0};
            var lots=new double[]{100,0};
            flood.Clear(new[]{new TradeRow { Nation=0 }},new double[]{0,8},lots,Array.Empty<double>(),1);
            Equal(flood.Result.SellCount,1);
            Equal(flood.Result.Sellers[0].Quantity,103);
            Equal(flood.Result.Sellers[0].Sales,1);
            Equal(lots[1],expected);
            Equal(flood.Result.SellerFill,expected);
            Equal(history[0],1);
        }
        Equal(NativeClearing.SiteQuantity(10,3,7,4,2),3);
        Equal(NativeClearing.SiteQuantity(10,3,0,4,2),0);
    }
}
