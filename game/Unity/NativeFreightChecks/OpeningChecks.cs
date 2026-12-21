using System;
using Ledger.Simulation;
using Ledger.Simulation.Markets;

internal static class OpeningChecks
{
    internal static void Run()
    {
        foreach(int opening in new[]{0,3})
        {
            var book=new OrderBook(2);
            book.Reset(1,0,false);
            book.AddSell(Holder.Building,0,opening,sales:0);
            int eligible=book.SellCount;
            book.AddSell(Holder.Trader,0,10,sales:0);
            book.AddBuy(Holder.Trader,1,10,100,BuyerClass.Trader);
            book.ClearUniform(1,new PriceCurve(13),default);
            book.ProtectOpeningLots(eligible);
            if(!NativeFreightAudit.Equal(book.BuyerFill,opening) ||
               !NativeFreightAudit.Equal(book.SellerFill,opening) ||
               book.Sellers[eligible].Got!=0)
                throw new InvalidOperationException("Incoming lot re-exported");
        }
    }
}
