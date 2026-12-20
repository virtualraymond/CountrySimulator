using System;

namespace Ledger.Simulation
{
    // Reuse across all states and weeks for one immutable table set.
    public sealed class HouseholdGroups
    {
        readonly GameTables tables;
        readonly HouseholdPrices lp;
        readonly double[] mult, gate, ds;
        public readonly bool[] WP, Owner;
        public readonly int[] Bline;
        public readonly double[] Rate, PW, Part;
        public readonly string[] Strata, Ids;

        public HouseholdGroups(GameTables tables, HouseholdPrices prices)
        {
            this.tables = tables;
            lp = prices;
            int np = lp.NP;
            WP = new bool[np];
            Owner = new bool[np];
            Bline = new int[np];
            Rate = new double[np];
            PW = new double[np];
            Part = new double[np];
            Strata = new string[np];
            Ids = new string[np];
            var professions = tables.Has("professions") ? tables["professions"] : null;
            bool generic = professions == null || professions.Count == 0;
            for (int p = 0; p < np; p++)
            {
                string id = Ids[p] = generic ? "workers" : (string)professions[p]["id"];
                Owner[p] = id == "proprietors" || id == "gentry";
                Strata[p] = id switch
                {
                    "officers" or "proprietors" or "gentry" => "upper",
                    "farmers" or "bookkeepers" or "bureaucrats" or "clergymen" or "merchants" or "professionals" => "middle",
                    _ => "lower"
                };
                Part[p] = lp.Test || generic ? 1 : Owner[p] ? 0 : id == "servants" ? .70 : .45;
                PW[p] = lp.Test || generic ? 1 : Part[p] / (id == "servants" ? .93 : .56);
                WP[p] = generic || id is "servants" or "hands" or "farmers" or "operatives" or "mechanics"
                    or "bookkeepers" or "bureaucrats" or "clergymen" or "officers" or "merchants" or "professionals";
                Bline[p] = id switch
                {
                    "cottagers" => 2, "proprietors" or "gentry" => 0, "servants" or "merchants" or "professionals" => 3, _ => 1
                };
                Rate[p] = id switch
                {
                    "servants" => .03, "hands" => .02, "farmers" or "operatives" => .04,
                    "mechanics" or "bookkeepers" or "bureaucrats" or "clergymen" or "officers" => .08,
                    "merchants" => .15, "professionals" => .10, _ => 0
                };
            }
            if (lp.Packages != null) return;
            mult = new double[np * lp.NN];
            gate = new double[mult.Length];
            ds = new double[np * 4];
            int op = Array.IndexOf(Ids, "operatives"), ha = Array.IndexOf(Ids, "hands");
            for (int p = 0; p < np; p++)
            {
                string id = Ids[p];
                (ds[p * 4 + 2], ds[p * 4 + 3]) = id switch
                {
                    "mechanics" => (0d, .04), "bookkeepers" => (.04, .08), "merchants" => (.08, .15),
                    "professionals" => (.1, .2), "proprietors" => (.3, .6), "gentry" => (.5, 1d), _ => (0d, 0d)
                };
                for (int i = 0; i < lp.NN; i++)
                {
                    string need = lp.List[i].Id;
                    int j = p * lp.NN + i;
                    mult[j] = (id, need) switch
                    {
                        (_, "lodging") => WP[p] && !generic && id != "farmers" || id == "proprietors" ? 1 : 0,
                        ("cottagers", "heat_and_light") or ("servants", "clothing") => .5,
                        ("professionals", "services") => 1.5,
                        ("proprietors", "modern_goods") => 2,
                        ("gentry", "fine_goods" or "heat_and_light" or "household_goods") => 1.5,
                        _ => 1
                    };
                    gate[j] = 1;
                    if (need == "household_goods" && (op < 0 || p < op))
                        gate[j] = id is "farmers" or "servants" or "hands" ? .5 : id == "cottagers" ? 0 : 1;
                    if ((need is "stimulants" or "intoxicants" or "luxury_drinks") && (ha < 0 || p < ha)
                        && (id is "cottagers" or "servants")) gate[j] = .5;
                }
            }
        }

