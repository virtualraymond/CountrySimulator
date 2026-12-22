using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Newtonsoft.Json.Linq;
using Route = Ledger.Simulation.RouteUnits.Route;
using Voyage = Ledger.Simulation.RouteUnits.Voyage;
using Quote = Ledger.Simulation.RouteCosts.Breakdown;

namespace Ledger.Simulation
{
    public static partial class NativeRoutes
    {
        const int KeepCount = 3;
        static double Cut(double bound) => bound * (1 - 1e-9);

        internal sealed class Candidate
        {
            public int Src, Dst, Nation;
            public double Spare,Prefix;
            public Route Path;
            public Quote Cost;
        }

        sealed class RouteNames
        {
            static readonly ConditionalWeakTable<GameTables,RouteNames> cache=new();
            internal readonly string[] Nations,Goods,States,Regions;

            RouteNames(GameTables t)
            {
                string[] Names(string table)
                {
                    var rows=t[table];
                    var names=new string[rows.Count];
                    for(int i=0;i<names.Length;i++)names[i]=Scalar.Text(rows[i]["id"]);
                    return names;
                }
                Nations=Names("nations");
                Goods=Names("goods");
                States=Names("states");
                Regions=t.Has("overseas_regions") ? Names("overseas_regions") : Array.Empty<string>();
            }

            internal static RouteNames For(GameTables t)=>cache.GetValue(t,x=>new RouteNames(x));
            internal string End(int x)=>x>=0 ? States[x] : ~x<Regions.Length ? Regions[~x] : "region"+~x;
        }

        static ulong PackedKey(int nation,int src,int dst,int good) =>
            ((ulong)(ushort)nation<<48) | ((ulong)unchecked((ushort)(short)src)<<32) |
            ((ulong)unchecked((ushort)(short)dst)<<16) | (ushort)good;

        internal sealed class Factors
        {
            internal readonly double[][] Values;
            internal RouteCosts.PostedRates Rates;
            internal readonly int[][] Stamps;
            internal readonly double[] Least;
            // This worker alone owns its heap and uncommitted offers. A
            // retained route is detached before the next search can reuse it.
            internal readonly List<Candidate> Offers=new();
            internal readonly string[] KeyParts={null,":",null,">",null,":",null};
            internal readonly Route[] Spares=new Route[64];
            internal readonly OfferHeap Bounds;
            internal readonly int States;
            internal Factors(int n,int states)
            {
                States=states;
                Bounds=new OfferHeap(states);
                Values=new double[n][];
                Least=new double[n];
                Stamps=new int[n][];
                for(int i=0;i<n;i++){Values[i]=new double[n];Stamps[i]=new int[n];}
            }
        }

        static int Compare(Candidate a, Candidate b)
        {
            int price = a.Cost.Landed.CompareTo(b.Cost.Landed);
            return price != 0 ? price : a.Src.CompareTo(b.Src);
        }

        static int Covered(List<Candidate> sorted, double gap,ref int valid)
        {
            double sum = valid==0 ? 0 : sorted[valid-1].Prefix;
            if(valid>0 && sum>=gap)return valid-1;
            while(valid<sorted.Count)
            {
                var item=sorted[valid++];
                sum+=item.Spare;
                item.Prefix=sum;
                if(sum>=gap)return valid-1;
            }
            return -1;
        }

        // Most searches stop after a prefix.
        internal sealed class OfferHeap
        {
            readonly (double Bound,int Src)[] entries;
            int count;

            public OfferHeap(int states) => entries = new (double,int)[states];
            public void Reset() => count = 0;
            public void Add(double bound,int src) => entries[count++] = (bound,src);

            static int CompareEntry((double Bound,int Src) a,(double Bound,int Src) b)
            {
                if(a.Bound<b.Bound)return -1;
                if(a.Bound>b.Bound)return 1;
                if(a.Bound==b.Bound)return a.Src.CompareTo(b.Src);
                int order=a.Bound.CompareTo(b.Bound);
                return order!=0 ? order : a.Src.CompareTo(b.Src);
            }

