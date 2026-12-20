using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using static Ledger.Simulation.NativeMoney;

namespace Ledger.Simulation
{
    public static class NativeDividends
    {
        static int Nation(NativeWorld w, int s) => w.Column<int>(w.State["states"]["nation"])[s];
        static int Economy(NativeWorld w, int n) => w.State["nations"]["econ"] is JObject a
            ? NativeWorld.IntegerAt(w.Column(a), n) : 1;
        static int Nations(NativeWorld w) => Scalar.Integer(w.State["dims"]["nNations"]);
        static bool Free(JToken share) => share["heldBy"] == null || share["heldBy"].Type == JTokenType.Null;

        public static (int type, int id) OwnerOf(NativeWorld w, JObject bd) =>
            (Scalar.OptionalInteger(bd["ownerType"]) ?? Owners, Scalar.OptionalInteger(bd["ownerNation"]) ?? Nation(w, BuildingMetrics.StateOf(bd)));

        public static double Cover(NativeWorld w, JArray reasons, JObject scratch, int b, double amount, JObject share = null)
        {
            if (!(amount > 0)) return 0;
            var bd = (JObject)w.State["buildings"][b];
            var sub = bd["shares"] is JArray shares && shares.Count > 1 ? share : null;
            var mark = sub ?? bd;
            (int type, int id) own = sub == null ? OwnerOf(w, bd) : (Scalar.Integer(sub["type"]), Scalar.Integer(sub["id"]));
            int s = BuildingMetrics.StateOf(bd), home = Nation(w, s), week = Scalar.Integer(w.State["week"]);
            bool abroad = own.type == Owners && own.id != home;
            double k = abroad ? NativeTrade.Convert(w, 1, own.id, home) * (1 - Tariffs.ExchangeFee) : 1;
            double paid = amount;
            var nations = w.State["nations"];
            if (own.type == Owners)
                paid = Math.Min(amount, Math.Max(0, w.Column<double>(nations["ownersCash"])[own.id]) * k);
            bool government = own.type == Treasury && w.State["fiscal"] is JObject;
            bool capped = government && NativePublicFinance.Capped(w, own.id);
            if (capped) paid = Math.Min(amount, Math.Max(0, w.Column<double>(nations["treasury"])[own.id]));
            if (paid > 0)
            {
                if (abroad) NativeTrade.PayAcross(w, reasons, scratch, own.type, own.id, Building, b, paid / k);
                else Pay(w, own.type, own.id, Building, b, paid);
                if (sub != null) NativeWorld.Put(sub, "cash", Scalar.Real(sub["cash"]) + paid);
                if (government) NativePublicFinance.BookSpend(w, own.id, NativePublicFinance.LineOf(w, bd), paid, s);
            }
            if (capped)
            {
                // The whole unpaid balance recurs each week. Charge only growth since the last consecutive claim.
                double unpaid = amount - paid, prior = Scalar.OptionalInteger(mark["unpaidWk"]) >= week - 1 ? Scalar.OptionalReal(mark["unpaid"]) ?? 0 : 0;
                if (unpaid > prior) NativePublicFinance.BookUnpaid(w, own.id, NativePublicFinance.LineOf(w, bd), unpaid - prior);
                NativeWorld.Put(mark, "unpaid", unpaid);
                mark["unpaidWk"] = week;
                if (Scalar.OptionalFlag(NativeData.Tables(w.Data).Find("buildings", BuildingMetrics.KindOf(bd))?["public"]) == true) return paid;
            }
            if (paid < amount && Scalar.OptionalFlag(bd["plot"]) != true && Scalar.OptionalFlag(bd["closed"]) != true && Scalar.OptionalFlag(bd["mothballed"]) != true)
                bd["coverShortWk"] = week;
            return paid;
        }

        static string Group(string type) => type switch
        {
            "farm" => "agriculture", "stock" => "ranching", "rubberp" => "rubber",
            "timbercamp" => "logging", "fishery" => "fishing",
            "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or "coffeep" or "silkp" or "vineyard" => "plantations",
            _ => ""
        };