        // Pass adults only for a valid active population matrix. Otherwise use
        // the starting age mix when present, then the participation fallback.
        public double Workers(int p, double heads, double? adults = null, double startAdult = 0, double startTotal = 0)
            => adults.HasValue ? adults.Value * PW[p] :
               startTotal > 0 ? heads * startAdult * PW[p] : heads * Part[p] / lp.Hps;

        public double ExpectedWl(int p, double lit, double sub = 0)
        {
            double basis = Strata[p] == "upper" ? 15 : Strata[p] == "middle" ? 10 : 5;
            double k = 1 - .75 * Math.Max(0, Math.Min(1, sub));
            return Math.Min(99, basis + 5 * Math.Max(0, Math.Min(1, lit)) * k);
        }

        public HouseholdPlan.Quantities GroupQ(int p, int tier, double heads, double workers, double eSv, double? city = null) =>
            GroupQ(p,tier,heads,workers,eSv,city,new double[lp.NN*4],new double[4]);

        internal HouseholdPlan.Quantities GroupQ(int p,int tier,double heads,double workers,double eSv,
            double? city,double[] q,double[] service)
        {
            double wf = heads > 0 ? Math.Min(heads, workers) : 0;
            double dc = heads > 0 ? (wf + .5 * (heads - wf)) / heads : 1;
            if (lp.Packages != null)
            {
                for (int j = 0; j < q.Length; j++) q[j] = lp.Bq[j] * dc;
                return new HouseholdPlan.Quantities(q, service, dc, p == lp.Co ? .05 : 1);
            }
            bool yeoman = p == lp.Co && tier == 2;
            for (int i = 0; i < lp.NN; i++)
            {
                var need = lp.List[i];
                int j = p * lp.NN + i;
                double m = mult[j];
                if (p == lp.Sv && (i == lp.Staple || need.Lodging || need.Id == "heat_and_light")) m *= 1 - eSv;
                if (need.Lodging && city.HasValue) m = heads > 0 ? city.Value / heads : 0;
                double access = p == lp.Co && i == lp.Household ? (yeoman ? .5 : 0) : gate[j];
                double ru = need.Lodging ? lp.RuLodging : lp.RuGood;
                for (int k = 0; k < 4; k++)
                    q[i * 4 + k] = lp.Bq[i * 4 + k] * m * (k <= 1 ? access : 1) * ru * (12d / 52) * dc;
            }
            for (int k = 0; k < 4; k++) service[k] = ds[p * 4 + k] * dc;
            if (yeoman) service[2] = service[3] = .05;
            return new HouseholdPlan.Quantities(q, service);
        }

        public double[] PlotShares(double coWorkers, double coOwn, double crewPeas, double[] onPlot = null, int offset = 0)
        {
            var shares = new double[lp.NP];
            double free = lp.Co >= 0 ? Math.Max(0, coWorkers - coOwn - crewPeas) : 0;
            double total = free;
            if (onPlot != null)
                for (int p = 0; p < lp.NP; p++) if (p != lp.Co) total += onPlot[offset + p];
            if (total > 0)
                for (int p = 0; p < lp.NP; p++)
                    shares[p] = p == lp.Co ? free / total : onPlot != null ? onPlot[offset + p] / total : 0;
            return shares;
        }

        public double PlotMade(int s, double capacity, double run, double plotYield, double plotP0,
            double coWorkers, double? fertility, double outputMod)
        {
            if (lp.StapleGood < 0 || !(capacity > 0) || !(run > 0)) return 0;
            double f = fertility ?? (double?)tables["states"][s]["farmYield"] ?? (double?)tables["states"][s]["fertility"] ?? 1;
            double land = lp.Test && lp.Co >= 0 ? Math.Max(coWorkers, plotP0) : plotP0;
            return plotYield * Math.Min(capacity, land) * run * f * outputMod;
        }
    }
}
