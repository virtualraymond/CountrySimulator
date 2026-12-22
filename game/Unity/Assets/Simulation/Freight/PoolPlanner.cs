using System;
using System.Collections.Generic;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Plans one week of merchant orders. States of one block share a price, the
    // auction runs between blocks, and each order names two states.
    internal sealed class PoolPlanner
    {
        const double SeaPace=.25;
        const int Suppliers=8;

        // One good's reusable arrays.
        sealed class Worker
        {
            internal double[] Want,Give,Prices,Imports,Exports,Worth;
            internal int[] Sellers,Buyers;                 // cursors per block
            internal TradeModel.Cell[] Cells;              // blocks, then regions
            internal TradeModel.Route[] Routes=new TradeModel.Route[1024];
            internal double[] Cost=new double[Suppliers];
            internal int[] From=new int[Suppliers];
            internal double[] Factor=new double[Suppliers],Plain=new double[Suppliers];
            internal readonly Dictionary<int,(double,double)> Terms=new Dictionary<int,(double,double)>();
            internal List<Shipment> Buffer;
            internal readonly List<Shipment> Guaranteed=new List<Shipment>();
            internal void Fit(int states,int blocks,int regions)
            {
                if(Want==null || Want.Length!=states)
                {
                    Want=new double[states]; Give=new double[states]; Worth=new double[states];
                }
                if(Prices==null || Prices.Length!=blocks+regions)
                {
                    Prices=new double[blocks+regions]; Imports=new double[blocks+regions]; Exports=new double[blocks+regions];
                    Sellers=new int[blocks+regions]; Buyers=new int[blocks+regions];
                    Cells=new TradeModel.Cell[blocks+regions];
                }
            }
        }
        [ThreadStatic] static Worker local;

        // Kept on the world between weeks.
        internal sealed class Buffers
        {
            internal TradeModel.Cell[] Cells;
            internal List<Shipment>[] Found;
            internal readonly TradeModel.Values Values=new TradeModel.Values();
            internal double[] Position,Limits,Basis,Bids;
            internal bool[] Leaving,Arriving,Over;
            internal double[] Want,Needed,Key;
            internal int[] Rest;
            internal double[] Owed;
            internal List<(int Id,double Levels)>[] Rail,Port;
        }

        readonly NativeWorld w;
        readonly GameTables tables;
        readonly int G,S,N,R;
        Infrastructure infra;
        TradeBlocks blocks;
        RouteCosts.Book book;
        RouteCosts costs;
        RouteUnits graph;
        Tariffs.Policy policy;
        PriceCurve[] curves;
        Buffers buffers;
        TradeModel.Cell[] data;
        double[] sales,own,waits,seaFlow,seaOffer,seaPrice,seaBuy,seaSlope;
        sbyte[] side;

        double[] A(JToken marker) => w.Column<double>(marker);

        PoolPlanner(NativeWorld world)
        {
            w=world; tables=NativeData.Tables(w.Data);
            var dims=w.State["dims"];
            G=Scalar.Integer(dims["nGoods"]); S=Scalar.Integer(dims["nStates"]); N=Scalar.Integer(dims["nNations"]);
            R=tables.Has("overseas_regions") ? tables["overseas_regions"].Count : 0;
        }

        // Goods an old campaign left waiting on a route go to their merchant
        // where they are.
        internal static void Retire(NativeWorld w)
        {
            var dims=w.State["dims"];
            int goods=Scalar.Integer(dims["nGoods"]), states=Scalar.Integer(dims["nStates"]);
            NativeWorld.TradeColumn held=null;
            foreach(TradeRow r in TradeRows.Get(w))
            {
                if(r.Src<0 || !(r.Waiting>0))continue;
                held??=w.TradeValues(w.State["trade"]["held"]);
                held[r.Nation*states*goods+r.Src*goods+r.Good]+=r.Waiting;
                r.Waiting=0; r.Unpaid=0; r.Order=0;
            }
        }

        internal static void Run(NativeWorld w,JArray reasons,JObject scratch)
        {
            var p=new PoolPlanner(w);
            p.Plan(reasons,scratch);
        }

        void Plan(JArray reasons,JObject scratch)
        {
            var trade=w.State["trade"];
            foreach(string field in new[]{"tariffWeek","subsidyWeek","dutyImp","dutyExp"})
                if(w.State["nations"][field] is JObject marker)
                {
                    var column=w.Column(marker);
                    Array.Clear(column,0,column.Length);
                }
            if(w.State["flows"]?["roadTolls"] is JObject tolls)
            {
                var column=w.Column(tolls);
                Array.Clear(column,0,column.Length);
            }
            infra=Infrastructure.Read(w);
            blocks=TradeBlocks.For(w);
            blocks.Overseas(tables);
            book=NativeRoutes.Book(w);
            graph=RouteUnits.For(tables);
            costs=new RouteCosts(tables,graph,book);
            policy=(trade["overrides"] as JArray)?.Count>0 || (trade["exceptions"] as JArray)?.Count>0 ?
                new Tariffs.Policy(tables,trade["overrides"],trade["exceptions"]) : null;
            curves=FlowPlanning.Prices(tables);
            var last=ShipmentList.Get(w);
            buffers=w.PoolBuffers??=new Buffers();
            LoadSea();
            LoadCells(scratch);
            // Guaranteed cargo asks again for what came last week and what still lacked.
            var basis=Cells(ref buffers.Basis,S*G);
            for(int i=0;i<last.Count;i++)
            {
                ref var r=ref last.Rows[i];
                if(r.Guarantor>=0 && r.Dst>=0)basis[r.Dst*G+r.Good]+=r.Bought;
            }
            var values=buffers.Values;
            if(values.Parity==null || values.Parity.Length!=S*G){values.Parity=new double[S*G];values.Worth=new double[S*G];}
            Array.Fill(values.Parity,double.PositiveInfinity);
            Array.Copy(A(w.State["markets"]["pe"]),values.Worth,S*G);
            scratch.RemoveAnnotations<TradeModel.Values>();
            scratch.AddAnnotation(values);
            if(buffers.Found==null || buffers.Found.Length!=G)
            {
                buffers.Found=new List<Shipment>[G];
                for(int g=0;g<G;g++)buffers.Found[g]=new List<Shipment>();
            }
            int workers=Math.Min(16,Math.Max(1,Environment.ProcessorCount));
            var options=new System.Threading.Tasks.ParallelOptions { MaxDegreeOfParallelism=workers };
            System.Threading.Tasks.Parallel.For(0,G,options,g=>PlanGood(g,local??=new Worker()));
            var list=Join(last);
            Fund(list,reasons);
            BookSpace(list);
            list.Chain(G);
            list.Save(w);
        }

        static T[] Cells<T>(ref T[] buffer,int length)
        {
            if(buffer==null || buffer.Length!=length)buffer=new T[length];
            else Array.Clear(buffer,0,length);
            return buffer;
        }

        // Overseas regions keep their recent flow with all states, which the
        // old routes used to carry.
        void LoadSea()
        {
            var o=w.State["continent"]?["overseas"] as JObject;
            side=o==null || R==0 ? null : w.Column<sbyte>(o["side"]);
            var row=ShipmentList.Row(w);
            if(row["sea"] is JObject marker && w.Column(marker) is double[] saved && saved.Length==R*G)seaFlow=saved;
            else { seaFlow=new double[R*G]; row["sea"]=w.AddColumn(seaFlow); }
            if(side==null)return;
            seaPrice=Cells(ref seaPrice,R*G); seaSlope=Cells(ref seaSlope,R*G);
            var normal=A(o["normal"]); var price=A(o["price"]);
            var bullion=w.State["continent"]?["bullion"];
            double gold=Scalar.OptionalReal(bullion?["goldStock"])??0,start=Scalar.OptionalReal(bullion?["goldStock0"])??0;
            double growth=gold>0 && start>0 ? gold/start : 1;
            double[] shipped=null;
            for(int i=0;i<R*G;i++)
            {
                if(side[i]==-1)
                {
                    seaPrice[i]=price[i];
                    seaSlope[i]=normal[i]>0 ? price[i]*.3*52/normal[i] : 0;
                }
                else if(side[i]==1)
                {
                    int region=i/G;
                    shipped??=A(o["shipped"]);
                    double total=0;
                    for(int h=0;h<52;h++)total+=shipped[i*52+h];
                    double purse=Overseas.PurseFactor(A(o["purse"])[region],A(o["normalPurse"])[region]*growth);
                    double bid=purse==0 ? 0 : A(o["ref"])[i]*A(o["cycle"])[i]*
                        Overseas.DepthFactor(total+Math.Max(0,A(o["inbound"])[i]),normal[i])*purse;
                    seaSlope[i]=normal[i]>0 ? bid*.3*52/normal[i] : 0;
                    seaPrice[i]=NativeRoutes.PlanBid(w,region,i%G);
                }
            }
        }

        // One cell per state and good.
        void LoadCells(JObject scratch)
        {
            var trade=w.State["trade"]; var markets=w.State["markets"];
            var inventory=scratch["inventory"];
            data=Cells(ref buffers.Cells,S*G);
            var bases=A(markets["base"]); var price=A(markets["pe"]);
            sales=A(markets["flowAvg"]);
            var exports=markets["exportAvg"] is JObject x ? A(x) : null;
            own=A(inventory["own"]);
            var idle=inventory["idle"] is JObject y ? A(y) : null;
            var cover=ImportNeeds.Cover(tables);
            var stock=A(inventory["merchants"]);
            var shelf=A(inventory["shelf"]);
            var withheld=inventory["withheld"] is JObject z ? A(z) : null;
            waits=markets["localWait"] is JObject wait ? A(wait) : null;
            var position=Cells(ref buffers.Position,S*G);
            var leaving=Cells(ref buffers.Leaving,S*G);
            var arriving=Cells(ref buffers.Arriving,S*G);
            void Moving(int src,int dst,int good)
            {
                if(src>=0 && dst>=0 && blocks.Of[src]==blocks.Of[dst])return;
                if(src>=0)leaving[src*G+good]=true;
                if(dst>=0)arriving[dst*G+good]=true;
            }
            foreach(var lot in trade["lots"])
            {
                int dst=Scalar.Integer(lot["dst"]),src=Scalar.OptionalInteger(lot["src"])??-1,good=Scalar.Integer(lot["good"]);
                if(dst>=0)position[dst*G+good]+=Scalar.OptionalReal(lot["qty"])??0;
                Moving(src,dst,good);
            }
            if(w.Dispatched!=null)foreach(var lot in w.Dispatched)
            {
                if(lot.Destination>=0)position[lot.Destination*G+lot.Good]+=lot.Quantity;
                Moving(lot.Source,lot.Destination,lot.Good);
            }
            var limits=PriceLimits();
            for(int i=0;i<S*G;i++)
            {
                ref var c=ref data[i];
                c.Id=i;
                double made=Math.Max(0,own[i]),open=exports?[i]??0;
                c.Cap=limits==null || !(limits[i]>0) ? double.PositiveInfinity : limits[i];
                c.Base=bases[i]; c.Cover=cover[i%G]; c.Price=Math.Min(price[i],c.Cap);
                c.Sales=Math.Max(0,sales[i]); c.Local=Math.Max(0,sales[i]-open);
                c.Output=made;
                if(idle!=null)c.Idle=TradeModel.Ready(made,idle[i]);
                c.Held=stock[i];
                c.Stock=Math.Max(0,shelf[i]-c.Held);
                if(withheld!=null)c.Withheld=Math.Min(c.Stock,withheld[i]);
                c.Position=c.Held+position[i];
                c.Arriving=arriving[i]; c.Leaving=leaving[i];
            }
        }

        double[] PriceLimits()
        {
            if(!(w.State["politics"]?["priceCap"] is JArray caps) || caps.Count==0)return null;
            int week=Scalar.Integer(w.State["week"]);
            double[] limits=null;
            foreach(var r in caps)
            {
                if(Scalar.Integer(r["until"])<=week)continue;
                int state=Scalar.Integer(r["state"]),good=Scalar.Integer(r["good"]);
                if((uint)state>=(uint)S || (uint)good>=(uint)G)continue;
                limits??=new double[S*G];
                double cap=Scalar.Real(r["price"]);
                int i=state*G+good;
                limits[i]=limits[i]>0 ? Math.Min(limits[i],cap) : cap;
            }
            return limits;
        }

        double Bulk(int g) => graph.BulkAt(g);

        // The price where supply plus imports meets demand plus exports. Where a
        // whole range of prices clears, the highest is taken: at the lowest, a
        // surplus state with any local sales would never be an exporter.
        double Level(int b,int g,double imports,double exports,Worker x)
        {
            int from=blocks.Start[b],to=blocks.Start[b+1];
            double weight=0,bases=0,plain=0;
            for(int i=from;i<to;i++)
            {
                ref var c=ref data[blocks.States[i]*G+g];
                c.Replace=0; c.Parity=double.PositiveInfinity;
                weight+=c.Sales; bases+=c.Base*c.Sales; plain+=c.Base;
            }
            double middle=weight>0 ? bases/weight : plain/(to-from);
            double lo=middle*PriceCurve.Floor,hi=middle*PriceCurve.Ceiling;
            double bulk=Bulk(g);
            for(int step=0;step<24;step++)
            {
                double mid=(lo+hi)/2;
                At(mid,out double supply,out double demand);
                if(supply+imports-demand-exports>1e-9)hi=mid;
                else lo=mid;
            }
            double price=(lo+hi)/2;
            At(price,out double give,out double want);
            if(price>middle*PriceCurve.Ceiling*(1-1e-5))
            {
                price=middle*PriceCurve.Ceiling;
                At(price,out give,out want);
                double have=Math.Max(0,give+imports-exports);
                // Short at the ceiling: every buyer gets the same share.
                if(want>have)
                    for(int i=from;i<to;i++)x.Want[blocks.States[i]]*=have/want;
            }
            return price;

            void At(double p,out double supply,out double demand)
            {
                supply=demand=0;
                for(int i=from;i<to;i++)
                {
                    int s=blocks.States[i];
                    ref var c=ref data[s*G+g];
                    double fee=bulk*infra.Half[s];
                    double net=TradeModel.Size(c,curves[g],Math.Min(p+fee,c.Cap),1)-TradeModel.Release(c,curves[g],(p-fee)/(1+RouteCosts.MinimumMargin));
                    x.Want[s]=Math.Max(0,net); x.Give[s]=Math.Max(0,-net);
                    supply+=x.Give[s]; demand+=x.Want[s];
                }
            }
        }

        // The block as one market for the auction.
        void Pool(int b,int g,double price,ref TradeModel.Cell cell)
        {
            cell=default;
            cell.Id=b;
            double weight=0,plain=0,basis=0,cover=0,cap=0,plainBase=0,plainCover=0,plainCap=0;
            bool limited=false;
            for(int i=blocks.Start[b];i<blocks.Start[b+1];i++)
            {
                ref var c=ref data[blocks.States[i]*G+g];
                cell.Sales+=c.Sales; cell.Local+=c.Local; cell.Output+=c.Output; cell.Idle+=c.Idle;
                cell.Stock+=c.Stock; cell.Held+=c.Held; cell.Withheld+=c.Withheld; cell.Position+=c.Position;
                cell.Arriving|=c.Arriving; cell.Leaving|=c.Leaving;
                weight+=c.Sales; basis+=c.Base*c.Sales; cover+=c.Cover*c.Sales;
                plain++; plainBase+=c.Base; plainCover+=c.Cover;
                // A limit on some states weighs in like any price; nobody bids above the ceiling.
                double limit=Math.Min(c.Cap,c.Base*PriceCurve.Ceiling);
                cap+=limit*c.Sales; plainCap+=limit; limited|=c.Cap<double.PositiveInfinity;
            }
            cell.Base=weight>0 ? basis/weight : plainBase/plain;
            cell.Cover=weight>0 ? cover/weight : plainCover/plain;
            cell.Cap=!limited ? double.PositiveInfinity : weight>0 ? cap/weight : plainCap/plain;
            cell.Price=price; cell.Parity=double.PositiveInfinity;
        }

        string Block(int src,int dst,int state,int good) => policy?.Block(src,dst,state,good);

        // What one unit at the source costs once landed: factor times its price,
        // plus the fees at both ends.
        (double Factor,double Border,double Tariff,double Subsidy,double ExpTariff,double ImpSub) Terms(int from,int to,int g,double margin)
        {
            if(from==to)return (1+margin,1,0,0,0,0);
            var d=Duties(costs,book,G,from,to,g);
            var parts=Tariffs.LandedInto(1,0,0,Tariffs.FxRate(book.Par,from,to),d.Tariff,d.Subsidy,margin,d.ExpTariff,d.ImpSub);
            return (parts.landed,parts.border,d.Tariff,d.Subsidy,d.ExpTariff,d.ImpSub);
        }
        // Duty and subvention rates between two owners.
        internal static (double Tariff,double Subsidy,double ExpTariff,double ImpSub) Duties(RouteCosts costs,RouteCosts.Book book,
            int goods,int from,int to,int g)
        {
            if(from==to)return (0,0,0,0);
            int Law(int n) => n<0 || book.Law==null ? 0 : book.Law[n];
            int Level(int n,sbyte[] levels) => n<0 ? 0 : levels!=null ? levels[n*goods+g] : Law(n)==0 ? 0 : 1;
            int exports=Level(from,book.ExportLevel), imports=Level(to,book.ImportLevel);
            return (Math.Max(0,costs.ImportTariff(to,from,g)),Tariffs.SubsidyRate(from,exports),
                Tariffs.ExportTariffRate(from,Law(from),exports),Tariffs.ImportSubventionRate(to,Law(to),imports));
        }
        // The auction's factor, and the same without export subsidy and import
        // subvention. A negative factor is an embargo.
        (double Factor,double Plain) Factors(int from,int to,int g,Worker x)
        {
            if(from==to)return (1,1);
            int key=(from+1)*(N+1)+to+1;
            if(x.Terms.TryGetValue(key,out var found))return found;
            var terms=Terms(from,to,g,0);
            var unaided=Tariffs.LandedInto(1,0,0,Tariffs.FxRate(book.Par,from,to),terms.Tariff,0,0,terms.ExpTariff,0);
            found=(terms.Factor,unaided.landed);
            if(from>=0 && to>=0 && costs.ImportTariff(to,from,g)<0)found=(double.PositiveInfinity,double.PositiveInfinity);
            return x.Terms[key]=found;
        }
        int Law(int n) => n<0 || book.Law==null ? 0 : book.Law[n];

        // Block routes for the auction: the cheapest suppliers of each importer.
        int Pairs(int g,Worker x)
        {
            int B=blocks.Count,n=0;
            ref readonly var curve=ref curves[g];
            for(int d=0;d<B+R;d++)
            {
                int region=d-B;
                if(region>=0 && (side==null || side[region*G+g]!=1 || !(seaPrice[region*G+g]>0)))continue;
                // A region has no size until prices move, so it is not filtered.
                if(region<0 && !(TradeModel.Size(x.Cells[d],curve,x.Cells[d].Base*PriceCurve.Floor,1)>0))continue;
                int to=region<0 ? blocks.Nation[d] : Tariffs.Gold;
                if(region<0 && to<0)continue;
                double top=region<0 ? x.Cells[d].Base*PriceCurve.Ceiling : double.PositiveInfinity;
                int count=0;
                for(int a=0;a<B+R;a++)
                {
                    int source=a-B;
                    if(a==d || source>=0 && (region>=0 || side==null || side[source*G+g]!=-1))continue;
                    int from=source<0 ? blocks.Nation[a] : Tariffs.Gold;
                    if(source<0)
                    {
                        if(from<0 || !(TradeModel.Release(x.Cells[a],curve,x.Cells[a].Base*PriceCurve.Ceiling)>0))continue;
                        if(region<0 ? !blocks.Reach(a,d) : blocks.WeeksOverseas(a,region)<0)continue;
                    }
                    else if(blocks.WeeksOverseas(d,source)<0)continue;
                    if(Block(from,to,-1,g)!=null)continue;
                    var (factor,unaided)=Factors(from,to,g,x);
                    double landed=factor*x.Cells[a].Price;
                    if(!(landed<top))continue;
                    int at=count;
                    while(at>0 && x.Cost[at-1]>landed)at--;
                    if(at>=Suppliers)continue;
                    for(int k=Math.Min(count,Suppliers-1);k>at;k--)
                    { x.Cost[k]=x.Cost[k-1]; x.From[k]=x.From[k-1]; x.Factor[k]=x.Factor[k-1]; x.Plain[k]=x.Plain[k-1]; }
                    x.Cost[at]=landed; x.From[at]=a; x.Factor[at]=factor; x.Plain[at]=unaided;
                    if(count<Suppliers)count++;
                }
                for(int k=0;k<count;k++)
                {
                    if(n==x.Routes.Length)Array.Resize(ref x.Routes,n*2);
                    int a=x.From[k];
                    int lag=a>=B ? blocks.WeeksOverseas(d,a-B) : region>=0 ? blocks.WeeksOverseas(a,region) : blocks.Weeks(a,d);
                    x.Routes[n++]=new TradeModel.Route { Src=a,Dst=d,Lag=lag,Factor=x.Factor[k],PlainFactor=x.Plain[k],
                        Room=double.PositiveInfinity,Reach=double.PositiveInfinity };
                }
            }
            return n;
        }

        // The first seller from i on that has goods and no state ban for this buyer.
        int Seller(int i,int a,int b,int g,Worker x)
        {
            if(policy==null || b>=blocks.Count && a==b)return i;
            int to=b<blocks.Count ? blocks.Nation[b] : Tariffs.Gold;
            while(i<blocks.Start[a+1] && (x.Give[blocks.States[i]]<FlowPlanning.Minimum ||
                Block(blocks.Nation[a],to,blocks.States[i],g)!=null))i++;
            return i;
        }

        // Ship from the sellers of a to the buyers of b. Both cursors only move
        // forward. a or b beyond the blocks is an overseas region.
        double Match(int a,int b,int g,double q,int guarantor,Worker x)
        {
            int B=blocks.Count;
            double moved=0;
            while(q>=FlowPlanning.Minimum)
            {
                int src,dst;
                double give=double.PositiveInfinity,want=double.PositiveInfinity;
                if(a<B)
                {
                    int i=x.Sellers[a];
                    while(i<blocks.Start[a+1] && x.Give[blocks.States[i]]<FlowPlanning.Minimum)x.Sellers[a]=++i;
                    // A banned seller is passed over for this buyer only.
                    i=Seller(i,a,b,g,x);
                    if(i>=blocks.Start[a+1])break;
                    src=blocks.States[i]; give=x.Give[src];
                }
                else src=~(a-B);
                if(b<B)
                {
                    int i=x.Buyers[b];
                    if(i>=blocks.Start[b+1])break;
                    dst=blocks.States[i]; want=x.Want[dst];
                    if(want<FlowPlanning.Minimum){x.Buyers[b]=i+1;continue;}
                }
                else dst=~(b-B);
                double amount=Math.Min(q,Math.Min(give,want));
                Add(g,src,dst,amount,a,b,guarantor,x);
                if(src>=0)x.Give[src]-=amount;
                if(dst>=0)x.Want[dst]-=amount;
                q-=amount; moved+=amount;
            }
            return moved;
        }

        void Add(int g,int src,int dst,double q,int a,int b,int guarantor,Worker x)
        {
            int B=blocks.Count;
            int from=src>=0 ? blocks.Nation[a] : Tariffs.Gold, to=dst>=0 ? blocks.Nation[b] : Tariffs.Gold;
            var terms=Terms(from,to,g,RouteCosts.MinimumMargin);
            double price=src>=0 ? data[src*G+g].Price : seaPrice[(~src)*G+g];
            double bulk=Bulk(g);
            double outFee=src>=0 ? infra.Half[src] : 0, inFee=dst>=0 ? infra.Half[dst] : 0;
            double fx=Tariffs.FxRate(book.Par,from,to);
            var parts=from==to ? (border:price+bulk*outFee,duty:0d,sub:0d,margin:RouteCosts.MinimumMargin*price,
                    landed:price+bulk*(outFee+inFee)+RouteCosts.MinimumMargin*price) :
                Tariffs.LandedInto(price,bulk*outFee,bulk*inFee,fx,terms.Tariff,terms.Subsidy,RouteCosts.MinimumMargin,
                    terms.ExpTariff,terms.ImpSub);
            double conv=terms.Factor;
            x.Buffer.Add(new Shipment { Src=src,Dst=dst,Good=g,Nation=dst>=0 ? to : from,Guarantor=guarantor,
                Lag=a>=B ? blocks.WeeksOverseas(b,a-B) : b>=B ? blocks.WeeksOverseas(a,b-B) : blocks.Weeks(a,b),
                Order=q,SrcPrice=price,Border=parts.border,Conv=conv,Fixed=parts.landed-conv*price,
                HalfOut=outFee,HalfIn=inFee,Tariff=terms.Tariff,Subsidy=terms.Subsidy,ExpTariff=terms.ExpTariff,
                ImpSub=terms.ImpSub,CostUnit=parts.landed-parts.margin });
        }

        void PlanGood(int g,Worker x)
        {
            x.Buffer=buffers.Found[g];
            x.Buffer.Clear();
            if(graph.ClassAt(g)==RouteUnits.Local)return;
            int B=blocks.Count;
            x.Fit(S,B,R);
            x.Terms.Clear();
            ref readonly var curve=ref curves[g];
            // Nothing to do when no market would buy at its lowest price.
            bool any=false;
            for(int s=0;s<S && !any;s++)
            {
                ref var c=ref data[s*G+g];
                c.Replace=0; c.Parity=double.PositiveInfinity;
                any=TradeModel.Size(c,curve,c.Base*PriceCurve.Floor,1)>0;
            }
            for(int r=0;r<R && !any;r++)any=side!=null && side[r*G+g]==1;
            if(!any){ Decay(g,x); return; }
            Array.Clear(x.Imports,0,x.Imports.Length); Array.Clear(x.Exports,0,x.Exports.Length);
            for(int b=0;b<B;b++){x.Sellers[b]=x.Buyers[b]=blocks.Start[b];}
            var guaranteed=x.Guaranteed;
            guaranteed.Clear();
            // Guaranteed food first, from the guarantor's own blocks.
            if(policy!=null)Guaranteed(g,x);
            for(int b=0;b<B;b++)x.Prices[b]=Level(b,g,x.Imports[b],x.Exports[b],x);
            for(int b=0;b<B;b++)Pool(b,g,x.Prices[b],ref x.Cells[b]);
            foreach(var s in guaranteed)
            {
                if(s.Src<0 || s.Dst<0 || blocks.Of[s.Src]==blocks.Of[s.Dst])continue;
                x.Cells[blocks.Of[s.Src]].Leaving=true; x.Cells[blocks.Of[s.Dst]].Arriving=true;
            }
            for(int r=0;r<R;r++)
            {
                ref var c=ref x.Cells[B+r];
                c=default; c.Id=B+r;
                c.Base=double.MaxValue/4; c.Parity=c.Cap=double.PositiveInfinity;
                int i=r*G+g;
                if(side==null || side[i]==0)continue;
                c.Sea=side[i]==-1 ? 1 : -1;
                c.Price=c.Replace=seaPrice[i]; c.Slope=seaSlope[i]; c.Flow=seaFlow[i];
            }
            int n=Pairs(g,x);
            if(n>0)TradeModel.Book(x.Cells,x.Routes,0,n,curve,TradeModel.Local);
            for(int i=0;i<n;i++)
            {
                ref var r=ref x.Routes[i];
                if(!(r.Order>=FlowPlanning.Minimum))continue;
                x.Exports[r.Src]+=r.Order; x.Imports[r.Dst]+=r.Order;
            }
            for(int b=0;b<B;b++)Level(b,g,x.Imports[b],x.Exports[b],x);
            // Guaranteed cargo already holds part of what was wanted and offered.
            foreach(var s in guaranteed)
            {
                if(s.Src>=0)x.Give[s.Src]=Math.Max(0,x.Give[s.Src]-s.Order);
                if(s.Dst>=0)x.Want[s.Dst]=Math.Max(0,x.Want[s.Dst]-s.Order);
            }
            for(int b=0;b<B;b++)
            {
                x.Sellers[b]=x.Buyers[b]=blocks.Start[b];
                if(blocks.Nation[b]>=0)Match(b,b,g,double.MaxValue,-1,x);
            }
            for(int i=0;i<n;i++)
            {
                ref var r=ref x.Routes[i];
                if(r.Order>=FlowPlanning.Minimum)Match(r.Src,r.Dst,g,r.Order,-1,x);
            }
            Value(g,x);
            Decay(g,x);
        }

        void Guaranteed(int g,Worker x)
        {
            int B=blocks.Count;
            for(int dst=0;dst<S;dst++)
            {
                int nation=policy.Guarantee(dst,g);
                if(nation<0 || blocks.Nation[blocks.Of[dst]]<0)continue;
                int i=dst*G+g;
                double q=buffers.Basis[i]+(waits==null ? 0 : waits[i]);
                int home=blocks.Of[dst];
                for(int a=0;a<B && q>=FlowPlanning.Minimum;a++)
                {
                    if(blocks.Nation[a]!=nation || !blocks.Reach(a,home) ||
                        Block(nation,blocks.Nation[home],-1,g)!=null)continue;
                    Level(a,g,x.Imports[a],x.Exports[a],x);
                    for(int k=blocks.Start[a];k<blocks.Start[a+1] && q>=FlowPlanning.Minimum;k++)
                    {
                        int src=blocks.States[k];
                        double give=x.Give[src];
                        foreach(var s in x.Guaranteed)if(s.Src==src)give-=s.Order;
                        if(src==dst || give<FlowPlanning.Minimum || Block(nation,blocks.Nation[home],src,g)!=null)continue;
                        double amount=Math.Min(q,give);
                        Add(g,src,dst,amount,a,home,nation,x);
                        x.Guaranteed.Add(x.Buffer[x.Buffer.Count-1]);
                        if(a!=home){x.Exports[a]+=amount;x.Imports[home]+=amount;}
                        q-=amount;
                    }
                }
            }
        }

        // What each destination market pays, and what each order earns by it.
        void Value(int g,Worker x)
        {
            ref readonly var curve=ref curves[g];
            var low=x.Worth;
            Array.Fill(low,double.PositiveInfinity);
            foreach(var s in x.Buffer)if(s.Dst>=0)low[s.Dst]=Math.Min(low[s.Dst],s.Landed);
            var values=buffers.Values;
            for(int s=0;s<S;s++)
            {
                ref var c=ref data[s*G+g];
                c.Replace=0; c.Slow=1;
                TradeModel.Settle(ref c,curve,low[s]);
                values.Parity[s*G+g]=c.Parity;
                values.Worth[s*G+g]=c.Value;
            }
            double bulk=Bulk(g);
            for(int i=0;i<x.Buffer.Count;i++)
            {
                var s=x.Buffer[i];
                double worth=s.Dst>=0 ? values.Worth[s.Dst*G+g] : seaPrice[(~s.Dst)*G+g];
                s.Earn=bulk>0 ? (worth-s.Landed)/bulk : 0;
                x.Buffer[i]=s;
            }
        }

        void Decay(int g,Worker x)
        {
            for(int r=0;r<R;r++)
            {
                double q=0;
                foreach(var s in x.Buffer)if(s.Src==~r || s.Dst==~r)q+=s.Order;
                int i=r*G+g;
                seaFlow[i]+=SeaPace*(q-seaFlow[i]);
            }
        }

        // Workers into one list, in good order.
        ShipmentList Join(ShipmentList list)
        {
            list.Clear(S*G);
            for(int g=0;g<G;g++)
                foreach(var s in buffers.Found[g])list.Add(s);
            return list;
        }

        static T[] Room<T>(ref T[] buffer,int length)
        {
            if(buffer==null || buffer.Length<length)buffer=new T[Math.Max(length,256)*2];
            return buffer;
        }

        // Merchants can order only what their cash pays for, guaranteed cargo first.
        void Fund(ShipmentList list,JArray reasons)
        {
            var cash=A(w.State["nations"]["ownersCash"]);
            var noCash=w.Column<byte>(w.State["trade"]["noCash"]);
            var needed=Cells(ref buffers.Needed,N);
            double Need(in Shipment s)
            {
                double cost=s.Order*s.CostUnit;
                return s.Dst>=0 ? cost : cost*Tariffs.FxRate(book.Par,Tariffs.Gold,s.Nation);
            }
            for(int i=0;i<list.Count;i++)needed[list.Rows[i].Nation]+=Math.Max(0,Need(list.Rows[i]));
            for(int n=0;n<N;n++)
            {
                double scale=FlowPlanning.CashScale(cash[n],needed[n]);
                byte no=(byte)(needed[n]>0 && scale==0 ? 1 : 0);
                if(no!=noCash[n])
                {
                    noCash[n]=no;
                    new ReportEvent { Kind="trade",Freight=true,Actor=Scalar.Text(tables["nations"][n]["id"]),
                        Act=no!=0 ? "no_cash" : "cash_ok",Amount=cash[n],A=needed[n] }.Emit(reasons);
                }
                if(scale>=1)continue;
                int count=0;
                var rows=Room(ref buffers.Rest,list.Count);
                var key=Room(ref buffers.Key,list.Count);
                for(int i=0;i<list.Count;i++)
                {
                    ref var s=ref list.Rows[i];
                    if(s.Nation!=n)continue;
                    double rate=s.Landed>0 ? s.Earn*Bulk(s.Good)/s.Landed : 0;
                    key[count]=(s.Guarantor>=0 ? -1e18 : 0)-rate;
                    rows[count++]=i;
                }
                if(count>1)TradeModel.Sort(key,rows,0,count-1);
                double left=Math.Max(0,cash[n]);
                for(int k=0;k<count;k++)
                {
                    ref var s=ref list.Rows[rows[k]];
                    double need=Math.Max(0,Need(s));
                    if(left<need){s.Order*=left/need;s.Unfunded=true;}
                    left=Math.Max(0,left-need);
                }
            }
        }

        // Full states carry guaranteed cargo first, then the best paying.
        void BookSpace(ShipmentList list)
        {
            var want=Cells(ref buffers.Want,S);
            for(int i=0;i<list.Count;i++)
            {
                ref var s=ref list.Rows[i];
                double load=s.Order*Bulk(s.Good);
                if(s.Src>=0)want[s.Src]+=load;
                if(s.Dst>=0)want[s.Dst]+=load;
            }
            var over=Cells(ref buffers.Over,S);
            bool any=false;
            for(int i=0;i<S;i++)any|=over[i]=want[i]>infra.Supply[i]+1e-9;
            int count=0;
            var rest=Room(ref buffers.Rest,list.Count);
            var key=Room(ref buffers.Key,list.Count);
            for(int i=0;i<list.Count;i++)
            {
                ref var s=ref list.Rows[i];
                if(any && (s.Src>=0 && over[s.Src] || s.Dst>=0 && over[s.Dst]))
                {
                    // Earnings are in the buyer's money; rank them all in gold.
                    key[count]=(s.Guarantor>=0 ? -1e18 : 0)-s.Earn*Tariffs.FxRate(book.Par,s.Dst>=0 ? book.Nation[s.Dst] : Tariffs.Gold,Tariffs.Gold);
                    rest[count++]=i;
                }
                else infra.Take(s.Src,s.Dst,s.Order*Bulk(s.Good));
            }
            if(count>1)TradeModel.Sort(key,rest,0,count-1);
            for(int k=0;k<count;k++)
            {
                ref var s=ref list.Rows[rest[k]];
                double bulk=Bulk(s.Good);
                if(!(bulk>0))continue;
                double q=s.Order;
                if(s.Src>=0)q=Math.Min(q,Math.Max(0,infra.Supply[s.Src]-infra.Used[s.Src])/bulk);
                if(s.Dst>=0)q=Math.Min(q,Math.Max(0,infra.Supply[s.Dst]-infra.Used[s.Dst])/bulk);
                infra.Take(s.Src,s.Dst,q*bulk);
                if(q<s.Order-1e-9)
                {
                    Turned(s.Src,s.Earn,s.Src,s.Dst);
                    Turned(s.Dst,s.Earn,s.Src,s.Dst);
                }
                s.Order=q;
            }
            var next=(double[])infra.Half.Clone();
            infra.SetNextFee();
            var saved=(double[])infra.Half.Clone();
            Array.Copy(next,infra.Half,S);
            infra.Save(w,saved);
        }

        // Earnings are in the destination's money; a fee is in its own state's.
        void Turned(int end,double earn,int src,int dst)
        {
            if(end<0 || infra.Supply[end]-infra.Used[end]>1e-9)return;
            int to=dst>=0 ? book.Nation[dst] : Tariffs.Gold;
            double own=earn*Tariffs.FxRate(book.Par,to,book.Nation[end]);
            infra.Refused[end]=Math.Max(infra.Refused[end],own/2);
        }
    }
}