            void Sink(int i)
            {
                var item = entries[i];
                for (int child = 2*i+1; child < count; child = 2*i+1)
                {
                    if (child+1 < count && CompareEntry(entries[child+1],entries[child]) < 0) child++;
                    if (CompareEntry(entries[child],item) >= 0) break;
                    entries[i] = entries[child];
                    i = child;
                }
                entries[i] = item;
            }

            public void Build()
            {
                for (int i = count/2-1; i >= 0; i--) Sink(i);
            }

            public bool Pop(out double bound,out int src)
            {
                if (count == 0) { bound = 0; src = 0; return false; }
                (bound,src) = entries[0];
                entries[0] = entries[--count];
                if (count > 0) Sink(0);
                return true;
            }

            public void KeepStocked(double[] spare,int goods,int good)
            {
                int retained = 0;
                for (int i = 0; i < count; i++)
                    if (spare[entries[i].Src*goods+good] != 0) entries[retained++] = entries[i];
                count = retained;
                Build();
            }
        }

        static string ClosedLandLeg(byte[] closed,Route path)
        {
            if(closed!=null)
                for(int i=0;i<path.Legs.Length;i++)
                {
                    int leg=path.Legs[i];
                    if(path.Modes[i]<=RouteUnits.Rail && (uint)leg<closed.Length && closed[leg]!=0)
                        return "closed_leg";
                }
            return null;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch) => Run(w,reasons,scratch,null);

