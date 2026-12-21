using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BankMonth
    {
        internal sealed class Bank
        {
            internal double Capital,Deposits,Conf,Par,Loans,Foreign,Bonds,ForeignBonds,Extra,Speed,OldLend,OldConf,LastConf,Loss;
            internal int PanicWeek,Phase,Strain,NoFail,ProfitStart;
            internal bool Clearing,Panic,Bailout;
            internal double? Average;
            internal double[] Profit;
            internal (int Kind,double Cash)[] Holders;
            internal (int type,int id)[] HolderIds;
        }

        internal sealed class Outcome
        {
            internal double Dividend,Lend,Loss,Norm,Share,Target,BeforeFailure,Growth,Conf,Drop;
            internal int Phase,Timer;
            internal string Act;
            internal List<(int Nation,double Confidence,double Hit,double Exposure)> Hits;
            internal Resolution Failure;
        }

        internal sealed class Resolution
        {
            internal double Recap,Rescued,Cut,Share,Shortfall,Conf;
            internal int Freeze,Until;
            internal bool Bailout;
            internal List<(int Holder,double Charge)> Cuts;
        }

        static double Surprise(double[] profit,int start,double? average)
        {
            double older = 0, recent = 0;
            for (int i = 0; i < 33; i++) older += profit[start+i];
            for (int i = 33; i < 36; i++) recent += profit[start+i];
            double expected = older / 33 * 3;
            double size = average.HasValue ? 13 * average.Value : 1;
            return (recent - expected) / Math.Max(Math.Max(Math.Abs(expected), size), 1);
        }

        static int Phase(int previous, double conf, bool rising, double growth, bool panic)
        {
            if (panic) return 3;
            bool low = previous == 3 || previous == 4;
            if (low && conf < 40 && !rising) return 4;
            if (growth > .15) return 2;
            if ((low || previous == 0) && growth < .05) return 0;
            return growth >= .05 ? 1 : previous;
        }

        static List<(int,double,double,double)> Contagion(IEnumerable<(int Debtor,int Lender,double Amount)> claims, Bank[] banks, int n)
        {
            var exposure=new double[banks.Length];
            foreach(var claim in claims)
            {
                if(claim.Debtor!=n)continue;
                int m=claim.Lender;
                exposure[m]+=claim.Amount*(banks[n].Par/banks[m].Par);
            }
            var hits=new List<(int,double,double,double)>();
            for (int m = 0; m < banks.Length; m++)
            {
                if (m == n || !(exposure[m] > 0)) continue;
                Bank lender = banks[m];
                double hit = Math.Min(50, 150 * exposure[m] / Math.Max(lender.Capital, 1));
                if (lender.Clearing) hit /= 2;
                if (!(hit > 0)) continue;
                lender.Conf = Math.Max(2, lender.Conf - hit);
                hits.Add((m,lender.Conf,hit,exposure[m]));
            }
            return hits;
        }

        // Mirror the live accounting order for subsequent contagion and crisis
        // decisions. Only bankOp changes the actual capital and deposit balances.
        static Resolution Failure(Bank bank, double dividend, int week)
        {
            var holders=bank.Holders;
            var balances = new double[holders.Length];
            int owner = -1, treasury = -1;
            double positive = 0;
            for (int i = 0; i < holders.Length; i++)
            {
                int kind = holders[i].Kind;
                balances[i] = holders[i].Cash;
                if (kind == 1) { owner = i; balances[i] += dividend; }
                if (kind == 2) treasury = i;
                positive += Math.Max(0, balances[i]);
            }
            bool bailout = bank.Bailout;
            double deposits = Math.Max(0, bank.Deposits);
            double need = (.016 * deposits - bank.Capital) / (1 + .016);
            double recap = Math.Min(Math.Min(need, Math.Max(0, balances[owner])), deposits);
            double rescued = bailout ? Math.Min(Math.Min(need - recap, Math.Max(0, balances[treasury])), deposits - recap) : 0;
            double eligible = Math.Max(0, positive - recap - rescued);
            double gap = need - recap - rescued;
            double cut = Math.Min(gap, .30 * Math.Min(deposits - recap - rescued, eligible));
            double share = eligible > 0 ? cut / eligible : 0;
            void Charge(int i, double amount)
            {
                if (!(amount > 0)) return;
                balances[i] -= amount;
                bank.Capital += amount;
                bank.Deposits -= amount;
            }
            Charge(owner, recap);
            Charge(treasury, rescued);
            var cuts = new List<(int,double)>();
            if (share > 0)
            {
                for (int i = 0; i < balances.Length; i++)
                {
                    if (!(balances[i] > 0)) continue;
                    double amount = balances[i] * share;
                    cuts.Add((i,amount));
                    Charge(i, amount);
                }
            }
            bank.Conf = Math.Max(bank.Conf, 10);
            return new Resolution {
                Recap=recap,Rescued=rescued,Bailout=bailout,Cuts=cuts,Cut=cut,Share=share,
                Shortfall=(gap-cut)*(1+.016),Conf=bank.Conf,Freeze=week+26,Until=week+104
            };
        }

        static double Dividend(Bank bank,out double lend)
        {
            lend=bank.Loans+bank.Foreign+bank.Bonds+bank.ForeignBonds;
            double threshold=.10 * Math.Max(lend,.2 * bank.Deposits);
            return bank.Capital>threshold ? .10 * (bank.Capital-threshold) : 0;
        }

        // Snapshot balances before posting, but test solvency after the dividend.
        // A negative lending book and negative deposits can put the target below zero.
        internal static bool NeedsHolders(Bank bank,int week)
        {
            if(week<bank.NoFail)return false;
            if(bank.Capital<0)return true;
            return bank.Deposits<0 && bank.Capital-Dividend(bank,out _)<0;
        }

        internal static (Outcome[] Rows,double? Crisis) Calculate(int week,int last,Bank[] banks,
            IEnumerable<(int Debtor,int Lender,double Amount)> claims)
        {
            // A single panic streams the claims. On a second trigger, group the
            // remaining debtors once without aggregating or reordering claims.
            bool scanned=false;
            List<(int,int,double)>[] byDebtor=null;
            IEnumerable<(int,int,double)> ForDebtor(int n)
            {
                if(!scanned || (byDebtor==null && n==banks.Length-1))
                {
                    scanned=true;
                    return claims;
                }
                if(byDebtor==null)
                {
                    byDebtor=new List<(int,int,double)>[banks.Length];
                    foreach(var claim in claims)
                        if(claim.Debtor>=n && claim.Debtor<banks.Length)
                            (byDebtor[claim.Debtor]??=new List<(int,int,double)>()).Add(claim);
                }
                return byDebtor[n]??Enumerable.Empty<(int,int,double)>();
            }
            var actions=new Outcome[banks.Length];
            for(int n=0;n<banks.Length;n++)
            {
                var bank=banks[n];
                double dividend = Dividend(bank,out double lend);
                bank.Capital -= dividend;
                bank.Deposits += dividend;

                double loss=bank.Loss;
                double norm = Math.Max(bank.Capital, .08 * lend);
                double share = loss / Math.Max(norm, 1);
                double surprise = Surprise(bank.Profit,bank.ProfitStart,bank.Average);
                double target = Math.Min(95, Math.Max(2, 60 + 100 * surprise - 300 * loss / Math.Max(norm, 1) + bank.Extra));
                double speed = bank.Speed;
                double current = bank.Conf;
                double next = current + (target > current ? .05 : .15) * (target - current);
                bank.Conf = speed == 1 ? next : current + speed * (next - current);
                var action=new Outcome { Dividend=dividend,Lend=lend,Loss=loss,Norm=norm,Share=share,Target=target };
                bool panic = bank.Panic;
                if (!panic && loss > (1d / 3) * norm)
                {
                    panic = true;
                    bank.Conf = Math.Min(bank.Conf, 10);
                    bank.PanicWeek = week;
                    action.Act = "panic";
                    action.Hits = Contagion(ForDebtor(n), banks, n);
                }
                else if (panic && loss < (1d / 6) * norm)
                {
                    panic = false;
                    action.Act = "calm";
                    action.Hits = new List<(int,double,double,double)>();
                }
                action.BeforeFailure = bank.Conf;
                if (bank.Capital < 0 && week >= bank.NoFail)
                {
                    action.Failure = Failure(bank, dividend, week);
                    panic = false;
                }
                if (!panic) bank.Conf = Math.Max(bank.Conf, 20);
                double oldLend = bank.OldLend;
                double growth = oldLend > 1 ? lend / oldLend - 1 : 0;
                action.Growth = growth;
                action.Conf = bank.Conf;
                action.Phase = Phase(bank.Phase, bank.Conf, bank.Conf > bank.LastConf, growth, panic);
                double drop = bank.OldConf - bank.Conf;
                if (drop >= 5 && week >= bank.Strain)
                {
                    action.Timer = 13;
                    action.Drop = drop;
                }
                actions[n]=action;
            }
            double total = 0, affected = 0;
            foreach (var bank in banks)
            {
                total += Math.Max(0, bank.Deposits);
                if (bank.PanicWeek > week - 52) affected += Math.Max(0, bank.Deposits);
            }
            double fraction=total>0?affected/total:0;
            return (actions,fraction>=.4 && week-last>=52 ? fraction : (double?)null);
        }

        // External fixtures still use the packet shape.
        public static JObject Run(JObject packet,GameTables tables)
        {
            int week=(int)packet["week"];
            var banks=packet["rows"].Select(row=>new Bank {
                Capital=(double)row["capital"],Deposits=(double)row["deposits"],Conf=(double)row["conf"],
                Par=(double)row["par"],PanicWeek=(int)row["panicWeek"],Clearing=(bool)row["clearing"],
                Loans=(double)row["loans"],Foreign=(double)row["foreign"],Bonds=(double)row["bonds"],
                ForeignBonds=(double)row["foreignBonds"],Extra=(double)row["extra"],Speed=(double)row["speed"],
                OldLend=(double)row["oldLend"],OldConf=(double)row["oldConf"],LastConf=(double)row["lastConf"],
                Loss=row["loss"].Values<double>().Sum(),Profit=row["profit"].Values<double>().ToArray(),
                Phase=(int)row["phase"],Strain=(int)row["strain"],NoFail=(int)row["noFail"],Panic=(bool)row["panic"],
                Average=(double?)row["avg"],Bailout=(bool?)row["bailout"]??false,
                Holders=(row["cash"] as JArray)?.Select(x=>((int)x[0],(double)x[1])).ToArray()
            }).ToArray();
            IEnumerable<(int,int,double)> Claims()
            {
                foreach(var l in packet["loans"])yield return ((int)l[0],(int)l[1],(double)l[2]+(double)l[3]);
                foreach(var b in packet["bonds"])yield return ((int)b[0],(int)b[1],(double)b[2]);
            }
            var result=Calculate(week,(int?)packet["last"]??week,banks,Claims());
            var rows=new JArray();
            foreach(var a in result.Rows)
            {
                var row=new JObject {
                    ["dividend"]=a.Dividend,["lend"]=a.Lend,["loss"]=a.Loss,["norm"]=a.Norm,
                    ["share"]=a.Share,["target"]=a.Target
                };
                if(a.Act!=null)
                {
                    row["act"]=a.Act;
                    row["hits"]=new JArray(a.Hits.Select(h=>new JArray(h.Nation,h.Confidence,h.Hit,h.Exposure)));
                }
                row["beforeFailure"]=a.BeforeFailure;
                if(a.Failure is Resolution f)
                    row["failure"]=new JObject {
                        ["recap"]=f.Recap,["rescued"]=f.Rescued,["bailout"]=f.Bailout,
                        ["cuts"]=new JArray(f.Cuts.Select(c=>new JArray(c.Holder,c.Charge))),
                        ["cut"]=f.Cut,["share"]=f.Share,["shortfall"]=f.Shortfall,
                        ["conf"]=f.Conf,["freeze"]=f.Freeze,["until"]=f.Until
                    };
                row["growth"]=a.Growth;row["conf"]=a.Conf;row["phase"]=a.Phase;
                if(a.Timer!=0){row["timer"]=a.Timer;row["drop"]=a.Drop;}
                rows.Add(row);
            }
            var output=new JObject {["rows"]=rows};
            if(result.Crisis.HasValue)output["crisis"]=result.Crisis.Value;
            return output;
        }
    }
}