        public static double GentryShare(string type, int econ)
        {
            string group = Group(type);
            double g = group switch { "agriculture" or "ranching" or "plantations" => 1, "fishing" => .25, "logging" or "rubber" => .1, _ => 0 };
            if (g == 0) return 0;
            double c = group switch { "agriculture" or "ranching" => .5, "plantations" => .75, _ => 1 };
            if (econ == 0 && group != "agriculture") c *= .5;
            return g / (g + c);
        }

        public static double FoundingShare(NativeWorld w, JObject bd, int n)
        {
            double founding = Scalar.OptionalReal(bd?["foundingLevels"]) ?? 0;
            if (founding == 0 || Nation(w, BuildingMetrics.StateOf(bd)) != n) return 0;
            double levels = 0;
            if (bd["shares"] is JArray shares && shares.Count > 1)
            {
                foreach (var sh in shares)
                    if (Scalar.Integer(sh["type"]) == Owners && Scalar.Integer(sh["id"]) == n && Free(sh)) levels += Scalar.Real(sh["lv"]);
            }
            else levels = Scalar.OptionalReal(bd["levels"]) ?? 0;
            return levels != 0 ? Math.Min(1, founding / levels) : 0;
        }

        public static JObject Ownership(NativeWorld w, JObject bd, int n, string type, int econ)
        {
            var owners=OwnerWeights(w,bd,n,type,econ);
            var result=new JObject { ["capital"]=owners.Capital, ["land"]=owners.Land };
            if (owners.Workers!=null)
            {
                var rows=new JArray();
                foreach (var worker in owners.Workers) rows.Add(new JArray(worker.Id,worker.Share));
                result["workers"]=rows;
                result["vacant"]=owners.Vacant;
            }
            return result;
        }

        static (double Capital,double Land,double Vacant,List<(int Id,double Share)> Workers)
            OwnerWeights(NativeWorld w,JObject bd,int n,string type,int econ,Recipients recipients=null)
        {
            double old = FoundingShare(w, bd, n), g = GentryShare(type, econ);
            double capital=(1-old)*(1-g), land=(1-old)*g;
            if (old == 0 || Group(type) is "agriculture" or "ranching" or "plantations" or "rubber")
                return (capital,land+old,0,null);
            var order=recipients?.Order??new List<int>();
            var counts=recipients?.Counts??new Dictionary<int,double>();
            order.Clear();
            counts.Clear();
            double total = 0;
            if (bd["emp"] is JArray emp && bd["empP"] is JArray professions)
                for (int i = 0; i < Math.Min(Employment.Count(emp), professions.Count); i++)
                {
                    double x = Employment.At(emp,i);
                    int p = Scalar.OptionalInteger(professions[i]) ?? -1;
                    if (!(x > 0) || p < 0) continue;
                    if (!counts.TryGetValue(p, out double count)) order.Add(p);
                    counts[p] = count + x;
                    total += x;
                }
            var rows=recipients?.Workers??new List<(int,double)>(order.Count);
            rows.Clear();
            foreach (int p in order) rows.Add((p,old*counts[p]/total));
            return (capital,land,total==0?old:0,rows);
        }

        public static JObject Split(NativeWorld w, string type, int s, int n, JObject bd = null)
        {
            var split=DividendWeights(w,type,s,n,bd);
            var parts=new JArray();
            foreach (var part in split.Parts) parts.Add(new JArray(part.Group,part.Share));
            return new JObject { ["pool"]=split.Pool, ["lost"]=split.Lost, ["made"]=split.Made, ["parts"]=parts };
        }