        internal static void Run(NativeWorld w,JArray reasons,JObject scratch,RouteCosts.Book pricing)
        {
            using var routeScope = TradeRows.Open(w);
            var t = NativeData.Tables(w.Data);
            var trade = (JObject)w.State["trade"];
            int states = t["states"].Count, goods = t["goods"].Count;
            int countries=t["nations"].Count;
            if(states>short.MaxValue || goods>short.MaxValue || countries>short.MaxValue)
                throw new InvalidOperationException("Packed route keys support at most 32767 states, goods or nations.");
            int week = Scalar.Integer(w.State["week"]), slice = ((week % 4) + 4) % 4;
            int stride = Math.Max(1, Math.Min(4, (states + 15) / 16));
            if (slice >= stride) return;
            var prior = TradeRows.Get(w);
            bool all = stride == 1 || (week == 0 && prior.Count == 0);
            bool InSlice(int dst) => all || (dst < 0 ? ~dst : dst) % stride == slice;
            int expected = all ? prior.Count : prior.Count / stride;
            var names=RouteNames.For(t);
            var byKey=w.RouteBuffers?.ByKey??new Dictionary<ulong,TradeRow>(expected);
            var changed=w.RouteBuffers?.Changes??new List<(TradeRow Route,int WasKept)>(expected);
            byKey.Clear();
            changed.Clear();
            var routes=prior;
            // Stable compaction leaves unread rows untouched and keeps ties in
            // the same encounter order used for search and notifications.
            int write=0;
            for(int read=0;read<prior.Count;read++)
            {
                var old=prior[read];
                bool active = InSlice(old.Dst);
                if (active && old.Kept == 0 && !(old.Flow > 0 || old.Waiting > 0)) continue;
                if(write!=read)routes[write]=old;
                write++;
                if (!active) continue;
                byKey[PackedKey(old.Nation,old.Src,old.Dst,old.Good)] = old;
                changed.Add((old, old.Kept));
                old.Kept = 0;
            }

            if(write<routes.Count)routes.RemoveRange(write,routes.Count-write);
            var graph = RouteUnits.For(t);
            var book = pricing ?? Book(w);
            var costs = new RouteCosts(t, graph, book);
            var closed = Values<byte>(w, (w.State["legs"] as JObject)?["closed"]);
            var policy=new Tariffs.Policy(t,trade["overrides"],trade["exceptions"]);
            bool Blocked(int src, int dst, Route path) =>
                policy.Block(costs.NationOfEnd(src),costs.NationOfEnd(dst),src,path.Good)!=null ||
                ClosedLandLeg(closed,path)!=null;
            double Price(int dst, int g) => dst >= 0 ? book.Expected[dst * goods + g] : Bid(w, ~dst, g);

            string[] serialParts=null;
            string RouteKey(int n,int src,int dst,int g,string[] parts)
            {
                parts[0]=names.Nations[n];
                parts[2]=names.End(src);
                parts[4]=names.End(dst);
                parts[6]=names.Goods[g];
                return string.Concat(parts);
            }

            TradeRow NewRow(int n,int src,int dst,int g,string[] parts)
            {
                var row=new TradeRow { Key=RouteKey(n,src,dst,g,parts), Nation=n, Good=g,
                    Src=src, Dst=dst, Guaranteed=-1, Noted=0 };
                if(dst<0)row.Avg52=0;
                return row;
            }

            void Keep(int n,int src,int dst,Route path,Quote cost,Candidate owner=null)
            {
                var key=PackedKey(n,src,dst,path.Good);
                if(!byKey.TryGetValue(key,out var row))
                {
                    serialParts??=new string[]{null,":",null,">",null,":",null};
                    row=NewRow(n,src,dst,path.Good,serialParts);
                    byKey.Add(key,row);
                    routes.Add(row);
                    changed.Add((row,0));
                }
                Attach(row,path,cost,Price(dst,path.Good),owner);
            }

            void Attach(TradeRow row,Route path,Quote cost,double price,Candidate owner)
            {
                // Planned units depend only on immutable path data. Keep them
                // when the search returns the same trip. UnitsOf also checks
                // the active map, freight policy and steam at every port.
                var priorPath=row.Path;
                if(priorPath!=null && priorPath.Good==path.Good &&
                    (priorPath.Sea==path.Sea || (priorPath.Sea!=null && path.Sea!=null &&
                    priorPath.Sea.Port==path.Sea.Port && priorPath.Sea.Region==path.Sea.Region &&
                    priorPath.Sea.SailWeeks==path.Sea.SailWeeks && priorPath.Sea.Steam==path.Sea.Steam)) &&
                    priorPath.Legs.AsSpan().SequenceEqual(path.Legs) && priorPath.Dir.AsSpan().SequenceEqual(path.Dir) &&
                    priorPath.Modes.AsSpan().SequenceEqual(path.Modes))
                    priorPath.LegMode=null;
                else if(owner!=null)
                {
                    // Transfer only a search candidate. Remove its scratch
                    // reference before attaching it, even if publication fails.
                    owner.Path=null;
                    path.Cached=null;
                    path.LegMode=null;
                    path.LegShare=priorPath?.LegShare;
                    row.Path=path;
                }
                else
                {
                    // A relay owns its input object and may reuse it.
                    row.Path=new Route { Good=path.Good,Legs=path.Legs,Dir=path.Dir,Modes=path.Modes,
                        Sea=path.Sea,LegShare=priorPath?.LegShare };
                }
                int size=path.Legs.Length + (path.Sea != null ? 1 : 0);
                if (row.Fill?.Length==size) Array.Clear(row.Fill,0,size);
                else row.Fill=new double[size];
                row.Kept = 1;
                StoreCosts(row,cost,price);
            }

            var ports = SeaPorts(w,t,book);
            if (Scalar.OptionalFlag(trade["network"]) == true && !ports.Any(p => p.Count != 0))
            {
                NativeRelay.Run(w,scratch,byKey.Values.ToDictionary(r=>r.Key),(n,s,d,p,q)=>Keep(n,s,d,p,q),book);
                scratch.Remove("offers");
            }
            else
            {
                // Only pre-existing flow affects the margin exception. Preserve signed
                // overseas endpoints and the original string keys for orders and saves.
                // Keep only changes prices, paths and flags. New rows start
                // with zero flow, so the route index also answers this query.
                bool Flowing(int n,int src,int dst,int g) =>
                    byKey.TryGetValue(PackedKey(n,src,dst,g),out var route) && route.Flow>0;
                var paths = new NativePaths(w,book,false,w.RouteBuffers);
                // A path class shares the same frozen graph across goods. Include
                // the destination for local port exports, but skip it on imports.
                var columns=new Dictionary<(int,int),NativePaths.SourceColumn>();
                NativePaths.SourceColumn Sources(int good,int dst)
                {
                    var key=(paths.Kind(good),dst);
                    if(columns.TryGetValue(key,out var column))return column;
                    column=paths.Sources(good,dst);
                    columns.Add(key,column);
                    return column;
                }
                var spare = w.Column<double>(scratch["inventory"]["spare"]);
                var gap = w.Column<double>(scratch["inventory"]["gap"]);
                var ceilings = w.Column<double>(w.State["markets"]["base"]);
                int Law(int n) => book.Law?[n] ?? 0;
                int Level(int n,int g,sbyte[] levels) => levels != null ? levels[n*goods+g] : Law(n) == 0 ? 0 : 1;
                double Subsidy(int n,int g) => Tariffs.SubsidyRate(n,Level(n,g,book.ExportLevel));
                var storage=w.RouteBuffers;
                int workers=storage==null || states<256 || goods<2 ? 1 :
                    Math.Min(goods,Math.Min(8,Math.Max(1,Environment.ProcessorCount/2)));
                var pending=storage?.Pending;
                var tables=storage?.Factors;
                double[] bids=null;
                if(workers>1)
                {
                    bids=new double[ports.Length*goods];
                    if(pending==null || pending.Length!=goods)storage.Pending=pending=new List<TradeRow>[goods];
                    var kinds=new HashSet<int>();
                    var requests=storage.Requests;
                    requests.Clear();
                    void Request(int kind,int dst)
                    {
                        var key=(kind,dst);
                        if(columns.ContainsKey(key))return;
                        var column=paths.AllocateColumn();
                        columns.Add(key,column);
                        requests.Add((kind,dst,column));
                    }
                    for(int g=0;g<goods;g++)
                    {
                        (pending[g]??=new List<TradeRow>()).Clear();
                        if(graph.ClassAt(g)==RouteUnits.Local)continue;
                        int kind=paths.Kind(g);
                        if(kinds.Add(kind))
                            for(int d=0;d<states;d++)if(InSlice(d))Request(kind,d);
                        for(int r=0;r<ports.Length;r++)
                        {
                            double bid=bids[r*goods+g]=Price(~r,g);
                            if(!InSlice(~r) || bid<=0)continue;
                            foreach(var port in ports[r])Request(kind,port.Port);
                        }
                    }
                    paths.FillColumns(requests,workers);
                    requests.Clear();
                }
                if(tables==null || tables.Length!=workers)
                {
                    tables=new Factors[workers];
                    if(storage!=null)storage.Factors=tables;
                }
                // Only the private live book spans both the search and the
                // allocation. Its scratch is retired with the route workspace.
                RouteCosts.PostedRates posted=null;
                if(pricing!=null && w.LiveAccounts && storage!=null && states>=256)
                {
                    if(tables[0]?.Values.Length!=countries || tables[0].States!=states)tables[0]=new Factors(countries,states);
                    posted=tables[0].Rates=costs.Prepare(tables[0].Rates,states);
                }
                var exchange=posted?.Exchange;
                if(exchange==null)
                {
                    exchange=new double[countries][];
                    for(int dn=0;dn<countries;dn++)
                    {
                        var rates=exchange[dn]=new double[countries];
                        for(int sn=0;sn<countries;sn++)rates[sn]=Tariffs.FxRate(book.Par,sn,dn);
                    }
                }
                void Search(int worker)
                {
                    var cache=tables[worker];
                    if(cache==null || cache.Values.Length!=countries || cache.States!=states)tables[worker]=cache=new Factors(countries,states);
                    else foreach(var row in cache.Stamps)Array.Clear(row,0,row.Length);
                    var multiplier=cache.Values;
                    var priced=cache.Stamps;
                    var bounds=cache.Bounds;
                    var least=cache.Least;
                    // Offers survive only until this destination is ranked. The quote
                    // is a value, so every offer can use the same transient step buffer.
                    var steps=new RouteUnits.Steps();
                    var offers=cache.Offers;
                    int used=0;
                    Candidate Offer(int n,int src,int dst,int g,Voyage sea = null)
                    {
                        int a = src < 0 ? sea.Port : src, b = dst < 0 ? sea.Port : dst;
                        if(used==offers.Count)offers.Add(new Candidate());
                        var offer=offers[used];
                        // Reconstruction may exchange the spare with a worker
                        // bucket. Drop our reference first so even a failed
                        // reconstruction cannot leave two owners on retry.
                        var sparePath=offer.Path;
                        offer.Path=null;
                        var path=a==b ? new Route { Good=g } : paths.Path(g,a,b,sparePath,recycle:cache.Spares);
                        if(path==null)
                        {
                            // Unreachable paths return before taking a buffer.
                            offer.Path=sparePath;
                            return null;
                        }
                        path.Sea=sea;
                        used++;
                        offer.Nation=n; offer.Src=src; offer.Dst=dst; offer.Path=path;
                        offer.Cost=costs.Quote(n,src,dst,path,graph.StepUnitsNow(path,book.Steam,book.Free,steps));
                        offer.Spare=src<0?double.PositiveInfinity:spare[src*goods+g];
                        return offer;
                    }
                    bool Worth(Candidate c,double price) => c != null && (c.Cost.Landed < price ||
                        c.Cost.CostUnit < price && Flowing(c.Nation,c.Src,c.Dst,c.Path.Good)) && !Blocked(c.Src,c.Dst,c.Path);
                    void Commit(Candidate c)
                    {
                        if(workers==1){Keep(c.Nation,c.Src,c.Dst,c.Path,c.Cost,c);return;}
                        int n=c.Nation,src=c.Src,dst=c.Dst,g=c.Path.Good;
                        // Each key is offered once and workers own disjoint goods.
                        // New rows need no insertion into the shared read-only index.
                        bool fresh=!byKey.TryGetValue(PackedKey(n,src,dst,g),out var row);
                        if(fresh)row=NewRow(n,src,dst,g,cache.KeyParts);
                        double price=dst>=0 ? book.Expected[dst*goods+g] : bids[(~dst)*goods+g];
                        Attach(row,c.Path,c.Cost,price,c);
                        if(fresh)pending[g].Add(row);
                    }
                    var ordering=Comparer<Candidate>.Create(Compare);
                    var top=new List<Candidate>();
                    var exports=new List<Candidate>();
                    var seen=new HashSet<int>();
                    var sourcePrice=new double[states];
                    var subsidy=new double[countries];
                    // Each region can use the same inland trip from a given port.
                    // Cache only scalar charges. A winning offer owns a separate route.
                    var inland=new (int Stamp,bool Reachable,double Before,double After)[states];
                    var scratchPaths=new Route[64];
                    var seaCharges=new double[ports.Length][];
                    for(int r=0;r<ports.Length;r++)seaCharges[r]=new double[ports[r].Count];
                    int stamp=0;
                    for (int g = worker; g < goods; g+=workers)
                    {
                        if (graph.ClassAt(g) == RouteUnits.Local) continue;
                        for(int s=0;s<states;s++)sourcePrice[s]=book.Expected[s*goods+g];
                        for(int n=0;n<countries;n++)subsidy[n]=posted!=null ?
                            posted.Orders[n*goods+g].Subsidy : Subsidy(n,g);
                        for(int r=0;r<ports.Length;r++)
                        {
                            if(book.Free || double.IsPositiveInfinity(costs.SourcePrice(~r,g)))continue;
                            for(int i=0;i<ports[r].Count;i++)
                            {
                                var port=ports[r][i];
                                seaCharges[r][i]=costs.SeaCharge(Tariffs.Gold,port,graph.SeaUnitsOf(g,port));
                            }
                        }
                        for (int d = 0; d < states; d++)
                        {
                            if (!InSlice(d)) continue;
                            int dn = book.Nation[d];
                            var rates=exchange[dn];
                            var factors=multiplier[dn];
                            var stamps=priced[dn];
                            double pd=sourcePrice[d];
                            // A market that locals leave short may pay up to the ceiling.
                            if(gap[d*goods+g]>FlowPlanning.Minimum)pd=Math.Max(pd,ceilings[d*goods+g]*Markets.PriceCurve.Ceiling);
                            bool plain = !book.Free && book.TradeAdvantage[dn] == 0;
                            top.Clear(); used=0;
                            stamp++;
                            double subvention=posted!=null ? posted.Orders[dn*goods+g].ImportSub :
                                Tariffs.ImportSubventionRate(dn,Law(dn),Level(dn,g,book.ImportLevel));
                            double dutyGold=0,fxGold=0;
                            bool pricedGold=false;
                            for (int r = 0; r < ports.Length; r++)
                            {
                                double price=costs.SourcePrice(~r,g);
                                if (double.IsPositiveInfinity(price)) continue;
                                if(!pricedGold)
                                {
                                    dutyGold=Math.Max(0,costs.ImportTariff(dn,Tariffs.Gold,g));
                                    fxGold=Tariffs.FxRate(book.Par,Tariffs.Gold,dn);
                                    pricedGold=true;
                                }
                                Voyage winner=null;
                                double lowest=0;
                                for(int i=0;i<ports[r].Count;i++)
                                {
                                    var port=ports[r][i];
                                    int p=port.Port;
                                    ref var trip=ref inland[p];
                                    if(trip.Stamp!=stamp)
                                    {
                                        var path=p==d ? null : paths.Path(g,p,d,null,scratchPaths);
                                        trip.Stamp=stamp;
                                        trip.Reachable=p==d || path!=null;
                                        if(p==d)trip.Before=trip.After=0;
                                        else if(path!=null)
                                            (trip.Before,trip.After)=costs.LandCharges(Tariffs.Gold,dn,path,
                                                graph.StepUnitsNow(path,book.Steam,book.Free,steps));
                                    }
                                    if(!trip.Reachable)continue;
                                    double before=trip.Before,after=trip.After;
                                    if(!book.Free)before+=seaCharges[r][i];
                                    double advantage=book.TradeAdvantage?[dn]??0;
                                    if(advantage!=0){before/=1+advantage;after/=1+advantage;}
                                    // Gold exporters pay neither export tariffs nor subsidies.
                                    double landed=Tariffs.LandedInto(price,before,after,fxGold,dutyGold,0,
                                        RouteCosts.MinimumMargin,0,subvention).landed;
                                    if(winner==null || landed<lowest){winner=port;lowest=landed;}
                                }
                                // Test eligibility only after ranking, including blocked ports.
                                if(winner==null)continue;
                                var best=Offer(dn,~r,d,g,winner);
                                if (Worth(best,pd)) top.Add(best);
                            }
                            top.Sort(ordering);
                            int valid=0;
                            bounds.Reset();
                            double bulk=graph.BulkAt(g);
                            // Most sources cost too much at any duty. Reject them with
                            // a lower bound on price and freight before the exact one,
                            // which still decides every source that is left.
                            for(int sn=0;sn<countries;sn++)
                                least[sn]=sn==dn ? rates[sn] : rates[sn]*Math.Max((1-subsidy[sn])*(1-subvention),
                                    !plain ? double.NegativeInfinity : stamps[sn]==g+1 ? factors[sn] :
                                    (1-subvention)/(1-Tariffs.ExchangeFee)-subsidy[sn]);
                            double carriage=bulk*(1-subvention)*(1-2e-9),most=pd;
                            var nations=book.Nation;
                            var column=workers>1 ? columns[(paths.Kind(g),d)] : Sources(g,d);
                            var sources=column.Src;
                            var floors=column.Floor;
                            int count=column.Count;
                            for(int i=0;i<count;i++)
                            {
                                int s=sources[i];
                                double floor=floors[i];
                                int sn = nations[s];
                                if (sourcePrice[s]*least[sn]*(1-2e-9)+floor*carriage >= most || s == d) continue;
                                double x = sourcePrice[s] * rates[sn];
                                double cut = sn == dn ? 0 : subvention;
                                if (x * (1-cut) >= pd) continue;
                                if (double.IsPositiveInfinity(floor)) continue;
                                double shipping = bulk * floor;
                                double minimum = (x * (1 - (sn == dn ? 0 : subsidy[sn])) + shipping) * (1-cut);
                                if (Cut(minimum) >= pd) continue;
                                if (plain)
                                {
                                    if (sn != dn)
                                    {
                                        if(stamps[sn]!=g+1)
                                        {
                                            double duty=Math.Max(0,costs.ImportTariff(dn,sn,g));
                                            double export=posted!=null ? posted.Orders[sn*goods+g].Export :
                                                Tariffs.ExportTariffRate(sn,Law(sn),Level(sn,g,book.ExportLevel));
                                            factors[sn]=(1+duty-cut)/(1-Tariffs.ExchangeFee)+export-subsidy[sn];
                                            stamps[sn]=g+1;
                                        }
                                        minimum=x*factors[sn]+shipping*(1-cut);
                                    }
                                    if (Cut(minimum) >= pd || (Cut(minimum + RouteCosts.MinimumMargin*x) >= pd && !Flowing(dn,s,d,g))) continue;
                                }
                                bounds.Add(minimum + RouteCosts.MinimumMargin*x,s);
                            }
                            bounds.Build();
                            double need = Math.Max(0,gap[d*goods+g]);
                            while (bounds.Pop(out double bound,out int s))
                            {
                                int cover = Covered(top,need,ref valid), limit = Math.Max(cover,KeepCount-1);
                                if (cover >= 0 && limit < top.Count && Cut(bound) > top[limit].Cost.Landed) break;
                                if (plain && spare[s*goods+g] == 0 && top.Count >= KeepCount && Cut(bound) > top[KeepCount-1].Cost.Landed)
                                {
                                    // The retained price can only fall. Later empty
                                    // sources cannot enter the top three or fill a gap.
                                    bounds.KeepStocked(spare,goods,g);
                                    continue;
                                }
                                var candidate = Offer(dn,s,d,g);
                                if (Worth(candidate,pd))
                                {
                                    int position=~top.BinarySearch(candidate,ordering);
                                    valid=Math.Min(valid,position);
                                    top.Insert(position,candidate);
                                }
                            }
                            int last = Covered(top,need,ref valid);
                            if (last < 0) last = top.Count-1;
                            for (int i = 0; i < top.Count && (i < KeepCount || i <= last); i++)
                                if (i < KeepCount || top[i].Spare > 0) Commit(top[i]);
                        }
                        for (int r = 0; r < ports.Length; r++)
                        {
                            double bid = workers>1 ? bids[r*goods+g] : Price(~r,g);
                            if (!InSlice(~r) || bid <= 0) continue;
                            exports.Clear(); used=0;
                            foreach (var port in ports[r])
                            {
                                // The browser ranks sources by a lower bound in gold. Even
                                // with free freight the bound includes the port's sea cost,
                                // so scanning every quote can select a different supplier.
                                int p = port.Port;
                                double par = book.Par?[book.Nation[p]] ?? 1;
                                double units = graph.SeaUnitsOf(g,port);
                                double sea = units > 0 ? units * costs.ServicePrice(p,RouteUnits.Sea) * par : 0;
                                double minimum = double.PositiveInfinity;
                                bounds.Reset();
                                var column=workers>1 ? columns[(paths.Kind(g),p)] : Sources(g,p);
                                var sources=column.Src;
                                var floors=column.Floor;
                                int count=column.Count;
                                for(int i=0;i<count;i++)
                                {
                                    int s=sources[i];
                                    double floor=floors[i];
                                    int sn = book.Nation[s];
                                    double x = sourcePrice[s] * (book.Par?[sn] ?? 1);
                                    double bound = x * (1 - subsidy[sn]) + sea +
                                        (s == p ? 0 : graph.BulkAt(g) * floor * par);
                                    bounds.Add(bound + RouteCosts.MinimumMargin*x,s);
                                    minimum = Math.Min(minimum,bound);
                                }
                                if (Cut(minimum) >= bid) continue;
                                bounds.Build();
                                Candidate best = null;
                                while (bounds.Pop(out double bound,out int s))
                                {
                                    if (best != null && Cut(bound) > best.Cost.Landed) break;
                                    var c = Offer(book.Nation[s],s,~r,g,port);
                                    if (c != null && (best == null || Compare(c,best) < 0)) best = c;
                                }
                                if (Worth(best,bid)) exports.Add(best);
                            }
                            seen.Clear();
                            foreach (var c in exports.OrderBy(c => c.Cost.Landed).ThenBy(c => c.Src))
                                if (seen.Add(c.Src)) Commit(c);
                        }
                    }
                }
                if(workers==1)Search(0);
                else
                {
                    System.Threading.Tasks.Parallel.For(0,workers,Search);
                    // Publish new rows in the original good and offer order.
                    foreach(var list in pending)
                    {
                        foreach(var row in list)
                        {
                            routes.Add(row);
                            changed.Add((row,0));
                        }
                        list.Clear();
                    }
                }
            }

            foreach (var (row,wasKept) in changed)
            {
                int n = row.Nation, g = row.Good, src = row.Src, dst = row.Dst;
                if (row.Kept == 0 && row.Flow > 0)
                {
                    var path = row.Path;
                    if (!Blocked(src,dst,path))
                    {
                        var quote = costs.Quote(n,src,dst,path);
                        if (Price(dst,g) >= quote.CostUnit)
                        {
                            row.Kept = 1;
                            StoreCosts(row,quote,Price(dst,g));
                        }
                    }
                }
                if (wasKept == row.Kept) continue;
                double fx = Tariffs.FxRate(book.Par,costs.NationOfEnd(src),costs.NationOfEnd(dst));
                double price=row.SrcPrice;
                new ReportEvent {
                    Kind="trade", Actor=names.Nations[n], Act=row.Kept!=0 ? "route" : "drop",
                    Target="good", Item=names.Goods[g], From=names.End(src), To=names.End(dst),
                    Amount=row.Landed, A=price, B=row.CostUnit-price*fx,
                    C=row.Tariff, D=fx, E=row.Margin
                }.Emit(reasons);
            }
            byKey.Clear();
            changed.Clear();
        }

