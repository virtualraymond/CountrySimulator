using System;
using System.Collections.Generic;
using System.Linq;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeServices
    {
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,string[]> ServiceNames =
            new System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,string[]>();
        internal static string[] Names(GameTables tables) => ServiceNames.GetValue(tables,BuildNames);
        static string[] BuildNames(GameTables t) => (t.Has("services") ? t.Rows("services") :
            t.Rows("goods").Where((row,i) => MarketOrder.ServiceSlot(t,i))).Select(x => Scalar.Text(x["id"])).ToArray();

        static bool Running(string id) => id == "haulage" || id == "railfreight" || id == "shipping" || id == "construction";

        static bool Freight(string id) => Running(id) && id!="construction";

        // Old saves have neither field. The services section owns the column so
        // save, fork and service-axis reset follow the same rules as price.
        internal static void OpenFreightRates(NativeWorld w)
        {
            var sv=w.State["services"];
            var names=Names(NativeData.Tables(w.Data));
            var price=w.Column<double>(sv["price"]);
            if(names.Length==0 || price.Length!=names.Length*Scalar.Integer(w.State["dims"]["nStates"]))
                return; // a remapped service axis must be rebuilt before use
            if(sv["lastPrice"]==null) sv["lastPrice"]=w.AddColumn((double[])price.Clone());
            if(sv["pe"]==null) sv["pe"]=w.AddColumn((double[])price.Clone());
            if(sv["base"]==null) sv["base"]=w.AddColumn((double[])price.Clone());
            var last=w.Column<double>(sv["lastPrice"]);
            var expected=w.Column<double>(sv["pe"]);
            var basis=w.Column<double>(sv["base"]);
            var floors=new NativeWorld.NumericColumn(w,sv["floor"]);
            int week=Scalar.Integer(w.State["week"]);
            if ((int?)sv["freightOpenedWeek"]==week) return;
            bool due=(int?)sv["freightDueWeek"]<=week && sv["nextFreightPrice"]!=null;
            var next=due?w.Column<double>(sv["nextFreightPrice"]):null;
            if(next!=null && next.Length!=price.Length)
            {
                ((JObject)sv).Remove("nextFreightPrice");
                next=null;
            }
            for(int i=0;i<price.Length;i++)
            {
                if(!Freight(names[i%names.Length])) continue;
                last[i]=price[i];
                double p=next!=null && next[i]>0 ? next[i] : price[i];
                double floor=Math.Max(PriceCurve.Floor,floors.At(i,.7))*basis[i];
                expected[i]=price[i]=Math.Min(PriceCurve.Ceiling*basis[i],Math.Max(floor,p>0?p:basis[i]));
            }
            sv["freightOpenedWeek"]=week;
            if(due) ((JObject)sv).Remove("freightDueWeek");
        }

        static double Read(NativeWorld w, JToken marker, int index, double fallback = 0)
        {
            if (marker == null || marker.Type == JTokenType.Null || index < 0) return fallback;
            if (marker is JArray a) return index < a.Count ? Scalar.OptionalReal(a[index]) ?? fallback : fallback;
            var values = w.Column(marker);
            return index < values.Length ? NativeWorld.NumberAt(values, index) : fallback;
        }

        public static void MonthEnd(NativeWorld w, JArray reasons, JObject scratch)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            var sv = w.State["services"];
            var recipes = Recipes.Shared(t);
            var price = w.Column<double>(w.State["markets"]["price"]);
            var local = w.Column<double>(sv["price"]);
            var basis = w.Column<double>(sv["base"]);
            int count = Scalar.Integer(w.State["dims"]["nStates"]);
            if (sv["floor"] == null)
                sv["floor"] = w.AddColumn(Enumerable.Repeat(names,count).SelectMany(row => row.Select(id => Running(id) ? .7 : .25)).ToArray());
            var floor = w.Column<double>(sv["floor"]);
            var wages = w.Column<double>(w.State["labour"]["wage"]);
            int goods = price.Length / count, professions = wages.Length / count;
            // Resolve the recipe once per building, then accumulate in original
            // building order for each service. Only the first matching output counts.
            var active = Enumerable.Range(0,names.Length).Where(k=>Running(names[k])).ToArray();
            if (active.Length==0) return;
            var costs = new double[basis.Length];
            var outputs = new double[basis.Length];
            foreach (JObject building in w.State["buildings"])
            {
                double capacity = Scalar.Real(building["capacity"]);
                if (!(capacity > 0)) continue;
                int s = BuildingMetrics.StateOf(building);
                if ((uint)s >= (uint)count) continue;
                var recipe = recipes.ForBuilding(building);
                double cost = 0;
                bool priced = false;
                double Price(Recipe.Flow f) => f.IsService ? local[s*names.Length+f.Index] : price[s*goods+f.Index];
                foreach (int k in active)
                {
                    Recipe.Flow output = null;
                    foreach (var f in recipe.Outputs)
                        if (f.IsService && f.Index == k) { output = f; break; }
                    if (output == null || !(output.PerCapacity > 0)) continue;
                    if (!priced)
                    {
                        foreach (var job in recipe.Staff) cost += wages[s*professions+job.Profession]*job.PerCapacity;
                        foreach (var f in recipe.Inputs) cost += Price(f)*f.PerCapacity;
                        foreach (var f in recipe.Running) cost += Price(f)*f.PerCapacity;
                        priced = true;
                    }
                    int cell = s*names.Length+k;
                    costs[cell] += cost*capacity;
                    outputs[cell] += output.PerCapacity*capacity;
                }
            }
            foreach (int k in active)
                for (int s = 0; s < count; s++)
                {
                    int cell = s*names.Length+k;
                    floor[cell] = outputs[cell] > 0 && basis[cell] > 0
                        ? Math.Min(1.75*.999, Math.Max(.25,costs[cell]/outputs[cell]/basis[cell])) : .7;
                }
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch, double[] quotes=null, double[] requests=null,
            List<(int Building,double Quantity)>[] offers=null)
        {
            var t = NativeData.Tables(w.Data);
            var names = Names(t);
            var sv = w.State["services"];
            var nation = w.Column<int>(w.State["states"]["nation"]);
            var book = NativeClearing.Buffers(w,scratch).Book;
            var columns=new ServiceColumns(w,sv);
            sv.RemoveAnnotations<FreightEvidence>();
            var evidence=new FreightEvidence(w,sv,columns.Price.Length);
            evidence.Confirm(w,scratch);
            sv.AddAnnotation(evidence);
            sv["freightOpportunities"]=new JArray();
            var floors=new NativeWorld.NumericColumn(w,sv["floor"]);
            bool rent=Scalar.OptionalFlag(w.State["pop"]?["on"])??false;
            var rents=new NativeWorld.NumericColumn(w,rent?w.State["pop"]["rentCap"]:null);
            int player=NativeData.Tables(w.Data)["nations"].IndexOf(w.Nation??"");
            var observe=player>=0 ? NativeOrderTally.ForPlayer(w,player) : null;
            var laws=w.Column<sbyte>(w.State["nations"]["econ"]);
            var policies=new RationPolicy[laws.Length+1];
            var seen=new int[policies.Length];
            var bases=columns.Base;
            var currentPrices=w.Column<double>(sv["price"]);
            NativePosting.Week production=null;
            NativeHouseholds.Orders households=null;
            var freight=scratch.Annotation<NativeTraders.FreightOrders>();
            var curve=new PriceCurve(PriceCurve.ServiceCover,4,true);
            for (int k = 0; k < names.Length; k++)
            {
                if (names[k] == "construction")
                {
                    var recipes = Recipes.Shared(t);
                    var states = Enumerable.Range(0,nation.Length);
                    // A national construction market covers exactly its member
                    // states. Unowned states clear individually, in state order.
                    int Market(int state) => (uint)state>=(uint)nation.Length ? int.MinValue :
                        nation[state]>=0 ? nation[state] : ~state;
                    var sites=(w.State["sites"] as JArray)?.Cast<JObject>()
                        .Select((site,i)=>(site,i)).Where(x=>Live(x.site))
                        .ToLookup(x=>Market(Scalar.Integer(x.site["state"])));
                    foreach (int s in states.Where(s => nation[s] < 0))
                        Construction(w,reasons,scratch,book,recipes,columns,new[]{s},k,-1,sites?[~s]);
                    foreach (var group in states.Where(s => nation[s] >= 0).GroupBy(s => nation[s]))
                        Construction(w,reasons,scratch,book,recipes,columns,group.ToArray(),k,group.Key,sites?[group.Key]);
                    continue;
                }
                for (int s = 0; s < nation.Length; s++)
                {
                    book.Reset(s,k,true);
                    int cell = s*names.Length+k;
                    production??=NativePosting.Active(w,reasons,scratch);
                    if(offers?[cell]!=null)
                    {
                        foreach(var seller in offers[cell])
                            book.AddSell(Holder.Building,seller.Building,seller.Quantity,-1,seller.Quantity);
                    }
                    else if(production.Plan.ServiceSellers[cell]?.Count>0)
                        NativePosting.PostServiceSells(production,book,s,k);
                    if(production.Plan.ServiceBuyers[cell]?.Count>0)
                        NativePosting.PostBuys(production,book,s,k,true);
                    NativeHouseholds.Post(w,households??=NativeHouseholds.OrdersFor(w,scratch),book,s,k,true);
                    double local=book.BuyTotal;
                    NativeTraders.PostFreightBuys(w,book,freight,currentPrices,cell);
                    bool booked=requests!=null && requests[cell]>0;
                    double cap = names[k]=="lodging" ? rents.At(s) : 0;
                    double basis = bases[cell];
                    double floor = floors.At(cell,Running(names[k]) ? .7 : .25)*basis;
                    int slot=(uint)nation[s]<(uint)laws.Length ? nation[s] : laws.Length;
                    if(seen[slot]!=k+1)
                    {
                        policies[slot]=NativeClearing.Policy(w,reasons,scratch,book);
                        seen[slot]=k+1;
                    }
                    book.ClearUniform(basis,curve,policies[slot],current:currentPrices[cell],
                        cap:cap>0 ? cap : double.PositiveInfinity,floor:floor,bookedPrice:Freight(names[k])?currentPrices[cell]:null);
                    if(player>=0 && nation[s]==player)observe(book);
                    NativeClearing.SettleBook(w,reasons,scratch,book,book.Price);
                    double? requested=booked ? local+requests[cell] : null;
                    if(Freight(names[k]))
                    {
                        evidence.Raw[cell]=requested??book.BuyTotal;
                        double unmet=0;
                        foreach(ref readonly var b in book.Buyers)
                            if(b.Type!=Holder.Trader) unmet+=Math.Max(0,b.Wanted-b.Got);
                        requested=book.SoldTotal+unmet;
                        // Residual bids can exhaust initially spare capacity.
                        if(book.Price>0)
                        {
                            var schedule=evidence.Active[cell]=new FreightRates.Schedule(book,
                                Math.Max(floor,PriceCurve.Floor*basis),PriceCurve.Ceiling*basis);
                            if(book.SoldTotal>0 && booked)
                                WinningBids(w,scratch,cell,nation[s],schedule);
                        }
                    }
                    Record(w,reasons,book,columns,cell,names[k],book.Price,requested);
                }
            }
        }

        // Recombine multiple legs billed in the same service cell before
        // spending a route's remaining margin on a higher carrier charge.
        static void WinningBids(NativeWorld w,JObject scratch,int cell,int owner,FreightRates.Schedule schedule)
        {
            var freight=scratch.Annotation<Ledger.Simulation.NativeTraders.FreightOrders>();
            var gain=freight?.Reservations?.Gain;
            if(gain==null)return;
            var rows=TradeRows.Get(w);
            double fx=Tariffs.FxRate(w.State["nations"]["par"] is JObject marker?w.Column<double>(marker):null,owner,Tariffs.Gold);
            if(!(fx>0))return;
            for(int c=cell;c<freight.Cells.Length;c+=freight.Width)
            {
                var orders=freight.Cells[c];
                if(orders==null)continue;
                int j=0;
                while(j<orders.Count)
                {
                    int k=orders[j].Route;
                    double units=0;
                    while(j<orders.Count && orders[j].Route==k)
                    {
                        var order=orders[j++];
                        units+=order.Share*order.Units;
                    }
                    if(!(units>0))continue;
                    var r=rows[k];
                    double cargo=r.Confirmed??r.Booked??0;
                    if(cargo>0)schedule.Winners.Add((cargo*units,schedule.Price+Math.Max(0,gain[k])/(units*fx)));
                }
            }
        }

        sealed class FreightEvidence
        {
            internal readonly double[] Raw,Single,Joint;
            internal readonly FreightRates.Schedule[] Active;
            internal DeliveryMargin[] Margins;
            Ledger.Simulation.NativeTraders.FreightOrders orders;
            internal FreightRepricing Vector;
            internal FreightRepricing.Trip[] Trips;
            internal TradeRows Rows;
            internal int Goods;
            readonly Dictionary<int,double> inbound=new(),outbound=new();

            // Value an increment against all confirmed arrivals and all
            // confirmed new purchases. Paid cargo is outside opening shelves.
            internal void Confirm(NativeWorld w,JObject scratch)
            {
                orders=scratch.Annotation<Ledger.Simulation.NativeTraders.FreightOrders>();
                var plan=orders?.Reservations;
                if(plan?.Margins==null || plan.Gain==null)return;
                Margins=plan.Margins;
                Rows=TradeRows.Get(w);
                Goods=Scalar.Integer(w.State["dims"]["nGoods"]);
                var par=w.State["nations"]["par"] is JObject marker ? w.Column<double>(marker) : null;
                var prices=w.Column<double>(w.State["markets"]["price"]);
                for(int k=0;k<Rows.Count;k++)
                {
                    var r=Rows[k];
                    double q=r.Confirmed??r.Booked??0;
                    if(!(q>0))continue;
                    if(r.Dst>=0)Add(inbound,r.Dst*Goods+r.Good,q);
                    if(r.Src>=0)Add(outbound,r.Src*Goods+r.Good,
                        Math.Max(0,q-Math.Max(0,plan.Desired[k]-r.Order)));
                }
                for(int k=0;k<Rows.Count;k++)
                {
                    ref var request=ref Margins[k];
                    var r=Rows[k];
                    if(!(request.SourceShare>0))
                    {
                        request.Waiting=Math.Max(0,plan.Desired[k]-r.Order-(r.Confirmed??r.Booked??0));
                        continue;
                    }
                    int src=r.Src*Goods+r.Good,dst=r.Dst*Goods+r.Good;
                    double q=r.Confirmed??r.Booked??0;
                    request.Commit(q,0);
                    inbound.TryGetValue(dst,out request.Destination.Inbound);
                    outbound.TryGetValue(src,out request.Source.Outbound);
                    request.SettledPrice=prices[src];
                    request.ToGold=Tariffs.FxRate(par,r.Nation,Tariffs.Gold);
                    plan.Gain[k]=request.Gain(0);
                }
                inbound.Clear();
                outbound.Clear();
            }

            static void Add(Dictionary<int,double> totals,int key,double quantity)
            {
                totals.TryGetValue(key,out double value);
                totals[key]=value+quantity;
            }

            internal void PrepareQuotes(List<FreightBundles.Gap> gaps,double[] par,int[] nation,int width,
                double[] next,bool coordinated)
            {
                var plan=orders?.Reservations;
                if(Rows==null || plan?.Cash==null)return;
                var cash=new double[plan.Cash.Length];
                var fx=new double[Active.Length];
                for(int i=0;i<cash.Length;i++)
                    cash[i]=Math.Max(0,plan.Cash[i])*Tariffs.FxRate(par,i,Tariffs.Gold);
                for(int i=0;i<fx.Length;i++)
                    if(Active[i]!=null)fx[i]=Tariffs.FxRate(par,nation[i/width],Tariffs.Gold);
                Vector=new FreightRepricing(Active,fx,cash);
                Trips=new FreightRepricing.Trip[Rows.Count];
                void Register(int k)
                {
                    if(Trips[k]!=null)return;
                    var row=Rows[k];
                    double conversion=Tariffs.FxRate(par,row.Nation,Tariffs.Gold);
                    var t=Trips[k]=new FreightRepricing.Trip {
                        Owner=row.Nation,Principal=plan.UnitCash[k]*conversion,
                        Confirmed=row.Confirmed??row.Booked??0,Margin=plan.Gain[k],
                        Source=row.Src>=0?row.Src*Goods+row.Good:-1,
                        Destination=row.Dst>=0?row.Dst*Goods+row.Good:-1
                    };
                    Vector.Trips.Add(t);
                }
                foreach(var gap in gaps)
                    if(!gap.AllocationMiss && (coordinated || gap.SingleService(Active.Length)))Register(gap.Key);
                for(int k=0;k<Rows.Count;k++)
                    if((Rows[k].Confirmed??Rows[k].Booked??0)>0)Register(k);
                for(int j=0;j<orders.Cells.Length;j++)
                {
                    var list=orders.Cells[j];
                    if(list==null)continue;
                    int c=j%orders.Width;
                    if(Active[c]==null)continue;
                    foreach(var order in list)
                        Trips[order.Route]?.Add(c,order.Share*order.Units);
                }
            }

            internal void Qualify(FreightBundles.Gap gap,double[] par,int[] nation,int width)
            {
                int k=gap.Key;
                if(Margins==null)return;
                var row=Rows[k];
                if(!(Margins[k].SourceShare>0))
                {
                    // Regional and policy routes use their own flat quote.
                    // Diagnosis already charged their shared owner budget, checked the
                    // regional purse or pool, and split paid from new lots.
                    if(row.Dst>=0)Add(inbound,row.Dst*Goods+row.Good,gap.Cargo);
                    if(row.Src>=0)
                    {
                        double paid=Math.Min(gap.Cargo,Margins[k].Waiting);
                        Margins[k].Waiting-=paid;
                        Add(outbound,row.Src*Goods+row.Good,gap.Cargo-paid);
                    }
                    return;
                }
                var request=Margins[k];
                int src=row.Src*Goods+row.Good,dst=row.Dst*Goods+row.Good;
                inbound.TryGetValue(dst,out double arrivals);
                outbound.TryGetValue(src,out double sales);
                request.Destination.Inbound+=arrivals;
                request.Source.Outbound+=sales;
                double cargo=gap.Cargo;
                if(!gap.AllocationMiss)
                {
                    FreightRates.Schedule schedule=null;
                    double units=cargo,fx=1;
                    if(gap.SingleService(Active.Length))
                    {
                        var first=gap.Missing.First();
                        schedule=Active[first.Key];
                        units=first.Value;
                        fx=Tariffs.FxRate(par,nation[first.Key/width],Tariffs.Gold);
                    }
                    var trip=Trips?[k];
                    var offered=FreightRates.Offer(request,cargo,units,fx,schedule,trip,
                        schedule==null?-1:gap.Missing.First().Key);
                    if(schedule==null && trip!=null && gap.Missing.Count>1 && offered.Cargo>0)
                    {
                        trip.Contested|=trip.Missing!=null;
                        trip.Curve=request;
                        trip.Joint=offered.Cargo;
                        trip.Missing=gap.Missing;
                    }
                    gap.AdditionalBudget=offered.Budget;
                    gap.Cargo=offered.Cargo;
                    if(gap.Cargo<cargo)
                        foreach(int key in gap.Missing.Keys.ToArray())gap.Missing[key]*=gap.Cargo/cargo;
                }
                double waiting=Math.Min(gap.Cargo,request.Waiting);
                Margins[k].Waiting-=waiting;
                Add(inbound,dst,gap.Cargo);
                Add(outbound,src,gap.Cargo-waiting);
            }
            internal FreightEvidence(NativeWorld w,JToken services,int count)
            {
                double[] Field(string key)
                {
                    var values=services[key]==null ? null : w.Column<double>(services[key]);
                    if(values==null || values.Length!=count)
                    {
                        values=new double[count];
                        services[key]=w.AddColumn(values);
                    }
                    else Array.Clear(values,0,count);
                    return values;
                }
                Raw=Field("freightRaw");
                Single=Field("freightSingle");
                Joint=Field("freightJoint");
                Active=new FreightRates.Schedule[count];
            }
        }

        internal static void ApplyFreightEvidence(NativeWorld w,List<FreightBundles.Gap> gaps)
        {
            var sv=w.State["services"];
            var evidence=sv.Annotation<FreightEvidence>();
            if(evidence==null)return;
            sv.RemoveAnnotations<FreightEvidence>();
            if(gaps==null)return;
            int width=Names(NativeData.Tables(w.Data)).Length;
            var nation=w.Column<int>(w.State["states"]["nation"]);
            var par=w.State["nations"]["par"] is JObject marker ? w.Column<double>(marker) : null;
            var demand=w.Column<double>(sv["demand"]);
            var sold=w.Column<double>(sv["sold"]);
            var fill=w.Column<double>(sv["fill"]);
            var next=w.Column<double>(sv["nextFreightPrice"]);
            if(w.TestCoordinatedFreight)evidence.PrepareQuotes(gaps,par,nation,width,next,true);
            foreach(var gap in gaps)
            {
                evidence.Qualify(gap,par,nation,width);
                if(gap.AllocationMiss || !(gap.AdditionalBudget>0))continue;
                var missing=new JArray();
                foreach(var entry in gap.Missing)
                {
                    int i=entry.Key;
                    if((uint)i>=demand.Length || !(entry.Value>0))continue;
                    missing.Add(new JObject { ["cell"]=i,["units"]=entry.Value });
                    if(!gap.SingleService(demand.Length))
                    {
                        evidence.Joint[i]+=entry.Value;
                        continue;
                    }
                    var schedule=evidence.Active[i];
                    if(schedule==null)continue;
                    double fx=Tariffs.FxRate(par,nation[i/width],Tariffs.Gold);
                    if(!(fx>0))continue;
                    if(evidence.Margins==null || !(evidence.Margins[gap.Key].SourceShare>0))
                    {
                        schedule.Extra.Add((entry.Value,schedule.Price+gap.AdditionalBudget/(entry.Value*fx)));
                        evidence.Trips?[gap.Key]?.Tranche(gap.Cargo,gap.AdditionalBudget/gap.Cargo,i);
                    }
                    evidence.Single[i]+=entry.Value;
                }
                if(missing.Count==gap.Missing.Count)
                    ((JArray)sv["freightOpportunities"]).Add(new JObject {
                        ["cargo"]=gap.Cargo, ["budget"]=gap.AdditionalBudget, ["missing"]=missing
                    });
            }
            for(int i=0;i<demand.Length;i++)
            {
                if(!(evidence.Single[i]>0) && !(evidence.Active[i]!=null && demand[i]>evidence.Active[i].Supply))continue;
                demand[i]+=evidence.Single[i];
                fill[i]=demand[i]>0?sold[i]/demand[i]:1;
                next[i]=evidence.Active[i].Next(demand[i]);
            }
            evidence.Vector?.Apply(next,w.TestCoordinatedFreight);
            if(w.TestCoordinatedFreight && w.FreightAudit!=null && evidence.Vector!=null)
            {
                var trace=w.FreightAudit.Result;
                trace["jointQuotes"]=evidence.Vector.JointAccepted;
                trace["ordinaryDifferences"]=evidence.Vector.OrdinaryDifferences;
                trace["jointSkipped"]=evidence.Vector.Unexamined;
                trace["jointLastReason"]=evidence.Vector.Rejection;
                trace["jointProbes"]=evidence.Vector.Probes;
                trace["incumbentVisits"]=evidence.Vector.Visited;
                trace["quoteCopies"]=evidence.Vector.VectorCopies;
                w.FreightAudit.Result["jointQuotedCargo"]=evidence.Vector.ExtraCargo;
            }
        }

        sealed class ServiceColumns
        {
            internal readonly double[] Base,Price,Expected,Last,Supply,Orders,Demand,Sold,Fill;
            internal readonly sbyte[] Bands;
            internal ServiceColumns(NativeWorld w,JToken sv)
            {
                double[] Field(string key)=>w.Column<double>(sv[key]);
                Supply=Field("supply");
                if(sv["sellOrd"]==null)sv["sellOrd"]=w.AddColumn(new double[Supply.Length]);
                Base=Field("base");Price=Field("price");Expected=Field("pe");Last=Field("lastPrice");
                Orders=Field("sellOrd");Demand=Field("demand");Sold=Field("sold");Fill=Field("fill");
                Bands=w.Column<sbyte>(sv["band"]);
            }
        }

        static void Record(NativeWorld w,JArray reasons,OrderBook book,ServiceColumns columns,int i,string id,double price,double? requested=null)
        {
            double sold = 0;
            if(book.UniformFills) sold=book.BuyerFill;
            else foreach (ref readonly var order in book.Buyers) sold += order.Got;
            double sell = columns.Supply[i] = book.OfferAtPrice ?? book.SellTotal;
            columns.Orders[i] = book.NormalTotal;
            double buy = columns.Demand[i] = requested??book.BuyTotal;
            columns.Sold[i] = sold;
            columns.Fill[i] = buy > 0 ? sold/buy : 1;
            bool freight=Freight(id);
            if(freight)
            {
                var sv=w.State["services"];
                if(sv["nextFreightPrice"]==null)
                    sv["nextFreightPrice"]=w.AddColumn(new double[columns.Price.Length]);
                var evidence=sv.Annotation<FreightEvidence>();
                double floor=Math.Max(PriceCurve.Floor,new NativeWorld.NumericColumn(w,sv["floor"]).At(i,.7))*columns.Base[i];
                w.Column<double>(sv["nextFreightPrice"])[i]=evidence.Active[i]?.Next(buy)??
                    FreightRates.Step(price,sell,buy,floor,PriceCurve.Ceiling*columns.Base[i]);
                int due=Scalar.Integer(w.State["week"])+1;
                if((int?)sv["freightDueWeek"]!=due) sv["freightDueWeek"]=due;
            }
            else columns.Last[i] = columns.Price[i];
            columns.Price[i] = price;
            var bands = columns.Bands;
            var expected = columns.Expected;
            if (id == "construction")
            {
                columns.Base[i] = expected[i] = price;
                bands[i] = 0;
                return;
            }
            if(freight) expected[i]=price;
            else expected[i] += .5*(price-expected[i]);
            int band = (book.Rationed > 1e-12 || (requested.HasValue && buy-sell>1e-12)) && price >= columns.Base[i]*1.75*(1-1e-9) ? 1 :
                book.SellTotal > 0 && book.SoldTotal <= 0 ? -1 : 0;
            if (bands[i] == band) return;
            bands[i] = (sbyte)band;
            new ReportEvent { Kind="price",Actor=Scalar.Text(w.Data["states"]["rows"][book.State]["id"]),
                Act=band>0 ? "ceiling" : band<0 ? "floor" : "normal",Target="service",Item=id,
                Amount=price,A=buy,B=sell,C=buy>=sell?1:0 }.Emit(reasons);
        }
    }
}
