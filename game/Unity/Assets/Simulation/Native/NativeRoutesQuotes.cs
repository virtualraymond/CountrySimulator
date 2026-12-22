using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeRoutes
    {
        public static JArray TradeDesk(NativeWorld w, int n, JArray goods)
        {
            var t = NativeData.Tables(w.Data);
            var ids = goods.Values<string>().Where(x => x != null).Select(t["goods"].IndexOf).Where(x => x >= 0).Take(40);
            return DeskQuotes(w,n,ids,null);
        }

        // The ranked desk selects one direction per good. Public queries need both.
        internal static JArray DeskQuotes(NativeWorld w,int n,IEnumerable<int> ids,bool[] importsOnly)
        {
            var t = NativeData.Tables(w.Data);
            var quotes = QuoteTrade(w,n,ids,importsOnly);
            var nations = w.Column<int>(w.State["states"]["nation"]);
            var modes = new[] {"road","river","canal","rail","coast","sea"};
            foreach (var item in quotes)
            {
                item["good"] = t["goods"][Scalar.Integer(item["good"])]["id"];
                foreach (var dir in new[] {"imp","exp"})
                {
                    var side = item[dir];
                    if (side == null) continue;
                    side["at"] = End(t,Scalar.Integer(side["at"]));
                    foreach (var q in side["quotes"])
                    {
                        q["src"] = End(t,Scalar.Integer(q["src"])); q["dst"] = End(t,Scalar.Integer(q["dst"]));
                        bool region = Scalar.Integer(q["region"]) >= 0;
                        q["region"] = region;
                        q["partner"] = region ? null : t["nations"][Scalar.Integer(q["partner"])]["id"];
                        int s = Scalar.Integer(q["dear"]["state"]);
                        q["dear"] = s < 0 ? null : new JObject { ["state"] = End(t,s), ["mine"] = nations[s] == n,
                            ["mode"] = modes[Scalar.Integer(q["dear"]["mode"])] };
                    }
                }
            }
            return quotes;
        }

        public static JArray QuoteTrade(NativeWorld w,int n,IEnumerable<int> goods) =>
            QuoteTrade(w,n,goods,null);

        static JArray QuoteTrade(NativeWorld w,int n,IEnumerable<int> goods,bool[] importsOnly)
        {
            var t = NativeData.Tables(w.Data);
            var result = new JArray();
            var book = Book(w);
            var mine = Enumerable.Range(0,book.Nation.Length).Where(s => book.Nation[s] == n).ToArray();
            if (mine.Length == 0) return result;
            var graph = RouteUnits.For(t);
            var costs = new RouteCosts(t,graph,book);
            var paths = new NativePaths(w,book);
            var carriers = FreightGap.Read(w,graph,book,n);
            var ports = SeaPorts(w,t,book);
            var (spare,gap) = NativeTraders.InventoryValues(w);
            var trade = w.State["trade"];
            var closed = Values<byte>(w,(w.State["legs"] as JObject)?["closed"]);
            var live = new Dictionary<(int,int,int,int),TradeRow>(TradeRows.Get(w).Count);
            foreach (var r in TradeRows.Get(w)) live[(r.Nation,r.Src,r.Dst,r.Good)] = r;
            int width = t["goods"].Count;
            var scratch = new RouteUnits.Route();
            var steps = new RouteUnits.Steps();
            double Convert(int nation) => Tariffs.FxRate(book.Par,nation,n);
            foreach (int g in goods)
            {
                if (g < 0 || g >= width || graph.ClassAt(g) == RouteUnits.Local) continue;
                int Cell(int s) => s*width + g;
                bool needImports = importsOnly == null || importsOnly[g];
                bool needExports = importsOnly == null || !importsOnly[g];
                if (needImports) paths.PrepareGood(g);
                int into = needImports ? mine.OrderByDescending(s => gap[Cell(s)]).ThenByDescending(s => book.Expected[Cell(s)]).First() : -1;
                int from = needExports ? mine.OrderByDescending(s => spare[Cell(s)]).ThenBy(s => book.Expected[Cell(s)]).First() : -1;
                var imports = new List<JObject>();
                var exports = new List<JObject>();
                var best = new Dictionary<(bool importing,int partner,int region),(int index,double landed)>();
                void Offer(bool importing,int src,int dst,RouteUnits.Voyage sea = null)
                {
                    var side = importing ? imports : exports;
                    int a = src < 0 ? sea.Port : src, b = dst < 0 ? sea.Port : dst;
                    var route = a == b ? new RouteUnits.Route { Good = g } : paths.Path(g,a,b,scratch);
                    if (route == null) return;
                    route.Sea = sea;
                    int sn = costs.NationOfEnd(src), dn = costs.NationOfEnd(dst), trader = dst < 0 ? n : dn;
                    int partner = importing ? sn : dn, region = sea?.Region ?? -1;
                    graph.StepUnitsNow(route,book.Steam,book.Free,steps);
                    var c = costs.Quote(trader,src,dst,route,steps);
                    double k = Convert(dn), x = c.SrcPrice*c.Fx;
                    var key = (importing,partner,region);
                    double landed = c.Landed*k;
                    bool found = best.TryGetValue(key,out var previous);
                    if (found && previous.landed <= landed) return;
                    best[key] = (found ? previous.index : side.Count,landed);
                    const double fee = 1 / (1-Tariffs.ExchangeFee);
                    var parts = new JObject { ["src"] = x*k,
                        ["freight"] = (sn == dn ? c.Before + c.After : c.Before*c.Fx*fee + c.After)*k,
                        ["fee"] = sn == dn ? 0 : x*(fee-1)*k, ["impDuty"] = c.Tariff*c.Border*k,
                        ["expDuty"] = c.ExpTariff*x*k, ["sub"] = (c.Subsidy*x + c.ImpSub*c.Border)*k,
                        ["margin"] = RouteCosts.MinimumMargin*x*k };
                    int state = -1, mode = -1;
                    double top = 0;
                    void Charge(int s,int m,double units)
                    {
                        double price = units * costs.ServicePrice(s,m) * Convert(book.Nation[s]);
                        if (price > top) { top = price; state = s; mode = m; }
                    }
                    for (int i = 0; i < route.Legs.Length; i++) Charge(steps.Start[i],route.Modes[i],steps.Plan[i]);
                    if (sea != null) Charge(sea.Port,RouteUnits.Sea,graph.SeaUnitsOf(g,sea));
                    double buyer = dst < 0 ? Bid(w,~dst,g) : book.Expected[Cell(dst)];
                    live.TryGetValue((trader,src,dst,g),out var old);
                    var block = Tariffs.BlockedBy(t,trade["overrides"] as JArray,trade["exceptions"] as JArray,closed,
                        sn,dn,src,g,null) ?? ClosedLandLeg(closed,route);
                    var offer = new JObject { ["src"]=src, ["dst"]=dst, ["parts"]=parts, ["landed"]=landed,
                        ["buyer"]=buyer*k, ["pay"]=(buyer-c.Landed)*k, ["block"]=block,
                        ["flow"]=old?.Flow ?? 0, ["turned"]=old?.FreightWait ?? 0,
                        ["missing"]=carriers?.Report(t,carriers.Weakest(route,steps,graph.SeaUnitsOf(g,sea),old?.FreightWait>.01)),
                        ["dear"]=new JObject { ["state"]=state, ["mode"]=mode }, ["partner"]=partner, ["region"]=region };
                    if (found) side[previous.index] = offer; else side.Add(offer);
                }
                if (needImports)
                    for (int s=0;s<book.Nation.Length;s++) if (s != into) Offer(true,s,into);
                if (needExports)
                    for (int s=0;s<book.Nation.Length;s++) if (book.Nation[s] != n) Offer(false,from,s);
                for (int r=0;r<ports.Length;r++)
                {
                    if (ports[r].Count == 0) continue;
                    bool buy = needImports && costs.SourcePrice(~r,g) < double.PositiveInfinity;
                    bool sell = needExports && Bid(w,r,g) > 0;
                    foreach (var port in ports[r])
                    {
                        if (buy) Offer(true,~r,into,port);
                        if (sell) Offer(false,from,~r,port);
                    }
                }
                JArray Sort(List<JObject> list) => new JArray(list.OrderByDescending(q => Scalar.Real(q["pay"])));
                var item = new JObject { ["good"]=g };
                if (needImports) item["imp"]=new JObject { ["at"]=into, ["need"]=Math.Max(0,gap[Cell(into)]), ["quotes"]=Sort(imports) };
                if (needExports) item["exp"]=new JObject { ["at"]=from, ["spare"]=spare[Cell(from)], ["quotes"]=Sort(exports) };
                result.Add(item);
            }
            return result;
        }
    }
}