        static List<Voyage>[] SeaPorts(NativeWorld w,GameTables t,RouteCosts.Book book)
        {
            if (!t.Has("overseas_regions") || !((w.State["continent"] as JObject)?["overseas"] is JObject ocean))
                return Array.Empty<List<Voyage>>();
            int count = w.Column<double>(ocean["purse"]).Length;
            var ports = Enumerable.Range(0,count).Select(_ => new List<Voyage>()).ToArray();
            var recipes = Recipes.Shared(t);
            int shipping = recipes.ServiceIndex("shipping");
            if (shipping < 0) return ports;
            var levels = new double[book.Nation.Length];
            foreach(var building in Transport(w).Shipping)
                foreach(var output in recipes.ForBuilding(building).Outputs)
                    if(output.IsService && output.Index==shipping)
                    {
                        levels[Scalar.Integer(building["state"])]+=Scalar.Real(building["capacity"]);
                        break;
                    }
            for (int s = 0; s < levels.Length; s++)
            {
                string zone = Scalar.Text(t["states"][s]["seaZone"]);
                if (levels[s] <= 0 || string.IsNullOrEmpty(zone)) continue;
                for (int r = 0; r < count; r++)
                    if (Scalar.OptionalReal(t["overseas_regions"][r]["sailWeeks"]?[zone]) is double weeks)
                        ports[r].Add(new Voyage { Port = s, Region = r, SailWeeks = weeks, Steam = book.Steam[s] != 0 });
            }
            return ports;
        }
    }
}
