using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // What each source or buyer would pay at the flat fee. Built only for the
    // Trade screen.
    internal static class FlatQuotes
    {
        internal static JArray Desk(NativeWorld w,int n,IEnumerable<int> ids,bool[] importsOnly)
        {
            var t=NativeData.Tables(w.Data);
            var result=new JArray();
            var book=NativeRoutes.Book(w);
            var mine=Enumerable.Range(0,book.Nation.Length).Where(s=>book.Nation[s]==n).ToArray();
            if(mine.Length==0)return result;
            var graph=RouteUnits.For(t);
            var costs=new RouteCosts(t,graph,book);
            var shortage=new Shortage(w);
            var blocks=shortage.Blocks;
            var infra=shortage.Infra;
            blocks.Overseas(t);
            var (spare,gap)=NativeTraders.InventoryValues(w);
            var trade=w.State["trade"];
            var list=ShipmentList.Get(w);
            var live=new Dictionary<(int,int,int,int),double>(list.Count);
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                var key=(r.Nation,r.Src,r.Dst,r.Good);
                live.TryGetValue(key,out double prev);
                live[key]=prev+r.Bought;
            }
            int width=t["goods"].Count;
            string End(int s) => s<0 ? (string)t["overseas_regions"][~s]["id"] : (string)t["states"][s]["id"];
            string Nation(int i) => (string)t["nations"][i]["id"];
            foreach(int g in ids)
            {
                if(g<0 || g>=width || graph.ClassAt(g)==RouteUnits.Local)continue;
                int Cell(int s) => s*width+g;
                bool needImports=importsOnly==null || importsOnly[g];
                bool needExports=importsOnly==null || !importsOnly[g];
                int into=needImports ? mine.OrderByDescending(s=>gap[Cell(s)]).ThenByDescending(s=>book.Expected[Cell(s)]).First() : -1;
                int from=needExports ? mine.OrderByDescending(s=>spare[Cell(s)]).ThenBy(s=>book.Expected[Cell(s)]).First() : -1;
                var imports=new List<JObject>();
                var exports=new List<JObject>();
                var best=new Dictionary<(bool importing,int partner,int region),(int index,double landed)>();
                void Offer(bool importing,int src,int dst)
                {
                    int region=src<0 ? ~src : dst<0 ? ~dst : -1;
                    int sn=src<0 ? Tariffs.Gold : book.Nation[src], dn=dst<0 ? Tariffs.Gold : book.Nation[dst];
                    int trader=dst<0 ? n : dn;
                    // The end that keeps this good from moving, if any.
                    int noPort=-1;
                    if(region>=0)
                    {
                        int state=src<0 ? dst : src;
                        if(blocks.Sail[blocks.Of[state]*blocks.Regions+region]<0)
                        {
                            if(blocks.PortState[blocks.Of[state]]>=0 || !shortage.Coastal(state))return;
                            noPort=state;
                        }
                    }
                    else if(!blocks.Reach(blocks.Of[src],blocks.Of[dst]))
                    {
                        noPort=blocks.PortState[blocks.Of[dst]]<0 ? dst : src;
                        if(!shortage.Coastal(noPort))return;
                    }
                    double price=src<0 ? costs.SourcePrice(src,g) : book.Expected[Cell(src)];
                    double bulk=graph.BulkAt(g);
                    double before=src<0 ? 0 : bulk*infra.Half[src], after=dst<0 ? 0 : bulk*infra.Half[dst];
                    var c=PoolPlanner.Duties(costs,book,width,sn,dn,g);
                    double fx=Tariffs.FxRate(book.Par,sn,dn);
                    var parts=sn==dn ? (border:price+before,duty:0d,sub:0d,margin:RouteCosts.MinimumMargin*price,
                            landed:price+before+after+RouteCosts.MinimumMargin*price) :
                        Tariffs.LandedInto(price,before,after,fx,c.Tariff,c.Subsidy,RouteCosts.MinimumMargin,c.ExpTariff,c.ImpSub);
                    double k=Tariffs.FxRate(book.Par,dn,n), x=price*(sn==dn ? 1 : fx);
                    var best_=(importing,importing ? sn : dn,region);
                    double landed=parts.landed*k;
                    var side=importing ? imports : exports;
                    bool found=best.TryGetValue(best_,out var previous);
                    if(found && previous.landed<=landed)return;
                    best[best_]=(found ? previous.index : side.Count,landed);
                    const double fee=1/(1-Tariffs.ExchangeFee);
                    var cost=new JObject { ["src"]=x*k,
                        ["freight"]=(sn==dn ? before+after : before*fx*fee+after)*k,
                        ["fee"]=sn==dn ? 0 : x*(fee-1)*k, ["impDuty"]=c.Tariff*parts.border*k,
                        ["expDuty"]=c.ExpTariff*x*k, ["sub"]=(c.Subsidy*x+c.ImpSub*parts.border)*k,
                        ["margin"]=RouteCosts.MinimumMargin*x*k };
                    double buyer=dst<0 ? NativeRoutes.Bid(w,~dst,g) : book.Expected[Cell(dst)];
                    var block=Tariffs.BlockedBy(t,trade["overrides"] as JArray,trade["exceptions"] as JArray,null,
                        sn,dn,src,g,null);
                    JObject Build(int state)
                    {
                        string type=noPort==state ? "port" : shortage.Relief(state);
                        return type==null ? null : new JObject { ["build"]=type,["state"]=End(state),
                            ["mine"]=book.Nation[state]==n,["service"]=noPort==state ? "port" : "infrastructure" };
                    }
                    int full=dst>=0 && infra.Full(dst) ? dst : src>=0 && infra.Full(src) ? src : -1;
                    live.TryGetValue((trader,src,dst,g),out double flow);
                    var offer=new JObject { ["src"]=End(src), ["dst"]=End(dst), ["parts"]=cost, ["landed"]=landed,
                        ["buyer"]=buyer*k, ["pay"]=(buyer-parts.landed)*k, ["block"]=block, ["flow"]=flow,
                        ["noPort"]=noPort>=0, ["full"]=full>=0,
                        ["missing"]=noPort>=0 ? Build(noPort) : full>=0 ? Build(full) : null,
                        ["partner"]=region>=0 ? null : Nation(importing ? sn : dn), ["region"]=region>=0 };
                    if(found)side[previous.index]=offer; else side.Add(offer);
                }
                if(needImports)for(int s=0;s<book.Nation.Length;s++)if(s!=into && book.Nation[s]>=0)Offer(true,s,into);
                if(needExports)for(int s=0;s<book.Nation.Length;s++)if(book.Nation[s]!=n && book.Nation[s]>=0)Offer(false,from,s);
                for(int r=0;r<blocks.Regions;r++)
                {
                    if(needImports && costs.SourcePrice(~r,g)<double.PositiveInfinity)Offer(true,~r,into);
                    if(needExports && NativeRoutes.Bid(w,r,g)>0)Offer(false,from,~r);
                }
                JArray Sort(List<JObject> rows) => new JArray(rows.OrderByDescending(q=>Scalar.Real(q["pay"])));
                var item=new JObject { ["good"]=t["goods"][g]["id"] };
                if(needImports)item["imp"]=new JObject { ["at"]=End(into), ["need"]=Math.Max(0,gap[Cell(into)]), ["quotes"]=Sort(imports) };
                if(needExports)item["exp"]=new JObject { ["at"]=End(from), ["spare"]=spare[Cell(from)], ["quotes"]=Sort(exports) };
                result.Add(item);
            }
            return result;
        }
    }
}
