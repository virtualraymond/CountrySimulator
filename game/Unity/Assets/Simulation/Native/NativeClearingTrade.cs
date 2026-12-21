using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeClearing
    {
        internal static double SiteQuantity(double wanted,double cash,double credit,double committed,double bid) =>
            Math.Min(wanted,Math.Max(0,cash+credit-committed)/bid);

        static void CommitSiteDraws(NativeWorld w,JArray reasons,JObject scratch,OrderBook book)
        {
            foreach(var b in book.Buyers)
            {
                if(b.Type!=Holder.Site || !(b.Got>0))continue;
                var site=w.State["sites"][b.Id];
                if(StateFunded(w,site))continue;
                double amount=b.Got*book.Price-Scalar.Real(site["cash"]);
                if(amount>1e-9 && NativeFinance.Draw(w,reasons,scratch,b.Id,amount)+1e-9<amount)
                    throw new InvalidOperationException("Site credit changed during goods settlement");
            }
        }

        // Copy only posted rows. The collection buffer belongs to the next market.
        internal sealed class GoodsInput
        {
            readonly Buy[] buys;
            readonly Sell[] sells;
            readonly RationPolicy policy;
            readonly double basis,current,cap;
            readonly PriceCurve curve;
            readonly int state,item;
            internal OrderBook Result;
            internal List<int> Incoming,Outgoing;
            internal double Residual;
            (double shortage,double low,double high)? ration;

            internal GoodsInput(OrderBook book,RationPolicy rules,PriceCurve price,double value,double last,double ceiling)
            {
                buys=book.Buyers.ToArray();
                sells=book.Sellers.ToArray();
                state=book.State; item=book.Item;
                policy=rules; curve=price; basis=value; current=last; cap=ceiling;
            }

            void Remember(object context,OrderBook book,EconomicSystem law,double shortage,double low,double high)
                => ration=(shortage,low,high);

            internal void Report()
            {
                var note=ration;
                if(note.HasValue)
                    policy.OnRation?.Invoke(policy.ReportContext,Result,policy.Law,note.Value.shortage,note.Value.low,note.Value.high);
            }

            internal bool BudgetChanged(double[] budget)
            {
                int idx=0;
                foreach(var b in buys)
                {
                    if(b.Type!=Holder.Households)continue;
                    while(idx<Result.BuyCount && Result.Buyers[idx].Type!=Holder.Households)idx++;
                    if(idx==Result.BuyCount || Result.Buyers[idx].Id!=b.Id ||
                       Result.Buyers[idx].Quantity*Result.Buyers[idx].Bid!=budget[b.Id])return true;
                    idx++;
                }
                return false;
            }

            internal void Spend(double[] budget)
            {
                foreach(var b in Result.Buyers)
                    if(b.Type==Holder.Households)budget[b.Id]-=b.Got*Result.Price;
            }

            internal void Clear(IReadOnlyList<TradeRow> routes,double[] bids,double[] confirmed,double[] budget,double expected,NativeTraders.Orders traders=null)
            {
                var book=Result??=new OrderBook(Math.Max(buys.Length,sells.Length));
                book.Reset(state,item,false);
                SortedDictionary<int,double> lots=null;
                if(Incoming!=null)
                {
                    foreach(int k in Incoming)
                    {
                        if(!(confirmed[k]>0))continue;
                        lots??=new SortedDictionary<int,double>();
                        int nation=routes[k].Nation;
                        lots.TryGetValue(nation,out double q);
                        lots[nation]=q+confirmed[k];
                    }
                }
                // One ask per owner. The immutable opening rows still bound
                // exportable quantities after a receipt expands a shelf.
                foreach(var a in sells)
                {
                    double q=a.Quantity;
                    if(a.Type==Holder.Trader && lots!=null && lots.TryGetValue(a.Id,out double incoming))
                    {
                        q+=incoming;
                        lots.Remove(a.Id);
                    }
                    book.AddSell(a.Type,a.Id,q,a.Tag,a.Sales,a.Anchor,a.Trend,a.Output);
                }
                if(lots!=null)foreach(var lot in lots)
                {
                    if(!(lot.Value>0))continue;
                    int k=traders==null ? 0 : lot.Key*traders.Stride+state*traders.Goods+item;
                    double sales=NativeTraders.SalesHistory(traders?.Sold,k);
                    book.AddSell(Holder.Trader,lot.Key,lot.Value,-3,sales);
                }
                foreach(var b in buys)
                {
                    double q=b.Type==Holder.Trader?Math.Min(b.Quantity,bids[b.Tag]):b.Quantity;
                    if(b.Type==Holder.Households)
                    {
                        q=Math.Min(q,budget[b.Id]/expected);
                        if(q>0)book.AddBuy(b.Type,b.Id,q,budget[b.Id]/q,b.Class);
                        continue;
                    }
                    book.AddBuy(b.Type,b.Id,q,b.Bid,b.Class,b.Profession,b.Building,b.Tag,
                        b.Type==Holder.Trader?q:b.CurrentUse);
                }
                var preview=policy;
                ration=null;
                preview.OnRation=Remember;
                book.ClearUniform(basis,curve,preview,current,cap,openingOffers:lots==null?null:sells);
                if(lots!=null)book.ProtectOpeningLots(sells.Length,sells);
                Residual=0;
                for(int i=0;i<sells.Length;i++)
                {
                    var offer=book.Sellers[i];
                    Residual+=Math.Max(0,offer.Offered-(offer.Quantity-sells[i].Quantity)-offer.Got);
                }
                double scale=book.BuyerFill>0?book.SellerFill/book.BuyerFill:0;
                foreach(var b in book.Buyers)
                {
                    if(b.Type!=Holder.Trader || !(b.Got>0))continue;
                    if(!(book.Price<=b.Bid))throw new InvalidOperationException("Source award exceeds bid");
                    confirmed[b.Tag]+=b.Got*scale;
                }
            }
        }

        // A pre-paid waiting lot does not depend on a source auction. Only
        // domestic bids for new lots contribute arcs to the dependency graph.
        static double Paid(TradeRow r) => r.Src<0?0:Math.Max(0,r.Waiting-r.Unpaid);



        internal static List<int> Dependencies(GoodsInput[] cells,IReadOnlyList<TradeRow> rows,int goods,double[] bids,int[] sequence,int states)
        {
            var order=new List<int>();
            var color=new byte[cells.Length];
            var parent=new int[cells.Length];
            int cut=-1;
            void Visit(int i)
            {
                if(color[i]==2 || cut>=0)return;
                color[i]=1;
                if(cells[i].Incoming!=null)
                foreach(int k in cells[i].Incoming)
                {
                    var r=rows[k];
                    if(!(bids[k]>0))continue;
                    int source=r.Src*goods+r.Good;
                    if(color[source]==1)
                    {
                        void Consider(int edge)
                        {
                            var a=rows[edge];
                            if(a.Guaranteed>=0)return;
                            if(cut<0 || a.Margin<rows[cut].Margin ||
                                (a.Margin==rows[cut].Margin && string.CompareOrdinal(a.Key,rows[cut].Key)<0))cut=edge;
                        }
                        Consider(k);
                        for(int j=i;j!=source;)
                        {
                            int edge=parent[j];
                            Consider(edge);
                            j=rows[edge].Dst*goods+rows[edge].Good;
                        }
                        if(cut<0)throw new InvalidOperationException("Dependent guaranteed freight cycle");
                        return;
                    }
                    if(color[source]==0)
                    {
                        parent[source]=k;
                        Visit(source);
                        if(cut>=0)return;
                    }
                }
                color[i]=2;
                order.Add(i);
            }
            do
            {
                cut=-1;
                order.Clear();
                Array.Clear(color,0,color.Length);
                foreach(int g in sequence)
                for(int state=0;state<states && cut<0;state++)
                {
                    int i=state*goods+g;
                    if(cells[i]!=null && color[i]==0)Visit(i);
                }
                if(cut>=0)bids[cut]=0;
            } while(cut>=0);
            return order;
        }

        internal static void ValidateFreight(TradeRows rows,NativeTraders.FreightOrders freight,double[] confirmed)
        {
            var plan=freight.Reservations;
            static void Within(double amount,double limit,string resource)
            {
                if(!(amount>=0 && amount<=double.MaxValue && limit>=0 &&
                    (amount<=limit || NativeFreightAudit.Equal(amount,limit))))
                    throw new InvalidOperationException("Invalid final freight "+resource);
            }
            var spent=plan.Cash==null?null:new double[plan.Cash.Length];
            for(int k=0;k<rows.Count;k++)
            {
                double q=confirmed[k];
                Within(q,rows[k].Booked??0,"reservation");
                if(q>0 && spent!=null)spent[rows[k].Nation]+=q*plan.UnitCash[k];
            }
            if(spent!=null)for(int n=0;n<spent.Length;n++)
                if(spent[n]!=0)Within(spent[n],plan.Cash[n],"owner principal");
            Array.Clear(plan.Spare,0,freight.Width);
            for(int j=0;j<freight.Cells.Length;j++)
            {
                var list=freight.Cells[j];
                if(list==null)continue;
                int c=j%freight.Width;
                foreach(var o in list)plan.Spare[c]+=confirmed[o.Route]*o.Share*o.Units;
            }
            for(int c=0;c<freight.Width;c++)Within(plan.Spare[c],plan.Grant[c],"service grant");
        }

        static double[] FinalizeQuantities(NativeWorld w,JArray reasons,JObject scratch,TradeRows rows,
            int goods,GoodsInput[] cells,NativeTraders.Orders traders,NativeTraders.FreightOrders freight,
            int[] sequence,int states,NativeHouseholds.Orders households)
        {
            var bids=new double[rows.Count];
            var confirmed=new double[rows.Count];
            var caps=new double[rows.Count];
            var residual=new double[cells.Length];
            var active=Enumerable.Range(0,rows.Count).Where(k=>freight.Reservations.Desired[k]>0)
                .OrderBy(k=>rows[k].Key,StringComparer.Ordinal).ToArray();
            foreach(int k in active)
            {
                var r=rows[k];
                if(r.Dst>=0)(cells[r.Dst*goods+r.Good].Incoming??=new List<int>()).Add(k);
                if(r.Src>=0)(cells[r.Src*goods+r.Good].Outgoing??=new List<int>()).Add(k);
            }

            void PreviewAllocations(double[] previousBids,double[] previousFills)
            {
                foreach(int k in active)
                {
                    var r=rows[k];
                    double q=r.Booked??0;
                    confirmed[k]=r.Src<0?q:Math.Min(q,Paid(r));
                    bids[k]=q-confirmed[k];
                }
                var budget=(double[])households.Budget.Clone();
                foreach(int i in Dependencies(cells,rows,goods,bids,sequence,states))
                {
                    var cell=cells[i];
                    bool dirty=previousBids==null || cell.BudgetChanged(budget);
                    if(!dirty && cell.Outgoing!=null)
                        foreach(int k in cell.Outgoing)if(previousBids[k]!=bids[k])dirty=true;
                    if(!dirty && cell.Incoming!=null)
                        foreach(int k in cell.Incoming)if(previousFills[k]!=confirmed[k])dirty=true;
                    if(dirty)cell.Clear(rows,bids,confirmed,budget,households.Prices[i],traders);
                    else if(cell.Outgoing!=null)
                        foreach(int k in cell.Outgoing)if(bids[k]>0)confirmed[k]=previousFills[k];
                    cell.Spend(budget);
                    residual[i]=cell.Residual;
                }
                w.FreightAudit?.Preview(rows,freight,confirmed,previousBids!=null);
            }

            PreviewAllocations(null,null);
            foreach(int k in active)
            {
                var r=rows[k];
                double q=r.Booked??0;
                caps[k]=confirmed[k]<q && !NativeFreightAudit.Equal(confirmed[k],q)
                    ? confirmed[k] : freight.Reservations.Desired[k];
            }
            RedistributeFreight(w,rows,freight,caps);
            PreviewAllocations((double[])bids.Clone(),(double[])confirmed.Clone());
            ValidateFreight(rows,freight,confirmed);
            var nations=w.Column<int>(w.State["states"]["nation"]);
            for(int k=0;k<rows.Count;k++)
            {
                var r=rows[k];
                double q=confirmed[k];
                r.Confirmed=q;
                if(!(q>0) || r.Dst<0)continue;
                r.ReceiptCost=r.CostUnit;
                if(r.Src>=0)
                {
                    if(Paid(r)>0)r.ReceiptCost=-1;
                    else
                    {
                        double paidPrice=cells[r.Src*goods+r.Good].Result.Price;
                        r.ReceiptCost+=NativeTrade.Convert(w,paidPrice-r.SrcPrice,nations[r.Src],nations[r.Dst]);
                    }
                }
                int cell=r.Dst*goods+r.Good;
                int owner=r.Nation*traders.Stride+cell;
                var sellers=traders.Sellers[cell]??=new List<int>();
                int at=sellers.BinarySearch(owner);
                if(at<0)sellers.Insert(~at,owner);
            }
            NativeDispatch.CreditInbound(w,reasons,scratch,rows);
            return residual;
        }
    }
}