        // Employment is stable while the settlement loop pays dividends. Build
        // remote owner lists only for nation/profession pairs that need one.
        internal sealed class Recipients
        {
            internal readonly int[] Nations,Professions;
            internal readonly int Count;
            internal readonly double[] Heads;
            internal readonly List<double> Spare=new List<double>(2);
            internal readonly List<(int Group,double Share)> Parts=new List<(int,double)>(4);
            internal readonly List<int> Order=new List<int>();
            internal readonly Dictionary<int,double> Counts=new Dictionary<int,double>();
            internal readonly List<(int,double)> Workers=new List<(int,double)>();
            internal double[] Income,Pool,Group,Cash,Earned;
            internal int Width;
            internal void BindFlows(NativeWorld w)
            {
                if(Group!=null)return;
                Cash=w.Column<double>(w.State["households"]["cash"]);
                Earned=w.State["households"]["incomeAcc"] is JObject field?w.Column<double>(field):null;
                int groups=Cash.Length;
                Width=groups/Scalar.Integer(w.State["dims"]["nStates"]);
                Income=Flow(w,"divHH",NativeDividends.Nations(w));
                Pool=Flow(w,"divPool",NativeDividends.Nations(w));
                Group=Flow(w,"divG",groups);
            }
            readonly Dictionary<(int,int),List<(int Group,double Fraction)>> remote=new Dictionary<(int,int),List<(int,double)>>();
            internal Recipients(NativeWorld w)
            {
                Nations=w.Column<int>(w.State["states"]["nation"]);
                Heads=w.Column<double>(w.State["households"]["heads"]);
                var lp=w.Data["labourParams"];
                Count=Scalar.Integer(lp["nP"]);
                Professions=new[]{Scalar.Integer(lp["pr"]),Scalar.Integer(lp["ge"])};
            }

            internal List<(int Group,double Fraction)> Remote(int nation,int profession)
            {
                var key=(nation,profession);
                if(remote.TryGetValue(key,out var rows))return rows;
                rows=new List<(int,double)>();
                double total=0;
                for(int g=profession;g<Heads.Length;g+=Count)
                    if(Nations[g/Count]==nation && Heads[g]>0)
                    {
                        rows.Add((g,Heads[g]));
                        total+=Heads[g];
                    }
                for(int i=0;i<rows.Count;i++)rows[i]=(rows[i].Group,rows[i].Fraction/total);
                remote.Add(key,rows);
                return rows;
            }
        }

        static (double Pool,double Lost,double Made,List<(int Group,double Share)> Parts)
            DividendWeights(NativeWorld w,string type,int s,int n,JObject bd,Recipients recipients=null)
        {
            recipients??=new Recipients(w);
            var nations=recipients.Nations;
            int nP=recipients.Count,econ=Economy(w,n);
            var owners=OwnerWeights(w,bd,n,type,econ,recipients);
            var heads=recipients.Heads;
            var professions=recipients.Professions;
            var spare=recipients.Spare;
            var parts=recipients.Parts;
            spare.Clear();
            parts.Clear();
            double pool = owners.Vacant, lost = 0, made = 0;
            if (owners.Workers!=null)
                foreach (var row in owners.Workers)
                {
                    int p = row.Id;
                    double f = row.Share;
                    double rate = Scalar.Text(w.Data["professions"]["rows"][p]["id"]) switch
                    {
                        "operatives" or "farmers" => .1, "mechanics" or "bureaucrats" => .15,
                        "merchants" or "clergymen" => .2, _ => 0
                    };
                    pool += f * rate;
                    parts.Add((s * nP + p, f * (1 - rate)));
                }

            bool Distribute(int p, double amount)
            {
                if (p < 0) return false;
                if (nations[s] == n && heads[s * nP + p] > 0)
                {
                    parts.Add((s * nP + p, amount));
                    return true;
                }
                var groups=recipients.Remote(n,p);
                foreach(var row in groups)parts.Add((row.Group,amount*row.Fraction));
                return groups.Count > 0;
            }
            bool any = false;
            for (int i = 0; i < 2; i++)
            {
                double share = i==0 ? owners.Capital : owners.Land;
                if (professions[i] < 0 || !(share > 0)) continue;
                any = true;
                double rate = i == 0 ? .30 : .20;
                double efficiency = econ == 0 ? -.5 : econ == 1 && i == 0 ? .25 : 0;
                double r = rate * Math.Max(0, 1 + efficiency), l = rate * Math.Min(1, Math.Max(0, -efficiency));
                double c = rate * Math.Max(0, efficiency), keep = 1 - r - l + c;
                pool += share * (r - c);
                lost += share * l;
                made += share * c;
                if (!Distribute(professions[i], share * keep)) spare.Add(share * keep);
            }
            foreach (double x in spare)
                if (!Distribute(professions[0], x) && !Distribute(professions[1], x)) pool += x;
            if (!any && owners.Workers == null) pool = 1;
            return (pool,lost,made,parts);
        }

