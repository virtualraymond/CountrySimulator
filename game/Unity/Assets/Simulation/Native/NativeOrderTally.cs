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
        sealed class Side : Dictionary<(string Kind,int Id,int Trader,string Type),double>
        {
            internal void Record(double quantity,string kind,int id=0,int trader=0,string type=null)
            {
                if(!(quantity>0))return;
                var key=(kind,id,trader,type);
                TryGetValue(key,out double old);
                this[key]=old+quantity;
            }
        }
        sealed class Item
        {
            internal readonly Side Buy=new Side(), Sell=new Side();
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
            if (nation<0 || w.Column<int>(w.State["states"]["nation"])[book.State]!=nation) return;
            int now=Scalar.Integer(w.State["week"]), g=book.IsService ? ~book.Item : book.Item;
            var week=Books.GetValue(w,_=>new Week());
            if (now!=week.Number || nation!=week.Nation)
            {
                week.Items.Clear(); week.Number=now; week.Nation=nation;
            }
            if (!week.Items.TryGetValue(g,out var e)) week.Items[g]=e=new Item();
            e.Normal+=book.NormalTotal;
            int professions=tables.Has("professions")?Math.Max(1,tables["professions"].Count):1;
            string Type(string table,int id) => w.State[table] is JArray a && (uint)id<a.Count ?
                Scalar.Text(a[id]["type"])??"undefined" : "undefined";
            foreach (ref readonly var b in book.Buyers)
            {
                switch(b.Type)
                {
                    case Holder.Households:e.Buy.Record(b.Quantity,"pop",b.Id%professions);break;
                    case Holder.Building:e.Buy.Record(b.Quantity,"building",type:Type("buildings",b.Id));break;
                    case Holder.Site:e.Buy.Record(b.Quantity,"site",type:Type("sites",b.Id));break;
                    case Holder.Treasury:e.Buy.Record(b.Quantity,"store");break;
                    case Holder.Trader:
                        if(book.IsService)e.Buy.Record(b.Quantity,"freight");
                        else e.Buy.Record(b.Quantity,"route",b.Tag);
                        break;
                    default:e.Buy.Record(b.Quantity,"holder",(int)b.Type);break;
                }
            }
            foreach (ref readonly var s in book.Sellers)
            {
                switch(s.Type)
                {
                    case Holder.Building:e.Sell.Record(s.Offered,"building",type:Type("buildings",s.Id));break;
                    case Holder.Trader:e.Sell.Record(s.Offered,"import",book.State,s.Id);break;
                    default:e.Sell.Record(s.Offered,"holder",(int)s.Type);break;
                }
            }
        }

        public static JObject Rows(NativeWorld w,int n,int g)
        {
            var result=new JObject { ["week"]=null,["buy"]=new JArray(),["sell"]=new JArray(),["buyTotal"]=0,["sellTotal"]=0 };
            if (!Books.TryGetValue(w,out var week) || week.Number!=Scalar.Integer(w.State["week"])-1 || week.Nation!=n) return result;
            result["week"]=week.Number;
            week.Items.TryGetValue(g,out var e);
            result["normalTotal"]=e?.Normal??0;
            if (e==null) return result;
            var tables=NativeData.Tables(w.Data);
            var orders=TradeRows.Get(w);
            var owners=w.Column(w.State["states"]["nation"]);
            string Id(string table,int i,string fallback=null) => tables.Has(table) && i>=0 && i<tables[table].Count ?
                Scalar.Text(tables[table][i]["id"]) : fallback;
            JObject Place(int x)
            {
                if (x<0) return new JObject { ["region"]=Id("overseas_regions",~x,(~x).ToString()),["nation"]=null,["own"]=false };
                int owner=x<owners.Length?NativeWorld.IntegerAt(owners, x):-1;
                return new JObject { ["state"]=Id("states",x,x.ToString()),["nation"]=Id("nations",owner),["own"]=owner==n };
            }
            var pops=new JObject(); var sites=new JObject(); var exports=new JObject(); var imports=new JObject();
            var buy=new List<JObject>(); var sell=new List<JObject>();
            void Into(JObject map,string key,JObject row,double qty)
            {
                if (map[key]==null) map[key]=row;
                var r=map[key];
                NativeWorld.Put(r,"amount",(Scalar.OptionalReal(r["amount"])??0)+qty);
            }
            foreach (var side in new[]{e.Buy,e.Sell})
            foreach (var entry in side)
            {
                var (kind,id,traderId,type)=entry.Key;
                string a=type??id.ToString();
                double q=entry.Value;
                if (kind=="pop") Into(pops,a,new JObject { ["prof"]=Id("professions",id,a) },q);
                else if (kind=="site") Into(sites,a,new JObject { ["type"]=a },q);
                else if (kind=="route")
                {
                    int k=id;
                    int? dst=(uint)k<orders.Count?(int?)orders[k].Dst:null;
                    Into(exports,dst?.ToString()??"undefined",dst.HasValue?Place(dst.Value):new JObject { ["state"]=null },q);
                }
                else if (kind=="import")
                {
                    int s=id, trader=traderId;
                    var land=orders.Where(r=>r.Dst==s && r.Good==g && r.Nation==trader && r.Flow>0).ToList();
                    double total=land.Sum(r=>r.Flow);
                    if (total<=0) Into(imports,"none",new JObject { ["state"]=null },q);
                    else foreach (var r in land) Into(imports,r.Src.ToString(),Place(r.Src),q*r.Flow/total);
                }
                else
                {
                    var row=new JObject { ["kind"]=kind=="holder"?"other":kind,["amount"]=q };
                    if (kind=="holder") row["holder"]=id;
                    if (kind=="building") row["type"]=a;
                    (ReferenceEquals(side,e.Buy)?buy:sell).Add(row);
                }
            }
            void Group(List<JObject> rows,string kind,JObject map)
            {
                if (!map.HasValues) return;
                var parts=new JArray(map.Properties().Select(p=>p.Value).OrderByDescending(x=>Scalar.Real(x["amount"])));
                rows.Add(new JObject { ["kind"]=kind,["amount"]=parts.Sum(x=>Scalar.Real(x["amount"])),["parts"]=parts });
            }
            Group(buy,"pops",pops); Group(buy,"sites",sites); Group(buy,"exports",exports); Group(sell,"imports",imports);
            void Write(string name,List<JObject> rows)
            {
                var sorted=new JArray(rows.OrderByDescending(x=>Scalar.Real(x["amount"])));
                result[name]=sorted; result[name+"Total"]=sorted.Sum(x=>Scalar.Real(x["amount"]));
            }
            Write("buy",buy); Write("sell",sell);
            return result;
        }
    }
}
