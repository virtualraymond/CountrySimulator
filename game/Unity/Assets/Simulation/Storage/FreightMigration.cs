using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Upgrade a campaign saved with weekly freight routes, rail lines on legs
    // and wagon yards. A campaign that has planned a week of flat freight
    // carries state infrastructure and is left alone. Everything here reads the
    // old columns directly, so the retired routing classes are not needed.
    internal static class FreightMigration
    {
        internal static bool Needed(JObject state) => state["infra"]==null;

        // Queued commands name states only, and nothing can build a wagon yard.
        internal static void Commands(JObject root)
        {
            if(!(root["inbox"] is JArray inbox))return;
            foreach(var command in inbox.ToList())
            {
                var args=command["args"] as JObject;
                if((string)command["kind"] is "close_leg" or "debug_free_freight" || (string)args?["type"]=="wagonyard"){command.Remove();continue;}
                args?.Remove("leg");
                args?.Remove("end");
            }
        }

        internal static void Run(NativeWorld w)
        {
            WaitingGoods(w);
            RailOrders(w);
            Track(w);
            Closures(w);
            WagonYards(w);
        }

        // Bought goods that found no carrier are already on the source shelf.
        // Their merchant takes them into stock there.
        static void WaitingGoods(NativeWorld w)
        {
            if(!(w.State["trade"]?["routes"] is JArray routes) || routes.Count==0)return;
            int G=Scalar.Integer(w.State["dims"]["nGoods"]), S=Scalar.Integer(w.State["dims"]["nStates"]);
            var held=w.TradeValues(w.State["trade"]["held"]);
            foreach(var route in routes)
            {
                double waiting=Scalar.OptionalReal(route["waiting"])??0;
                int source=Scalar.OptionalInteger(route["src"])??-1;
                if(waiting>0 && source>=0)
                    held[Scalar.Integer(route["nation"])*S*G+source*G+Scalar.Integer(route["good"])]+=waiting;
            }
            routes.Clear();
        }

        static bool Flag(JToken token) => Scalar.OptionalFlag(token)??false;

        // A line under construction becomes a state railway of whole levels.
        // Every amount still to be done or delivered scales with it, so the
        // finished share stays. Money already paid does not move.
        static void RailOrders(NativeWorld w)
        {
            if(w.State["sites"] is JArray sites)
                foreach(JObject site in sites)
                {
                    bool line=Scalar.OptionalInteger(site["leg"])>=0;
                    site.Remove("leg");
                    site.Remove("end");
                    if(!line || Flag(site["done"]) || Flag(site["abandoned"]))continue;
                    double size=Scalar.Real(site["size"]), k=Math.Max(1,Math.Floor(size+.5))/size;
                    if(!(size>0) || k==1)continue;
                    void Scale(JObject row,string key)
                    {
                        if(Scalar.OptionalReal(row?[key]) is double value)row[key]=value*k;
                    }
                    foreach(string key in new[]{"size","sizeAll","cost","crewWeeks","workDone"})Scale(site,key);
                    foreach(string key in new[]{"mat","got","skip","want","gotWeek"})
                        if(site[key] is JObject goods)
                            foreach(var good in goods.Properties().ToList())Scale(goods,good.Name);
                    double rate=Scalar.OptionalReal(site["rate"])??0;
                    if(rate>0)site["weeks"]=Math.Max(1,Math.Ceiling(Scalar.Real(site["crewWeeks"])/rate));
                }
            if(w.State["fiscal"]?["queue"] is JArray queue)
                foreach(JObject order in queue.ToList())
                {
                    order.Remove("leg");
                    order.Remove("end");
                    if((string)order["type"]=="wagonyard")order.Remove();
                }
        }

        // Track that a construction site finished has its railway building
        // already: the site opened the levels in one end state and recorded the
        // same share in railOwn. Only opening track, with no share recorded and
        // no railway in either end state, needs levels of its own.
        static void Track(NativeWorld w)
        {
            var legs=w.State["legs"] as JObject;
            if(!(legs?["railLevels"] is JObject marker))return;
            var t=NativeData.Tables(w.Data);
            var levels=w.Column<double>(marker);
            var own=legs["railOwn"] is JObject shares ? w.Column<double>(shares) : null;
            var buildings=(JArray)w.State["buildings"];
            var standing=new HashSet<int>();
            foreach(var b in buildings)
                if((string)b["type"]=="railway" && !Flag(b["closed"]))standing.Add(Scalar.Integer(b["state"]));
            var added=new SortedDictionary<int,double>();
            for(int l=0;l<levels.Length;l++)
            {
                if(!(levels[l]>0) || own!=null && own[2*l]+own[2*l+1]>0)continue;
                int from=t["states"].IndexOf((string)t["legs"][l]["from"]), to=t["states"].IndexOf((string)t["legs"][l]["to"]);
                if(from<0 || standing.Contains(from) || standing.Contains(to))continue;
                added.TryGetValue(from,out double sum);
                added[from]=sum+Math.Max(1,Math.Floor(levels[l]+.5));
            }
            var owner=w.Column<int>(w.State["states"]["nation"]);
            foreach(var row in added)
                if(owner[row.Key]>=0)NativeConstruction.StateTrack(w,row.Key,owner[row.Key],row.Value);
        }

        static void Closures(NativeWorld w)
        {
            if(w.State["trade"]?["overrides"] is JArray orders)
                foreach(var order in orders.ToList())
                    if((string)order["kind"]=="close_leg")order.Remove();
            if(w.State["legs"]?["closed"] is JObject marker)
            {
                var closed=w.Column(marker);
                Array.Clear(closed,0,closed.Length);
            }
        }

        static void WagonYards(NativeWorld w)
        {
            var reasons=new JArray();
            var scratch=new JObject();
            if(w.State["sites"] is JArray sites)
                for(int i=0;i<sites.Count;i++)
                    if((string)sites[i]["type"]=="wagonyard" && !Flag(sites[i]["done"]))
                        NativeFirms.AbandonSite(w,reasons,scratch,i);
            var buildings=(JArray)w.State["buildings"];
            for(int i=0;i<buildings.Count;i++)
                if((string)buildings[i]["type"]=="wagonyard")Close(w,reasons,scratch,i);
        }

        // The yard closes as any scrapped building does: the treasury pays its
        // own debts, overdrafts are covered and other debt is written off. Its
        // workers leave at the next labour week. What is left goes to the
        // owners in proportion to their levels.
        static void Close(NativeWorld w,JArray reasons,JObject scratch,int i)
        {
            var b=(JObject)w.State["buildings"][i];
            int state=Scalar.Integer(b["state"]), home=w.Column<int>(w.State["states"]["nation"])[state];
            var owners=new List<(int Type,int Id,double Levels,JObject Share)>();
            bool closed=Flag(b["closed"]);
            if(!closed)
            {
                NativeFirms.ReconcileCash(b);
                var shares=NativeFirms.NormShares(w,b);
                if(shares.Count>1)
                    foreach(JObject share in shares)
                        owners.Add((Scalar.Integer(share["type"]),Scalar.Integer(share["id"]),Scalar.Real(share["lv"]),share));
            }
            if(owners.Count==0)
                owners.Add((Scalar.OptionalInteger(b["ownerType"])??NativeMoney.Owners,
                    Scalar.OptionalInteger(b["ownerNation"])??home,1,null));
            if(!closed)NativeFirms.Scrap(w,reasons,scratch,i);

            double cash=Math.Max(0,Scalar.OptionalReal(b["cash"])??0), left=cash;
            void Pay((int Type,int Id,double Levels,JObject Share) owner,double amount)
            {
                if(amount>0)NativeTrade.PayAcross(w,reasons,scratch,NativeMoney.Building,i,owner.Type,owner.Id,amount);
            }
            if(owners.Count>1)
                foreach(var owner in owners)
                {
                    double amount=Math.Min(left,Math.Max(0,Scalar.OptionalReal(owner.Share["cash"])??0));
                    Pay(owner,amount);
                    left-=amount;
                }
            Pay(owners[0],left);

            Stock(w,reasons,scratch,b,state,home,owners);
        }

        // Private owners keep goods as their nation's merchant stock in the same
        // state. A treasury has no merchant stock: the local merchants buy its
        // share at the local price, converting the money for a foreign one.
        // Buildings are held only by private owners and treasuries.
        static void Stock(NativeWorld w,JArray reasons,JObject scratch,JObject b,int state,int home,List<(int Type,int Id,double Levels,JObject Share)> owners)
        {
            NativeWorld.Shelf.Restore(b,b);
            var t=NativeData.Tables(w.Data);
            int G=Scalar.Integer(w.State["dims"]["nGoods"]), S=Scalar.Integer(w.State["dims"]["nStates"]);
            var stocks=w.State["stocks"];
            var held=w.TradeValues(w.State["trade"]["held"]);
            double total=owners.Sum(x=>x.Levels);
            foreach(string key in new[]{"inStock","held"})
            {
                if(!(b[key] is JObject goods))continue;
                foreach(var item in goods.Properties())
                {
                    double quantity=Scalar.Real(item.Value);
                    int good=t["goods"].IndexOf(item.Name);
                    if(good<0 || quantity==0)continue;
                    int cell=state*G+good;
                    if(key=="inStock")
                    {
                        w.Column<double>(stocks["inQty"])[cell]-=quantity;
                        w.Column<double>(stocks["qty"])[cell]+=quantity;
                    }
                    foreach(var owner in owners)
                    {
                        double part=owners.Count==1 ? quantity : quantity*owner.Levels/total;
                        int n=owner.Type==NativeMoney.Owners ? owner.Id : home;
                        held[n*S*G+cell]+=part;
                        if(owner.Type!=NativeMoney.Owners)
                            NativeTrade.PayAcross(w,reasons,scratch,NativeMoney.Trader,n,owner.Type,owner.Id,
                                part*w.Column<double>(w.State["markets"]["price"])[cell]);
                    }
                }
                goods.RemoveAll();
            }
        }
    }

    public static partial class NativeConstruction
    {
        // Opening rail track as a government railway: no price paid, no debt.
        internal static void StateTrack(NativeWorld w,int state,int nation,double levels)
        {
            var site=new JObject { ["id"]="track",["type"]="railway",["state"]=state,["owner"]=nation,
                ["ownerType"]=w.State["fiscal"] is JObject ? NativeMoney.Treasury : NativeMoney.Owners,["purpose"]="state" };
            NewBuilding(w,site,levels,0,null);
        }
    }
}
