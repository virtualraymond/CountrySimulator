using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Holder IDs are part of the order book and save format.
    public static class NativeMoney
    {
        public const int Building = 1, Households = 2, Owners = 3, Treasury = 4,
            Trader = 5, Site = 6, Overseas = 7;

        static void Check(int type)
        {
            if (type < Building || type > Overseas)
                throw new ArgumentOutOfRangeException(nameof(type), type, "Unknown cash holder");
        }

        public static void AddCash(NativeWorld w, int type, int id, double delta)
        {
            var state = w.State;
            switch (type)
            {
                case Building:
                    if(w.ClearingCash!=null){w.ClearingCash[id]+=delta;break;}
                    goto case Site;
                case Site:
                    var row = state[type == Site ? "sites" : "buildings"][id];
                    NativeWorld.Put(row, "cash", Scalar.Real(row["cash"]) + delta);
                    break;
                case Households:
                    w.Column<double>(state["households"]["cash"])[id] += delta;
                    break;
                case Treasury:
                    w.Column<double>(state["nations"]["treasury"])[id] += delta;
                    break;
                case Owners:
                case Trader:
                    w.Column<double>(state["nations"]["ownersCash"])[id] += delta;
                    if (type == Trader && state["trade"] is JObject trade && trade["moneyIn"] is JObject)
                    {
                        if (delta > 0) w.Column<double>(trade["moneyIn"])[id] += delta;
                        else w.Column<double>(trade["moneyOut"])[id] -= delta;
                    }
                    break;
                case Overseas:
                    w.Column<double>(state["continent"]["overseas"]["purse"])[id] += delta;
                    break;
                default: Check(type); break;
            }
        }

        public static void NoteTreasuryOut(NativeWorld w, int n, double amount)
        {
            if (n >= 0 && w.State["flows"] is JObject flows && flows["treasuryOut"] is JObject column)
                w.Column<double>(column)[n] += amount;
        }

        public static void Pay(NativeWorld w, int fromType, int fromId, int toType, int toId,
            double amount, string purpose = null)
        {
            if (!(amount > 0)) return;
            Check(toType);
            AddCash(w, fromType, fromId, -amount);
            AddCash(w, toType, toId, amount);
            if (fromType == Treasury && purpose != "redeem") NoteTreasuryOut(w, fromId, amount);
        }

        internal static double[] ColumnOfSize(NativeWorld w, JToken owner, string key, int length)
        {
            if (owner[key] is JObject marker && w.Column<double>(marker) is double[] a && a.Length == length)
                return a;
            var values = new double[length];
            owner[key] = w.AddColumn(values);
            return values;
        }

        public static void IssueSubsistence(NativeWorld w, int n, int toType, int toId, double amount)
        {
            if (!(amount > 0)) return;
            AddCash(w, toType, toId, amount);
            var state = w.State;
            int length = Scalar.Integer(state["dims"]["nNations"]);
            ColumnOfSize(w, state["flows"], "subsist", length)[n] += amount;
            if ((state["fin"] is JObject || Scalar.OptionalFlag(state["fin"]) == true) &&
                state["banks"] is JObject banks && banks["deposits"] is JObject deposits)
            {
                w.Column<double>(deposits)[n] += amount;
                ColumnOfSize(w, banks, "issued", length)[n] += amount;
            }
        }

        // Bound only for one live plot settlement. Keep household and bank
        // columns, not balances. Missing flow columns are created in payment order.
        internal sealed class PlotPayments
        {
            readonly NativeWorld w;
            double[] cash,wages,subsistence,deposits,issued;
            internal PlotPayments(NativeWorld world) { w=world; }
            double[] Cash=>cash??=w.Column<double>(w.State["households"]["cash"]);

            internal void Transfer(int building,int group,double amount)
            {
                if(!(amount>0))return;
                AddCash(w,Building,building,-amount);
                Cash[group]+=amount;
            }

            internal void Wage(int state,double amount)
            {
                if(w.State["fiscal"] is JObject)
                    (wages??=w.Column<double>(w.State["flows"]["wageBase"]))[state]+=amount;
            }

            internal void Issue(int nation,int group,double amount)
            {
                if(!(amount>0))return;
                if(subsistence==null)
                {
                    // Let the normal first issue create any missing columns
                    // before borrowing their live arrays for subsequent plots.
                    IssueSubsistence(w,nation,Households,group,amount);
                    var state=w.State;
                    subsistence=w.Column<double>(state["flows"]["subsist"]);
                    if((state["fin"] is JObject || Scalar.OptionalFlag(state["fin"])==true) &&
                        state["banks"] is JObject banks && banks["deposits"] is JObject marker)
                    {
                        deposits=w.Column<double>(marker);
                        issued=w.Column<double>(banks["issued"]);
                    }
                    return;
                }
                Cash[group]+=amount;
                subsistence[nation]+=amount;
                if(deposits!=null)
                {
                    deposits[nation]+=amount;
                    issued[nation]+=amount;
                }
            }
        }

        public static void NoteIncome(NativeWorld w, int band, int id, double amount)
        {
            if (!(w.State["fiscal"] is JObject) || !(amount > 0)) return;
            if (band == 0 || band == 2)
                w.Column<double>(w.State["flows"][band == 0 ? "wageBase" : "payoutBase"])[id] += amount;
        }

        static int Professions(NativeWorld w) =>
            w.Column<double>(w.State["households"]["cash"]).Length / Scalar.Integer(w.State["dims"]["nStates"]);

        // One sender can pay many groups. Debit each amount in order and
        // publish the sender balance before any other account operation.
        internal struct Payroll
        {
            readonly NativeWorld world;
            readonly JToken building;
            readonly int index;
            readonly double[] cash,income;
            double balance;
            bool paid;
            internal Payroll(NativeWorld w,JToken row,int id,double[] groups,double[] earned)
            {
                world=w; building=row; index=id; cash=groups; income=earned;
                paid=false; balance=0;
            }
            internal void Transfer(int group,double amount)
            {
                if(!(amount>0))return;
                if(!paid)
                {
                    balance=world.ClearingCash?[index]??Scalar.Real(building["cash"]);
                    paid=true;
                }
                balance-=amount;
                cash[group]+=amount;
                income[group]+=amount;
            }
            internal void Finish()
            {
                if(!paid)return;
                if(world.ClearingCash!=null)world.ClearingCash[index]=balance;
                else NativeWorld.Put(building,"cash",balance);
            }
        }

        public static void PayToGroup(NativeWorld w, int fromType, int fromId, int s, int p,
            double amount, bool note = false)
        {
            if (!(amount > 0)) return;
            int g = s * Professions(w) + p;
            Pay(w, fromType, fromId, Households, g, amount);
            w.Column<double>(w.State["households"]["incomeAcc"])[g] += amount;
            if (note) NoteIncome(w, 0, s, amount);
        }

        // Select a profession by index or {prof:id}. A predicate covers insured trades.
        static void Weights(NativeWorld w, int s, object basis, Span<double> weights)
        {
            var h = w.State["households"];
            var l = w.State["labour"];
            int count = weights.Length, offset = s * count;
            weights.Clear();
            var covers = basis as Func<int, bool>;
            if (basis is JObject || basis is int)
            {
                var prof = (basis as JObject)?["prof"];
                int p = basis is int i ? i : prof?.Type == JTokenType.Integer ? Scalar.Integer(prof) :
                    Array.IndexOf(l["profIds"].ToObject<string[]>(), Scalar.Text(prof));
                if (p >= 0 && p < count) weights[p] = 1;
            }
            else
            {
                if(covers!=null || basis as string=="jobless" || basis as string=="wages")
                {
                    bool wages=covers==null && basis as string=="wages";
                    var working=w.Column<byte>(l["wp"]);
                    var employed=w.Column<double>(h["employed"]);
                    var source=w.Column<double>(l[wages?"wage":"supply"]);
                    var plots=!wages && h["onPlot"] is JObject plot ? w.Column<double>(plot) : null;
                    for(int p=0;p<count;p++)
                    {
                        if((covers!=null && !covers(p)) || working[p]==0)continue;
                        int g=offset+p;
                        weights[p]=wages ? source[g]*employed[g] : Math.Max(0,source[g]-employed[g]-(plots?[g]??0));
                    }
                }
                else
                {
                    var source=w.Column<double>(h[basis as string=="cash"?"cash":"heads"]);
                    for(int p=0;p<count;p++)weights[p]=Math.Max(0,source[offset+p]);
                }
            }
            double total = 0;
            foreach (double value in weights) total += value;
            if (!(total > 0))
            {
                var heads=w.Column<double>(h["heads"]);
                for (int p = 0; p < count; ++p)
                    total += weights[p] = Math.Max(0, heads[offset+p]);
            }
            if (!(total > 0)) { weights[0] = 1; total = 1; }
            for (int p = 0; p < count; ++p) weights[p] /= total;
        }

        public static double HhPayIn(NativeWorld w, int fromType, int fromId, int s, double amount, object basis = null)
        {
            if (!(amount > 0)) return 0;
            if(basis is int profession && (uint)profession<(uint)Professions(w))
            {
                PayToGroup(w,fromType,fromId,s,profession,amount);
                return amount;
            }
            int length = Professions(w);
            Span<double> weights = length <= 128 ? stackalloc double[length] : new double[length];
            Weights(w, s, basis, weights);
            for (int p = 0; p < weights.Length; ++p)
                if (weights[p] > 0) PayToGroup(w, fromType, fromId, s, p, amount * weights[p]);
            return amount;
        }

        public static double HhPayOut(NativeWorld w, int s, int toType, int toId, double amount,
            object basis = null, int tax = -1)
        {
            if (!(amount > 0)) return 0;
            var h = w.State["households"];
            var cash = w.Column<double>(h["cash"]);
            double[] taxGroup=null;
            double PayGroup(int g,double requested)
            {
                double x=Math.Min(requested,Math.Max(0,cash[g]));
                if(!(x>0))return 0;
                Check(toType);
                cash[g]+=-x;
                AddCash(w,toType,toId,x);
                if(tax>=0)(taxGroup??=ColumnOfSize(w,h,"taxG",cash.Length*5))[g*5+tax]+=x;
                return x;
            }
            if(basis is int profession)
            {
                int count=Professions(w);
                if((uint)profession<(uint)count)return PayGroup(s*count+profession,amount);
            }
            int length = Professions(w);
            Span<double> weights = length <= 128 ? stackalloc double[length] : new double[length];
            Weights(w, s, basis, weights);
            double paid = 0;
            for (int p = 0; p < weights.Length; ++p)
                if(weights[p]>0)paid+=PayGroup(s*weights.Length+p,amount*weights[p]);
            return paid;
        }
    }
}
