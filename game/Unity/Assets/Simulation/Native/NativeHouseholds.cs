using System;
using Newtonsoft.Json.Linq;
using Ledger.Simulation.Markets;

namespace Ledger.Simulation
{
    public static partial class NativeHouseholds
    {
        static double[] Values(NativeWorld w, JToken marker)
        {
            if (marker == null || marker.Type == JTokenType.Null) return null;
            if (marker is JArray a) return a.ToObject<double[]>();
            var array = w.Column(marker);
            return NativeWorld.Numbers(array);
        }

        static void Copy(NativeWorld w,JToken target,double[] data)
        {
            if (target == null) return;
            var dest = w.Column(target);
            if (data.Length != dest.Length) throw new ArgumentException(target.Path);
            NativeWorld.CopyNumbers(data, dest);
        }

        public static void PostBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book)
            => Post(w, scratch, book, book.State, book.Item, book.IsService);

        public static void PostServiceBuys(NativeWorld w, JArray reasons, JObject scratch, OrderBook book, int s, int k)
            => Post(w, scratch, book, s, k, true);

        static void Post(NativeWorld w, JObject scratch, OrderBook book, int s, int k, bool service)
        {
            Post(w,OrdersFor(w,scratch),book,s,k,service);
        }

        internal static Orders OrdersFor(NativeWorld w,JObject scratch)
        {
            var hh=scratch["hh"];
            var data=hh.Annotation<Orders>();
            if(data==null) hh.AddAnnotation(data=new Orders(w,hh));
            return data;
        }

        // Index of the lowest set bit, matching the path solver's Unity fallback.
        static readonly byte[] ProfessionBit={
            0,1,28,2,29,14,24,3,30,22,20,15,25,17,4,8,
            31,27,13,23,21,19,16,7,26,12,18,6,11,5,10,9
        };

        internal static void Post(NativeWorld w,Orders data,OrderBook book,int s,int k,bool service)
        {
            var hh=data.Source;
            if(data.Service!=service)
            {
                data.Service=service;
                hh["services"]=service;
            }
            var needs=data.Needs;
            if (service ? k == needs.KDom : needs.Uses[k].Length == 0) return;
            int width=service ? needs.NK : data.Width;
            double price=(service ? data.ServicePrices ??= w.Column<double>(w.State["services"]["pe"]) : data.Prices)[s*width+k];
            if (!(price>0)) return;
            var orders=service ? data.ServiceOrders ??= w.Column<double>(hh["qK"]) : data.OrdersByGood;
            var budget=data.Budget;
            var owners=data.Owners;
            // Masks skip only untouched quantities. Always reread the live
            // budget and visit professions in the original ascending order.
            var masks=data.Masks;
            uint pending=masks==null ? 0 : (service ? masks.Services : masks.Goods)[s*width+k];
            int first=s*needs.NP;
            for(int p=0;p<needs.NP;p++)
            {
                if(masks!=null)
                {
                    if(pending==0)break;
                    uint lowest=pending & unchecked(0u-pending);
                    p=ProfessionBit[unchecked(lowest*0x077CB531u)>>27];
                    pending-=lowest;
                }
                int g=first+p;
                double requested = orders[g * width + k];
                if (!(requested > 0) || !(budget[g] > 0)) continue;
                double left = budget[g];
                double qty = Math.Min(requested, left / price);
                if (qty > 0) book.AddBuy(Holder.Households, g, qty, left / qty,
                    owners[p] != 0 ? BuyerClass.Elite : BuyerClass.Household);
            }
        }

        internal sealed class Orders
        {
            internal readonly JToken Source;
            internal readonly HouseholdBudget.OrderMasks Masks;
            internal readonly HouseholdPrices Needs;
            internal readonly int Width;
            internal readonly byte[] Owners;
            internal readonly double[] Budget,Prices,OrdersByGood;
            internal double[] ServicePrices,ServiceOrders;
            internal bool? Service;
            internal Orders(NativeWorld w,JToken hh)
            {
                Source=hh;
                Masks=hh.Annotation<HouseholdBudget.OrderMasks>();
                var tables=NativeData.Tables(w.Data);
                Needs=HouseholdBudget.PricesFor(tables);
                Width=tables["goods"].Count;
                Budget=w.Column<double>(w.State["households"]["budget"]);
                Owners=w.Column<byte>(hh["owners"]);
                Prices=w.Column<double>(w.State["markets"]["pe"]);
                OrdersByGood=w.Column<double>(hh["qG"]);
            }
        }

        internal sealed class Purchases
        {
            internal readonly HouseholdPrices Needs;
            internal readonly GameTables Tables;
            internal readonly int Goods;
            internal readonly int[] Nations;
            internal readonly double[] Budget, Spent, BuyK, BuyG, Got, QSlot, StapleGot, NeedSpend;
            internal double[] Duty,DutyBase;
            // Motorcars bought per state, for next week's infrastructure.
            internal readonly int Autos;
            internal readonly double[] CarsBought;
            internal readonly JObject Fiscal;
            internal readonly double?[] StapleRatio;

            internal Purchases(NativeWorld w,JToken hh)
            {
                Tables=NativeData.Tables(w.Data);
                Needs=HouseholdBudget.PricesFor(Tables);
                Goods=Tables["goods"].Count;
                Fiscal=w.State["fiscal"] as JObject;
                StapleRatio=new double?[Goods];
                Nations=w.Column<int>(w.State["states"]["nation"]);
                var h=w.State["households"];
                Budget=w.Column<double>(h["budget"]);
                Spent=w.Column<double>(hh["spent"]);
                BuyK=w.Column<double>(h["buyK"]);
                BuyG=w.Column<double>(h["buyG"]);
                Got=w.Column<double>(hh["got"]);
                QSlot=w.Column<double>(hh["qSlot"]);
                StapleGot=w.Column<double>(hh["stapleGot"]);
                NeedSpend=w.Column<double>(h["needSpend"]);
                Autos=Tables["goods"].IndexOf("autos");
                CarsBought=w.State["infra"]?["autos"] is JObject cars ? w.Column<double>(cars) : null;
            }
        }