        static double[] Flow(NativeWorld w, string name, int size)
        {
            var flows = w.State["flows"];
            if (flows[name] is JObject marker && w.Column(marker).Length == size) return w.Column<double>(marker);
            var values = new double[size];
            flows[name] = w.AddColumn(values);
            return values;
        }

        static double Adjust(NativeWorld w, JArray reasons, JObject scratch, int from, int id, int n, double amount, bool mint = false)
        {
            if (!(amount > 0) || !(w.State["fin"] is JObject) || !(w.State["banks"]?["deposits"] is JObject)) return 0;
            NativeFinance.BankOp(w, reasons, scratch, n, mint ? 15 : 14, from, id, amount);
            Flow(w, mint ? "divMade" : "divLost", Nations(w))[n] += amount;
            return amount;
        }

        public static double PayDividend(NativeWorld w, JArray reasons, JObject scratch, int b, int n, double div)
            => PayDividend(w,reasons,scratch,b,n,div,null);

        internal static double PayDividend(NativeWorld w, JArray reasons, JObject scratch, int b, int n, double div,Recipients recipients)
        {
            if (!(div > 0)) return 0;
            var bd = (JObject)w.State["buildings"][b];
            recipients??=new Recipients(w);
            recipients.BindFlows(w);
            int s=BuildingMetrics.StateOf(bd),nP=recipients.Width;
            var income=recipients.Income;
            var pool=recipients.Pool;
            var group=recipients.Group;
            var split = DividendWeights(w, BuildingMetrics.KindOf(bd), s, n, bd, recipients);
            int from = Building, id = b;
            if (recipients.Nations[s] != n)
            {
                div = NativeTrade.PayAcross(w, reasons, scratch, Building, b, Owners, n, div);
                from = Owners;
                id = n;
            }
            var payroll=new NativeMoney.Payroll(w,bd,b,recipients.Cash,recipients.Earned);
            double hh = 0;
            foreach (var part in split.Parts)
            {
                int g = part.Group;
                double amount = div * part.Share;
                if (!(amount > 0)) continue;
                if(from==Building && recipients.Earned!=null)payroll.Transfer(g,amount);
                else PayToGroup(w, from, id, g / nP, g % nP, amount);
                group[g] += amount;
                hh += amount;
            }
            payroll.Finish();
            double gone = Adjust(w, reasons, scratch, from, id, n, div * split.Lost);
            double toPool = div - hh - gone;
            if (toPool > 0 && from == Building) Pay(w, Building, b, Owners, n, toPool);
            double minted = Adjust(w, reasons, scratch, Owners, n, n, div * split.Made, true);
            income[n] += hh;
            pool[n] += toPool + minted;
            return div;
        }

        public static double PayGovDividend(NativeWorld w, JArray reasons, JObject scratch, int b, int n, double div)
        {
            if (!(div > 0)) return 0;
            double wasted = Adjust(w, reasons, scratch, Building, b, n, div * NativePublicFinance.WasteOf(w, n));
            div -= wasted;
            if (!(div > 0)) return wasted;
            int econ = Economy(w, n);
            double reinvest = econ switch { 0 => .25, 1 => 1, 2 => .5, _ => 0 };
            double efficiency = econ switch { 2 => .5, 3 => .65, _ => .25 };
            var flows = w.State["flows"];
            if (!(flows["govPool"] is JObject marker) || w.Column(marker).Length != Nations(w))
            {
                flows["govPool"] = w.AddColumn(new double[Nations(w)]);
                flows["govTreasury"] = w.AddColumn(new double[Nations(w)]);
            }
            double pool = div * reinvest;
            double gone = Adjust(w, reasons, scratch, Building, b, n, div * ((1 - reinvest) * (1 - efficiency)));
            if (pool > 0) Pay(w, Building, b, Owners, n, pool);
            double tr = div - pool - gone;
            if (tr > 0) Pay(w, Building, b, Treasury, n, tr);
            w.Column<double>(flows["govPool"])[n] += pool;
            w.Column<double>(flows["govTreasury"])[n] += tr;
            return div + wasted;
        }
    }
}
