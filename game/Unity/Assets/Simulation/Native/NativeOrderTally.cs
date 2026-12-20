using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using Ledger.Simulation.Markets;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // The worker observes bids and offers at the clearing price, before
    // rationing and sales. These observations are never written into a save.
    public static class NativeOrderTally
    {
        sealed class Item
        {
            internal readonly JObject Buy=new JObject(), Sell=new JObject();
            internal double Normal;
        }
        sealed class Week
        {
            internal int Number=-1, Nation=-1;
            internal readonly Dictionary<int,Item> Items=new Dictionary<int,Item>();
        }
        static readonly ConditionalWeakTable<NativeWorld,Week> Books=new ConditionalWeakTable<NativeWorld,Week>();

        public static void Observe(NativeWorld w,JObject scratch,OrderBook book)
        {
            var tables=NativeData.Tables(w.Data);
            int nation=tables["nations"].IndexOf(w.Nation??"");
            if (nation<0 || Convert.ToInt32(w.Column(w.State["states"]["nation"]).GetValue(book.State))!=nation) return;
            int now=(int)w.State["week"], g=book.IsService ? ~book.Item : book.Item;
            var week=Books.GetValue(w,_=>new Week());
            if (now!=week.Number || nation!=week.Nation)
            {
                week.Items.Clear(); week.Number=now; week.Nation=nation;
            }
            if (!week.Items.TryGetValue(g,out var e)) week.Items[g]=e=new Item();
            e.Normal+=book.NormalTotal;
            int professions=tables.Has("professions")?Math.Max(1,tables["professions"].Count):1;
            void Add(JObject obj,string key,double quantity)
            {
                if (quantity>0) NativeWorld.Put(obj,key,((double?)obj[key]??0)+quantity);
            }
            string Type(string table,int id) => w.State[table] is JArray a && (uint)id<a.Count ?
                (string)a[id]["type"]??"undefined" : "undefined";
            foreach (var b in book.Buyers)
            {
                string key=b.Type switch {
                    Holder.Households=>"pop|"+(b.Id%professions), Holder.Building=>"building|"+Type("buildings",b.Id),
                    Holder.Site=>"site|"+Type("sites",b.Id),Holder.Treasury=>"store|",
                    Holder.Trader=>book.IsService?"freight|":"route|"+b.Tag,_=>"holder|"+(int)b.Type };
                Add(e.Buy,key,b.Quantity);
            }
            foreach (var s in book.Sellers)
            {
                string key=s.Type switch {
                    Holder.Building=>"building|"+Type("buildings",s.Id),
                    Holder.Trader=>"import|"+book.State+"|"+s.Id,_=>"holder|"+(int)s.Type };
                Add(e.Sell,key,s.Offered);
            }
        }

        public static JObject Rows(NativeWorld w,int n,int g)
        {
            var result=new JObject { ["week"]=null,["buy"]=new JArray(),["sell"]=new JArray(),["buyTotal"]=0,["sellTotal"]=0 };
            if (!Books.TryGetValue(w,out var week) || week.Number!=(int)w.State["week"]-1 || week.Nation!=n) return result;
            result["week"]=week.Number;
            week.Items.TryGetValue(g,out var e);
            result["normalTotal"]=e?.Normal??0;
            if (e==null) return result;
            var tables=NativeData.Tables(w.Data);
            var orders=w.State["trade"]?["routes"] as JArray??new JArray();
            var owners=w.Column(w.State["states"]["nation"]);
            string Id(string table,int i,string fallback=null) => tables.Has(table) && i>=0 && i<tables[table].Count ?
                (string)tables[table][i]["id"] : fallback;
            JObject Place(int x)
            {
                if (x<0) return new JObject { ["region"]=Id("overseas_regions",~x,(~x).ToString()),["nation"]=null,["own"]=false };
                int owner=x<owners.Length?Convert.ToInt32(owners.GetValue(x)):-1;
                return new JObject { ["state"]=Id("states",x,x.ToString()),["nation"]=Id("nations",owner),["own"]=owner==n };
            }
            var pops=new JObject(); var sites=new JObject(); var exports=new JObject(); var imports=new JObject();
            var buy=new List<JObject>(); var sell=new List<JObject>();
            void Into(JObject map,string key,JObject row,double qty)
            {
                if (map[key]==null) map[key]=row;
                var r=map[key];
                NativeWorld.Put(r,"amount",((double?)r["amount"]??0)+qty);
            }
            foreach (var side in new[]{e.Buy,e.Sell})
            foreach (var entry in side.Properties())
            {
                var fields=entry.Name.Split('|');
                string kind=fields[0], a=fields[1];
                double q=(double)entry.Value;
                if (kind=="pop") Into(pops,a,new JObject { ["prof"]=Id("professions",int.Parse(a),a) },q);
                else if (kind=="site") Into(sites,a,new JObject { ["type"]=a },q);
                else if (kind=="route")
                {
                    int k=int.Parse(a);
                    int? dst=(uint)k<orders.Count?(int?)orders[k]["dst"]:null;
                    Into(exports,dst?.ToString()??"undefined",dst.HasValue?Place(dst.Value):new JObject { ["state"]=null },q);
                }
                else if (kind=="import")
                {
                    int s=int.Parse(a), trader=int.Parse(fields[2]);
                    var land=orders.Where(r=>(int)r["dst"]==s && (int)r["good"]==g && (int)r["nation"]==trader && (double)r["flow"]>0).ToList();
                    double total=land.Sum(r=>(double)r["flow"]);
                    if (total<=0) Into(imports,"none",new JObject { ["state"]=null },q);
                    else foreach (var r in land) Into(imports,r["src"].ToString(),Place((int)r["src"]),q*(double)r["flow"]/total);
                }
                else
                {
                    var row=new JObject { ["kind"]=kind=="holder"?"other":kind,["amount"]=q };
                    if (kind=="holder") row["holder"]=int.Parse(a);
                    if (kind=="building") row["type"]=a;
                    (ReferenceEquals(side,e.Buy)?buy:sell).Add(row);
                }
            }
            void Group(List<JObject> rows,string kind,JObject map)
            {
                if (!map.HasValues) return;
                var parts=new JArray(map.Properties().Select(p=>p.Value).OrderByDescending(x=>(double)x["amount"]));
                rows.Add(new JObject { ["kind"]=kind,["amount"]=parts.Sum(x=>(double)x["amount"]),["parts"]=parts });
            }
            Group(buy,"pops",pops); Group(buy,"sites",sites); Group(buy,"exports",exports); Group(sell,"imports",imports);
            void Write(string name,List<JObject> rows)
            {
                var sorted=new JArray(rows.OrderByDescending(x=>(double)x["amount"]));
                result[name]=sorted; result[name+"Total"]=sorted.Sum(x=>(double)x["amount"]);
            }
            Write("buy",buy); Write("sell",sell);
            return result;
        }
    }
}