        public static void NoteBuy(NativeWorld w, JArray reasons, JObject scratch, int id, int good,
            double ordered, double got, double cost)
        {
            NoteBuy(w,PurchasesFor(w,scratch),Scalar.OptionalFlag(scratch["hh"]["services"])==true,id,good,got,cost);
        }

        internal static Purchases PurchasesFor(NativeWorld w,JObject scratch)
        {
            var hh=scratch["hh"];
            var columns=hh.Annotation<Purchases>();
            if(columns==null)hh.AddAnnotation(columns=new Purchases(w,hh));
            return columns;
        }

        internal static void NoteBuy(NativeWorld w,Purchases columns,bool service,int id,int good,double got,double cost)
        {
            var needs=columns.Needs;
            var tables=columns.Tables;
            columns.Budget[id] -= cost;
            columns.Spent[id] += cost;
            if (service)
            {
                columns.BuyK[id * needs.NK + good] += cost;
                return;
            }
            int ng = columns.Goods, s = id / needs.NP, k = id * ng + good;
            columns.BuyG[k] += cost;
            if (good == columns.Autos && columns.CarsBought != null) columns.CarsBought[s] += got;
            var fills = columns.Got;
            double prior = fills[k], left = got;
            fills[k] += got;
            foreach (var (need, slot) in needs.Uses[good])
            {
                if (!(left > 0)) break;
                double planned = columns.QSlot[id * needs.NSlots + slot];
                double qty = Math.Min(left, Math.Max(0, planned - prior));
                prior = Math.Max(0, prior - planned);
                if (!(qty > 0)) continue;
                if (need == needs.Staple || need == needs.LuxuryFood)
                {
                    double ratio = needs.Packages==null ? 1 : (columns.StapleRatio[good]??=
                        Scalar.Real(tables["goods"][good]["basePrice"]) /
                        Scalar.Real(tables["goods"][needs.List[needs.Staple].Items[0].Index]["basePrice"]));
                    columns.StapleGot[id] += qty * ratio;
                }
                columns.NeedSpend[s * needs.NN + need] += cost * (qty / got);
                left -= qty;
            }
            if (cost > 0 && columns.Fiscal is JObject fiscal)
            {
                int n = columns.Nations[s];
                double duty = (columns.Duty ??= w.Column<double>(fiscal["duty"]))[n * ng + good];
                if (duty > 0) (columns.DutyBase ??= w.Column<double>(w.State["flows"]["dutyBase"]))[s] += duty * cost;
            }
        }

        public static void AfterMarket(NativeWorld w, JObject scratch, bool monthEnd)
        {
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var h = w.State["households"];
            var hh = scratch["hh"] as JObject;
            int ns = tables["states"].Count;
            void Availability(string key,string market)
            {
                var prior=w.Column<byte>(h[key]);
                var supply=Values(w,w.State[market]?["supply"]);
                for (int i=0;i<prior.Length;i++) prior[i]=(byte)(supply[i]>0 ? 4 : Math.Max(0,prior[i]-1));
            }
            Availability("avail","markets");
            Availability("availK","services");
            if (hh!=null && h["heads"]!=null)
            {
                double[] Input(string key,int size)
                {
                    var source=key is "heads" or "cpi" ? h : key=="svcPaid" ? scratch["lab"] : hh;
                    var values=Values(w,source[key]);
                    if (values.Length!=size) throw new ArgumentException("Invalid household column "+key);
                    return values;
                }
                var mask=hh["curves"]!=null ? w.Column<byte>(hh["mask"]) : null;
                var result=HouseholdOutcome.Calculate(ns,needs,Input,false,mask,PackageValues.Value);
                foreach (var column in result) Copy(w,h[column.Key],column.Value);
            }
            if (needs.Packages == null && !monthEnd) return;
            var mixer = new HouseholdMix(tables, needs);
            var markets = w.State["markets"];
            var services = w.State["services"];
            var goodsPrices = Values(w, markets["pe"] ?? markets["price"]);
            var goodsBase = Values(w, markets["base"]);
            var servicePrices = Values(w, services["pe"] ?? services["price"]);
            var serviceBase = Values(w, services["base"]);
            var can = hh == null ? Makeable(w, tables, needs) : w.Column<byte>(hh["can"]);
            var mix = w.Column<double>(h["mix"]);
            var targets = new double[needs.NSlots];
            for (int s = 0; s < ns; s++)
                mixer.MixStep(s, can, mix, goodsPrices, goodsBase, servicePrices, serviceBase, false, targets);
        }

        public static void PlanServants(NativeWorld w, JObject scratch)
        {
            if (!(scratch["hh"] is JObject hh)) return;
            var tables = NativeData.Tables(w.Data);
            var needs = HouseholdBudget.PricesFor(tables);
            var h = w.State["households"];
            var heads = Values(w,h["heads"]);
            Servants.PlanServants(needs, heads, Values(w,hh["ds"])).CopyTo(w.Column<double>(h["svcWant"]), 0);
            var q = Values(w,hh["qG"]);
            var unmet = Servants.UnmetStaple(tables, needs, Values(w,hh["stapleQ"]), Values(w,hh["stapleGot"]), null, q);
            if (unmet != null) scratch["unmetStaple"] = w.AddColumn(unmet);
            else scratch.Remove("unmetStaple");
        }
    }
}
