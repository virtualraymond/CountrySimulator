using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Immigration
    {
        static double[] Read(JToken field)
        {
            var bytes = (byte[])field;
            var result = new double[bytes.Length / 8];
            Buffer.BlockCopy(bytes, 0, result, 0, bytes.Length);
            return result;
        }

        static double Push(JToken profile, JToken hungry, double year)
        {
            if (!(profile["push"] is JObject push)) return 1;
            bool active = (string)push["kind"] switch
            {
                "hungry" => hungry is JObject && year >= (double)hungry["from"] && year < (double)hungry["to"],
                "years" => year >= (double)push["from"] && year < (double)push["to"] + 1,
                _ => false
            };
            return active ? (double)push["mult"] : 1;
        }

        static double PortValue(JToken pt)
        {
            double land = (double)pt["free"] > 0 && (int)pt["tenure"] == 3 ? (double)pt["plot"] : 0;
            double wage = (double)pt["wage"] * (1 - (double)pt["u"]);
            double rent = (double)pt["rent"] * .5 / .45;
            double living = .02 * (double)pt["wfh"] * (double)pt["ls"];
            return (double)pt["par"] * Math.Max(wage - rent + living, land);
        }

        internal sealed class Arrivals
        {
            internal readonly List<Entry> Entries=new List<Entry>();
            internal readonly List<(int State,int Region,double Back,double Payment,double Remit)> Returns=new();
        }
        internal sealed class Entry
        {
            internal int State,Region,Key;
            internal double Amount;
            internal List<(int Group,double Child,double Adult,double Old,double Gold)> Groups;
            internal double[] Note;
            internal JObject Export()
            {
                var row=new JObject { ["t"]=State,["r"]=Region,["k"]=Key,["amount"]=Amount,
                    ["groups"]=new JArray(Groups.Select(g=>new JArray(g.Group,g.Child,g.Adult,g.Old,g.Gold))) };
                if(Note!=null)row["note"]=new JArray(Note);
                return row;
            }
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            if (!(bool)packet["active"]) return new JObject();
            double mf = (double)packet["mf"], year = (double)packet["year"], hand = (double)packet["hand"];
            int ha = (int)packet["hands"];
            var profiles = (JArray)packet["profiles"];
            var owners = packet["nation"].ToObject<int[]>();
            var wages = packet["relative"].ToObject<double[]>();
            var laws = packet["law"].ToObject<int[]>();
            var people = Read(packet["people"]);
            var berth = Read(packet["left"]);
            var arrived = Read(packet["arrived"]);
            var prior = Read(packet["noted"]);
            var five = Read(packet["five"]);
            var ten = Read(packet["ten"]);
            var ports = packet["routes"].Select(p => (state: (int)p["t"], value: PortValue(p), sail: p["sail"].ToObject<double[]>())).ToArray();
            var result=Calculate(tables,mf,year,hand,ha,profiles.ToArray(),packet["hungry"].ToArray(),owners,wages,laws,
                people,berth,arrived,prior,five,ten,ports,packet["purse"]?.ToObject<double[]>());
            return new JObject {
                ["entries"]=new JArray(result.Entries.Select(e=>e.Export())),
                ["returns"]=new JArray(result.Returns.Select(r=>new JArray(r.State,r.Region,r.Back,r.Payment,r.Remit)))
            };
        }

        internal static Arrivals Calculate(GameTables tables,double mf,double year,double hand,int ha,
            JToken[] profiles,JToken[] hungry,int[] owners,double[] wages,int[] laws,double[] people,double[] berth,
            double[] arrived,double[] prior,double[] five,double[] ten,(int state,double value,double[] sail)[] ports,double[] purse)
        {
            int regions=profiles.Length,professions=wages.Length;
            var population=new double[laws.Length];
            var result=new Arrivals();
            for (int s = 0; s < owners.Length; s++)
            {
                double total = 0;
                for (int i = 3 * s * professions; i < 3 * (s + 1) * professions; i++) total += people[i];
                population[owners[s]] += total;
            }

            purse??=new double[regions];
            // Reserve against the same purse in the order payAcross will debit it.
            double Reserve(int r, double wanted)
            {
                double amount = Math.Min(Math.Max(0, purse[r]), wanted);
                if (!(amount > 0)) return 0;
                purse[r] -= amount;
                return amount;
            }
            double Value(int r, int q) => Emigration.Prospects(profiles[r], year, hand, wages[q] / wages[ha]);
            var home = new double[regions];
            for (int r = 0; r < regions; r++) home[r] = Value(r, ha);
            var entries=result.Entries;
            var byOwner=new List<int>[laws.Length];
            for(int i=0;i<ports.Length;i++)
            {
                int owner=owners[ports[i].state];
                if((uint)owner<(uint)laws.Length) (byOwner[owner]??=new List<int>()).Add(i);
            }
            for (int n = 0; n < laws.Length; n++)
            {
                double policy = laws[n] == 0 ? .1 : laws[n] == 1 ? .6 : 1;
                for (int r = 0; r < regions; r++)
                {
                    if (!(profiles[r] is JObject profile)) continue;
                    double kIn = (double?)profile["kIn"] ?? 0;
                    if (!(kIn > 0) || year < ((double?)profile["kInFrom"] ?? 0)) continue;
                    int t = -1, k = n * regions + r;
                    double dest = 0, duration = 0;
                    if(byOwner[n]==null) continue;
                    foreach (int index in byOwner[n])
                    {
                        var port=ports[index];
                        if (port.sail[r] < 0) continue;
                        if (t < 0 || port.value > dest)
                        {
                            t = port.state;
                            dest = port.value;
                            duration = port.sail[r];
                        }
                    }
                    double push = Push(profile, hungry[r], year);
                    double amount = 0;
                    if (t >= 0 && home[r] > 0)
                    {
                        double ties = population[n] > 0 ? arrived[k] / (.05 * population[n]) : 0;
                        double cost = (duration + 39) * (1 - .5 * Math.Min(1, ties));
                        double net = dest / home[r] - 1 - cost / 52;
                        amount = kIn * push * Math.Max(0, net) * policy * population[n] * mf / 12;
                        amount = Math.Min(amount, Math.Max(0, berth[t]));
                    }
                    bool note = (prior[k] == 0 && amount > 0) ||
                        (prior[k] > 0 && (!(amount > 0) || Math.Abs(amount / prior[k] - 1) >= .25));
                    if (!(amount > 0) && !note) continue;
                    var groups=new List<(int,double,double,double,double)>();
                    if (amount > 0)
                    {
                        berth[t] -= amount;
                        foreach (var share in ((JObject)profile["sends"]).Properties())
                        {
                            int q = tables["professions"].IndexOf(share.Name);
                            if (q < 0 || !((double)share.Value > 0)) continue;
                            double count = amount * (double)share.Value;
                            double gold = Reserve(r, count * 4 * Value(r, q) * (12d / 52));
                            groups.Add((t * professions + q, .20 * count, .75 * count, .05 * count, gold));
                        }
                    }
                    var entry=new Entry { State=Math.Max(0,t),Region=r,Key=k,Amount=amount,Groups=groups };
                    if(note)entry.Note=new[]{home[r],dest,push};
                    entries.Add(entry);
                }
            }

            // The return payment precedes the remittance even for the same
            // state, profession and region. The bank ledger records both.
            var returns=result.Returns;
            for (int s = 0; s < owners.Length; s++)
                for (int r = 0; r < regions; r++)
                {
                    int k = s * regions + r;
                    double back = .0025 * mf * five[k];
                    double payment = back > 0 ? Reserve(r, back * 12 * home[r] * .45) : 0;
                    double remit = Reserve(r, .05 * home[r] * .45 * 12 * ten[k] * mf / 12);
                    if (back > 0 || remit > 0) returns.Add((s,r,back,payment,remit));
                }
            return result;
        }
    }
}
