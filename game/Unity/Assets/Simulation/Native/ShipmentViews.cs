using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // This week's shipments as report rows. Built only when a screen asks.
    internal static class ShipmentViews
    {
        internal static string Key(in Shipment r) => r.Nation+":"+r.Src+":"+r.Dst+":"+r.Good;

        // Both halves of the fee for one unit, in the buyer's money.
        internal static double Fee(in Shipment r,RouteUnits units,double[] par,int[] owners)
        {
            int from=r.Src<0 ? Tariffs.Gold : owners[r.Src], to=r.Dst<0 ? Tariffs.Gold : owners[r.Dst];
            return units.BulkAt(r.Good)*(r.HalfOut*Tariffs.FxRate(par,from,to)+r.HalfIn);
        }

        internal static JArray Rows(NativeWorld w,int good=-1,int state=-1,string key=null,bool overseas=false)
        {
            var rows=new JArray();
            if(w.State["trade"]==null)return rows;
            var units=RouteUnits.For(NativeData.Tables(w.Data));
            var owners=w.Column<int>(w.State["states"]["nation"]);
            var par=w.State["nations"]["par"] is JObject marker ? w.Column<double>(marker) : null;
            var list=ShipmentList.Get(w);
            for(int k=0;k<list.Count;k++)
            {
                ref var r=ref list.Rows[k];
                if(good>=0 && r.Good!=good || state>=0 && r.Src!=state && r.Dst!=state ||
                    overseas && r.Src>=0 && r.Dst>=0 || key!=null && Key(r)!=key)continue;
                double fee=Fee(r,units,par,owners);
                rows.Add(new JObject { ["key"]=Key(r),["src"]=r.Src,["dst"]=r.Dst,["good"]=r.Good,["nation"]=r.Nation,
                    ["order"]=r.Order,["bought"]=r.Bought,["flow"]=r.Bought,["shipped"]=r.Bought,["avg"]=r.Bought,
                    ["freightUnit"]=fee,["landed"]=r.Landed,["tariff"]=r.Tariff,["border"]=r.Border,
                    ["srcPrice"]=r.SrcPrice,["lag"]=r.Lag,["subsidy"]=r.Subsidy,["expTariff"]=r.ExpTariff,["impSub"]=r.ImpSub });
            }
            return rows;
        }
    }
}
