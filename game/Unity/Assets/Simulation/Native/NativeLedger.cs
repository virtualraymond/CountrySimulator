using System;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class NativeLedgerException : Exception
    {
        public JArray Breaks { get; }
        internal NativeLedgerException(JArray errors) : base(Describe(errors)) => Breaks = errors;

        static string Describe(JArray errors)
        {
            var b = errors[0];
            string Cell(string key) => Convert.ToString(((JValue)b[key]).Value, CultureInfo.InvariantCulture);
            return $"ledger break [{b["check"]}] week {b["week"]} at {b["holder"]}: expected {Cell("expected")}, got {Cell("actual")}" +
                (errors.Count > 1 ? $" (+{errors.Count - 1} more)" : "");
        }
    }

    // Project only the cells consumed by the existing weekly checks. Opening
    // values must be copied before any stage changes the underlying columns.
    public sealed class NativeLedger
    {
        readonly NativeWorld world;
        readonly WeeklyLedger ledger;
        JObject State => world.State;
        int Week => Scalar.Integer(State["week"]);
        NativeLedger(NativeWorld w)
        {
            world = w;
            ledger = new WeeklyLedger(Snapshot(false), NativeData.Tables(w.Data), Week);
        }
        public static NativeLedger Begin(NativeWorld w) => new NativeLedger(w);
        public void End(NativeWorld w)
        {
            if (w != world) throw new InvalidOperationException("Ledger belongs to another transaction");
            var errors = ledger.Report(Snapshot(true));
            if (errors.Count != 0) throw new NativeLedgerException(errors);
        }

        JObject Snapshot(bool end) => new JObject
        {
            ["week"] = Week, ["goods"] = Goods(end), ["money"] = Money(end), ["shipments"] = Shipments(end)
        };

        static bool Missing(JToken token) => token == null || token.Type == JTokenType.Null;
        double[] Values(JToken token)
        {
            if (Missing(token)) return null;
            if (token is JArray list) return list.Values<double>().ToArray();
            var a = world.Column(token);
            if (a is double[] d) return d;
            var copy = new double[a.Length];
            Array.Copy(a, copy, a.Length);
            return copy;
        }
        JObject Goods(bool end)
        {
            var stocks=State["stocks"];
            var live=new GoodsLedger.Columns { Qty=Values(stocks["qty"]), Stock=Values(stocks["inQty"]),
                Transit=Values(stocks["inTransit"]) };
            var packet=new JObject { ["qty32"]=world.Column(stocks["qty"]) is float[] };
            packet.AddAnnotation(live);
            if (!end)
            {
                // The schedule opens one ledger per working transaction. Every
                // opening cell is written before the first production stage.
                if(world.ClearingBuffers is NativeClearing.Workspace work)
                {
                    if(work.Opening?.Length!=live.Qty.Length)work.Opening=new double[live.Qty.Length];
                    live.Opening=work.Opening;
                }
                return packet;
            }
            packet["dims"]=State["dims"];
            packet["week"]=Week;
            var flows=State["flows"];
            live.Made=Values(flows["made"]); live.Used=Values(flows["used"]);
            live.ShippedIn=Values(flows["shippedIn"]); live.ShippedOut=Values(flows["shippedOut"]);
            var store=Values(stocks["store"]);
            var buffers=world.ClearingBuffers;
            if(buffers==null)live.Owned=(double[])store.Clone();
            else
            {
                // Only the synchronous closing report sees the inventory scratch.
                if(buffers.Owned?.Length!=store.Length)buffers.Owned=new double[store.Length];
                Array.Copy(store,buffers.Owned,store.Length);
                live.Owned=buffers.Owned;
                if(live.Stock!=null)
                {
                    int length=live.Stock.Length;
                    if(buffers.Inside?.Length!=length)buffers.Inside=new double[length];
                    else Array.Clear(buffers.Inside,0,length);
                    live.Inside=buffers.Inside;
                }
            }
            live.Inventory=Ownership;

            // Preserve the first nonfinite cell of every floating column in world order.
            foreach (var section in State.Properties())
            {
                if (!(section.Value is JObject fields)) continue;
                foreach (var field in fields.Properties())
                {
                    if (!(field.Value is JObject marker) || marker["$ta"] == null) continue;
                    if (world.SparseTrade(marker) is NativeWorld.TradeColumn sparse)
                    {
                        int first=sparse.Length;
                        foreach (int i in sparse.Keys)
                        {
                            double value=sparse[i];
                            if (!(value>=double.MinValue && value<=double.MaxValue) && i<first) first=i;
                        }
                        if(first<sparse.Length) live.Invalid.Add((section.Name+"."+field.Name,sparse.Length,first,sparse[first]));
                        continue;
                    }
                    var array=world.Column(marker);
                    if (array is double[] doubles)
                    {
                        // Test four independent values per branch. A failing
                        // block is rescanned in order for the exact first cell.
                        int i=0;
                        for(;i<=doubles.Length-4;i+=4)
                        {
                            if(!(Math.Abs(doubles[i])<=double.MaxValue & Math.Abs(doubles[i+1])<=double.MaxValue &
                                 Math.Abs(doubles[i+2])<=double.MaxValue & Math.Abs(doubles[i+3])<=double.MaxValue))break;
                        }
                        for(;i<doubles.Length;i++)
                        {
                            double x=doubles[i];
                            if (x>=double.MinValue && x<=double.MaxValue) continue;
                            live.Invalid.Add((section.Name+"."+field.Name,doubles.Length,i,x));
                            break;
                        }
                    }
                    else if (array is float[] singles)
                    {
                        for (int i=0;i<singles.Length;i++)
                        {
                            float x=singles[i];
                            if (x>=float.MinValue && x<=float.MaxValue) continue;
                            live.Invalid.Add((section.Name+"."+field.Name,singles.Length,i,x));
                            break;
                        }
                    }
                }
            }
            return packet;
        }

        void Ownership(double[] owned,double[] inside)
        {
            var goods=NativeData.Tables(world.Data)["goods"];
            int width=Scalar.Integer(State["dims"]["nGoods"]);
            void Inventory(JToken record,int state,double[] target)
            {
                if (!(record is JObject held)) return;
                if(held.Annotation<NativeWorld.Shelf>() is NativeWorld.Shelf row)
                {
                    for(int k=0;k<row.Count;k++)
                    {
                        var lot=row.Items[k];
                        int good=goods.IndexOf(lot.Good),i=state*width+good;
                        if(good>=0 && (uint)i<(uint)target.Length)target[i]+=lot.Quantity;
                    }
                    return;
                }
                foreach (var p in held.Properties())
                {
                    int good=goods.IndexOf(p.Name);
                    int i=state*width+good;
                    if (good>=0 && (uint)i<(uint)target.Length) target[i]+=Scalar.Real(p.Value);
                }
            }
            if(State["buildings"] is JArray buildings)foreach(var record in buildings)
            {
                if(!(record is JObject b))continue;
                int state=Scalar.OptionalInteger(b["state"]) ?? -1;
                Inventory(b["held"],state,owned);
                if (inside!=null) Inventory(b["inStock"],state,inside);
            }
            var held=world.TradeValues(State["trade"]?["held"]);
            if (owned.Length>0 && held!=null)
                foreach (int i in held.Positions())
                {
                    double amount=held[i];
                    if(amount!=0)owned[i%owned.Length]+=amount;
                }
            foreach (var route in TradeRows.Get(world))
            {
                int i=route.Src*width+route.Good;
                if (route.Waiting>0 && route.Src>=0 && (uint)i<(uint)owned.Length) owned[i]+=route.Waiting;
            }
        }

        JObject Money(bool end)
        {
            var n=State["nations"];
            var flows=State["flows"];
            var continent=State["continent"] as JObject;
            var overseas=continent?["overseas"] as JObject;
            bool fin=!Missing(State["fin"]);
            var live=new MoneyLedger.Columns {
                Par=end || !fin ? Values(n["par"]) : null, Nation=Values(State["states"]["nation"]),
                Households=Values(State["households"]["cash"]), Owners=Values(n["ownersCash"]), Treasury=Values(n["treasury"]),
                Buildings=State["buildings"] as JArray, Sites=State["sites"] as JArray,
                Overseas=overseas!=null, Purse=Values(overseas?["purse"])
            };
            if (end)
            {
                live.Normal=Values(overseas?["normalPurse"]);
                live.Subsist=Values(flows["subsist"]);
            }
            if (!fin)
            {
                live.GoldNet=Values(n["goldNet"]);
                if (!end && live.GoldNet!=null) live.GoldNet=(double[])live.GoldNet.Clone();
            }
            else
            {
                var banks=State["banks"];
                var central=State["central"] as JObject;
                live.Gold=Values(banks["gold"]); live.Silver=Values(banks["silver"]);
                live.HoardGold=Values(banks["hoardGold"]); live.HoardSilver=Values(banks["hoardSilver"]);
                live.CentralGold=Values(central?["gold"]); live.CentralSilver=Values(central?["silver"]);
                if (end)
                {
                    live.Ops=Values(flows["bankOp"]); live.Cross=Values(flows["bankCross"]); live.Made=Values(flows["metalMade"]);
                    live.Deposits=Values(banks["deposits"]); live.Hoard=Values(banks["hoard"]); live.Issued=Values(banks["issued"]);
                    live.Books=new[]{Values(banks["loans"]),Values(banks["foreign"]),Values(banks["bondsHeld"]),Values(banks["foreignBonds"])};
                    live.Debt=Values(banks["cbDebt"]); live.Capital=Values(banks["capital"]);
                    var bullion=continent?["bullion"] as JObject;
                    live.Owed=Values(bullion?["owed"]);
                    live.SilverPrice=Scalar.OptionalReal(bullion?["silverPrice"]) ?? 1/15.5;
                    live.Loans=State["credit"]["loans"] as JArray;
                    live.Bonds=State["credit"]["bonds"] as JArray;
                }
            }
            var result=new JObject { ["week"]=Week, ["fin"]=fin, ["nations"]=State["dims"]["nNations"] };
            result.AddAnnotation(live);
            return result;
        }

        JObject Shipments(bool end)
        {
            var result = new JObject();
            var live=new ShipmentLedger.Columns();
            result.AddAnnotation(live);
            var overseas=(State["continent"] as JObject)?["overseas"] as JObject;
            if (overseas!=null)
            {
                live.Pool=Values(overseas["pool"]); live.Inbound=Values(overseas["inbound"]);
                if (end)
                {
                    result["overseas"]=new JObject { ["regions"]=Values(overseas["purse"]).Length };
                    live.Refill=Values(overseas["wkRefill"]); live.Bought=Values(overseas["wkBought"]);
                    live.Sent=Values(overseas["wkSent"]); live.Sold=Values(overseas["wkSold"]);
                }
            }
            if (!end) return result;
            // WeeklyLedger.End completes goods ownership before checking
            // shipments. Reuse only that private accumulator, never store data.
            live.Scratch=world.ClearingBuffers?.Owned;
            live.Lots=State["trade"]?["lots"] as JArray;
            live.Dispatched=world.Dispatched;
            live.Transit=Values(State["stocks"]["inTransit"]);
            live.Incoming=Values(State["flows"]["shippedIn"]);
            live.Outgoing=Values(State["flows"]["shippedOut"]);
            result["week"]=Week;
            result["nStates"]=State["dims"]["nStates"];
            result["nGoods"]=State["dims"]["nGoods"];
            return result;
        }
    }
}
