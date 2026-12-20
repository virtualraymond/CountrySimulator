using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance spans the count, campaign rolls and final shares in a single
    // politics update. No election or RNG state is retained between counts.
    public sealed class Clout
    {
        const int Groups = 8;
        static readonly double[] Strength = { 0,.03,.04,.05,.1,.15,.25,.35,.45,.6,.75,.9,1.4,1.9,2.4,4.6,6.8,9,12,15,18,
            22,26,30,34,39,44,49,54,59,65,71,77,83,89,95,102,109,116,123,130,140,150,160,170,185,200,215,230,250 };
        static readonly string[] Effects = { "Electoral confidence", "Bureaucracy", "Education", "Free Speech", "Homesteading",
            "Zero floor", "Capital", "Internal Security", "Autocracy", "Monarchy", "Command Economy" };
        static readonly double[] Devout = { .3, .15, 0, -.5 }, Faith = { 1.5, 1.25, 1, .1 }, Press = { -5, 0, 5, 10 };
        int states, nations, professions;
        double[] nation, heads, supporters, population, support, local, modifier, wealth, fixedClout;

        // Preserve first-insertion order for the saved breakdown, including
        // effects that cancel to zero over multiple population groups.
        internal sealed class Totals
        {
            readonly string[] keys;
            // Values are indexed by profession/effect. The first 'count'
            // Order entries preserve first contribution order even at zero.
            readonly (double Value,int Order,bool Seen)[] slots;
            int count;
            internal Totals(string[] names)
            {
                keys=names;
                slots=new (double,int,bool)[keys.Length];
            }
            internal void Add(int index,double value)
            {
                if(!slots[index].Seen)
                {
                    slots[index].Seen=true;
                    slots[count++].Order=index;
                }
                slots[index].Value+=value;
            }
            internal JObject Export()
            {
                var row=new JObject();
                for(int j=0;j<count;j++)
                {
                    int i=slots[j].Order;
                    row[keys[i]]=slots[i].Value;
                }
                return row;
            }
            public void Write(BinaryWriter writer)
            {
                writer.Write(checked((byte)count));
                for(int j=0;j<count;j++)
                {
                    int i=slots[j].Order;
                    var bytes=Encoding.UTF8.GetBytes(keys[i]);
                    writer.Write(checked((byte)bytes.Length));
                    writer.Write(bytes);
                    writer.Write(slots[i].Value);
                }
            }
        }
        static readonly string[] BonusNames={"Temporary effects","Tenant Farmers","Serfdom","Local Police",
            "Militarized Police","National Guard","Health System","Church and State","Private Schools"};
        internal sealed class Detail
        {
            internal readonly Totals Jobs,Changes=new Totals(Effects),Bonuses=new Totals(BonusNames);
            internal Detail(string[] names)=>Jobs=new Totals(names);
            public double Base,Modifier,Election;

            internal JObject View()=>new JObject {
                ["professions"]=Jobs.Export(),["effects"]=Changes.Export(),["wealth"]=Base,
                ["election"]=Election,["modifier"]=Modifier,["bonuses"]=Bonuses.Export()
            };
        }

        // The breakdown is read-only once election weights have been attached.
        // A panel requests a single row. Only the save writer needs the whole set.
        internal sealed class Breakdown
        {
            internal readonly Detail[] Rows;
            internal Breakdown(Detail[] rows)=>Rows=rows;
            internal JArray Export()
            {
                var result=new JArray();
                foreach(var row in Rows)result.Add(row.View());
                return result;
            }
            internal JObject At(int i)=>(uint)i<(uint)Rows.Length?Rows[i].View():null;
        }
        sealed class Policy
        {
            public readonly int Land, Education, Bureau, Church, Speech, Franchise, Economy, Cabinet;
            public readonly double Investment, Schools, Food, Loss, Landowners, Armed, Petty, Officers, Health;
            public readonly int HealthGroup;
            public readonly bool Agitation, Labour, Academia, Corporatism;
            public Policy(Func<double> next)
            {
                int Code() => (int)next();
                Land = Code(); Education = Code(); Bureau = Code(); Church = Code();
                Speech = Code(); Franchise = Code(); Economy = Code(); Cabinet = Code();
                Investment = next(); Schools = next(); Food = next(); Loss = next();
                Landowners = next(); Armed = next(); Petty = next(); Officers = next();
                HealthGroup = Code(); Health = next();
                Agitation = Code() != 0; Labour = Code() != 0; Academia = Code() != 0; Corporatism = Code() != 0;
            }
        }

        static double Clamp(double value) => Math.Max(0, Math.Min(1, value));
        static double Pick(double[] entries, int i, double fallback) =>
            entries == null || !Finite(entries[i]) ? fallback : entries[i];
        static bool Finite(double value) => !double.IsNaN(value) && !double.IsInfinity(value);
        static double Activity(string type, bool upper, double lit, double fed, Policy law, double org)
        {
            var (basis, factor) = type switch
            {
                "peasants" => (.1, .5), "laborers" => (.1, .7), "farmers" => (.4, .4),
                "machinists" => (.25, .6), "engineers" => (.5, 1.0), "clerks" => (.2, .6),
                "bureaucrats" or "clergymen" => (.5, .5), "shopkeepers" => (.3, .6),
                _ => (.7, .3)
            };
            bool severe = fed < .2;
            double distress = !Finite(fed) || fed >= .4 ? 0 : upper ? 1 :
                type == "peasants" ? (severe ? .75 : .25) : type == "laborers" ? (severe ? 1 : .25) : (severe ? 1.5 : .5);
            double labour = !law.Labour && (type == "laborers" || type == "machinists") ? .75 : 1;
            bool agitation = law.Agitation && (type is "clerks" or "engineers" or "farmers" or "laborers" or "machinists" or "peasants");
            return Clamp((basis + factor * lit) * (1 + distress) * labour * (agitation ? 1.5 : 1) * (1 + org));
        }

        // Weights are in Ledger group order, with Devout in the third slot.
        static void Weights(double[] a, string type, string strata, double sol, double lit, bool farm, Policy law)
        {
            bool home = law.Land == 3, middle = strata == "middle", lower = strata == "lower", upper = strata == "upper";
            a[0] = type switch { "capitalists" => 250 + sol, "engineers" => 50 + 2 * sol, "shopkeepers" => 25 + 2.5 * sol, _ => 0 };
            a[1] = type switch { "aristocrats" => 250, "clergymen" => 50, "officers" => 25,
                "farmers" => (25 + sol) * (home ? 1.25 : 1), _ => 0 };
            double religion = (uint)law.Church < 4 ? Faith[law.Church] : 1;
            a[2] = religion * (law.Corporatism && law.Church < 2 ? 1.25 : 1)
                * (type == "clergymen" ? 275 : type == "peasants" ? 125 : 25)
                * (law.Education == 1 ? 1 + law.Investment / 10 : 1) - 15 * lit;
            a[3] = (farm ? 0 : 50 - (middle ? sol + 10 : 0)) + (type == "machinists" ? 150 : 0)
                + (type == "laborers" ? (farm ? 50 : 100) : 0) + (type == "clerks" ? 35 - sol : 0);
            a[4] = (farm ? type == "clergymen" ? 25 : 100 : 0) +
                (type is "farmers" or "peasants" ? 200 : type == "clergymen" ? 75 : 0);
            a[5] = (law.Academia && type == "aristocrats" ? (law.Bureau == 0 ? 75 : 25) : 0)
                + (type == "academics" ? 250 : type == "bureaucrats" ? 150 : type == "clerks" ? 50 : 0)
                + (lit >= .5 ? 20 * lit : 0);
            a[6] = (law.Bureau == 3 && type == "bureaucrats" ? 50 : 0)
                + (lower ? (sol > 10 ? 2 * sol : 0) : middle ? 3 * sol : 0)
                + (type == "shopkeepers" ? 150 : 0) + (type == "clerks" ? 75 + sol : 0)
                + (type == "engineers" ? 50 : 0) + (home && type == "farmers" ? 25 : 0) + (!farm && sol >= 10 ? 2 * sol : 0);
            a[7] = (law.Bureau == 1 && type == "bureaucrats" ? 100 : 0) + 25
                + (type == "aristocrats" ? 5 : type == "officers" ? 250 : type == "soldiers" ? 100 : 0);
            if (upper || type == "officers" || (farm && (law.Land != 2 || !lower || type == "peasants"))) a[3] = 0;
            if (upper) a[4] = 0;
            if (upper || (farm && (law.Land < 2 || !middle))) a[6] = 0;
            if (lit <= .25 || !(type is "academics" or "aristocrats" or "bureaucrats" or "capitalists" or "clergymen" or "clerks" or "engineers"))
                a[5] = 0;
            for (int g = 0; g < Groups; g++) a[g] = Math.Max(0, a[g]);
        }

        static double[] Read(BinaryReader reader, int count)
        {
            var a = new double[count];
            Buffer.BlockCopy(reader.ReadBytes(count * 8), 0, a, 0, count * 8);
            return a;
        }
        static void Write(BinaryWriter writer, params double[][] arrays)
        {
            foreach (var a in arrays) foreach (double x in a) writer.Write(x);
        }
        static JObject Result(MemoryStream stream) => new JObject {
            ["data"] = stream.ToArray()
        };

        internal sealed class Pass
        {
            internal double[] Policy,Owners,Heads,Literacy,City;
            internal double[][] Optional;
            internal double[] Lean,Support,Supporters,Ballots;
            internal Breakdown Details;
        }

        public JObject Count(JObject packet, GameTables tables)=>Count(packet,tables,null);
        internal JObject Count(JObject packet,GameTables tables,Pass pass)
        {
            using var input = pass==null?new BinaryReader(new MemoryStream((byte[])packet["data"], false)):null;
            states = tables["states"].Count;
            nations = tables["nations"].Count;
            var jobs = (JArray)packet["professions"];
            professions = Math.Max(1, jobs.Count);
            int P = professions, cells = states * P, size = nations * Groups, week = (int)packet["week"];
            var laws = new Policy[nations];
            int at=0;
            double Next()=>pass==null?input.ReadDouble():pass.Policy[at++];
            for (int n = 0; n < nations; n++) laws[n] = new Policy(Next);
            nation = pass?.Owners??Read(input,states);
            heads = pass?.Heads??Read(input,cells);
            var literacy = pass?.Literacy??Read(input,cells);
            var city = pass?.City??Read(input,states);
            double[] Optional(int i,int count)=>pass!=null?pass.Optional[i]:(bool)packet["optional"][i]?Read(input,count):null;
            var levels = Optional(0, cells); var additions = Optional(1, cells); var fed = Optional(2, cells);
            var radicals = Optional(3, cells); var loyal = Optional(4, cells);
            var fixSol = Optional(5, cells); var fixLit = Optional(6, cells); var fixCity = Optional(7, states);
            fixedClout = Optional(8, size);
            support = Optional(9, cells * Groups) ?? new double[cells * Groups];
            if (input!=null && input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Clout input size mismatch");

            local = new double[cells * Groups]; supporters = new double[size]; population = new double[nations];
            wealth = new double[size]; modifier = new double[size]; Array.Fill(modifier, 1.0);
            var lean = new double[size * P]; var ballots = new double[size];
            var ids=new string[P];
            var types=new string[P];
            var strataByJob=new string[P];
            var ruralShare=new double[P];
            var jobSlot=new int[P];
            for(int i=0;i<P;i++)
            {
                ids[i]=jobs.Count==0?"":(string)jobs[i][0];
                types[i]=jobs.Count==0?"":(string)jobs[i][1];
                if(types[i]!="")
                {
                    strataByJob[i]=(string)jobs[i][2];
                    ruralShare[i]=(double)jobs[i][3];
                }
                jobSlot[i]=Array.IndexOf(ids,ids[i],0,i+1);
            }
            var first=new int[nations];
            var nextState=new int[states];
            Array.Fill(first,-1);
            for(int i=states-1;i>=0;i--)
            {
                int owner=(int)nation[i];
                if((uint)owner>=(uint)nations || owner!=nation[i])continue;
                nextState[i]=first[owner];
                first[owner]=i;
            }
            var details = new Detail[size];
            for (int k = 0; k < size; k++) details[k] = new Detail(ids);
            void Boost(int k, string name, double value)
            {
                if (value == 0) return;
                modifier[k] += value;
                details[k].Bonuses.Add(Array.IndexOf(BonusNames,name),value);
            }
            foreach (var m in packet["boosts"])
                if ((int)m["until"] > week) Boost((int)m["nation"] * Groups + (int)m["group"], "Temporary effects", (double)m["mult"]);
            var org = new double[nations * P];
            foreach (var m in packet["mods"])
            {
                if ((int)m["until"] <= week) continue;
                int prof = (int)m["prof"], n = (int)m["nation"];
                double factor = 1;
                if ((bool?)m["decay"] == true)
                    for (int y = (week - (int)m["since"]) / 52; y > 0; y--) factor *= .9;
                for (int p = 0; p < P; p++) if (prof == -1 || prof == p) org[n * P + p] += (double)m["add"] * factor;
            }

            var country = new double[Groups]; var town = new double[Groups]; var effects = new double[Effects.Length];
            var byJob = new double[P];
            for (int n = 0; n < nations; n++)
            {
                int start = n * Groups;
                Policy law = laws[n];
                var row = tables["nations"][n];
                int capital = (string)row["capital"] is string capitalId ? tables["states"].IndexOf(capitalId) : -1;
                bool monarchy = (string)row["governance"] == "monarchy";
                if (law.Land < 2) Boost(start + 1, law.Land != 0 ? "Tenant Farmers" : "Serfdom", .25);
                Boost(start + 1, "Local Police", law.Landowners);
                Boost(start + 7, "Militarized Police", law.Armed);
                Boost(start + 6, "National Guard", law.Petty);
                if (law.HealthGroup >= 0) Boost(start + law.HealthGroup, "Health System", law.Health);
                if ((uint)law.Church < 4) Boost(start + 2, "Church and State", Devout[law.Church]);
                double schools = law.Education != 0 ? law.Schools : 0;
                if (law.Education == 2) Boost(start + 5, "Private Schools", .1 * schools);
                Array.Clear(byJob, 0, P);
                for (int s=first[n];s>=0;s=nextState[s])
                for (int p = 0; p < P; p++)
                {
                    int i = s * P + p;
                    double h = heads[i];
                    if (!(h > 0)) continue;
                    population[n] += h;
                    string id = ids[p];
                    string type = types[p];
                    double sol = Pick(fixSol, i, Math.Max(0, Math.Min(99, (levels?[i] ?? 0) + (additions?[i] ?? 0))));
                    if (type != "")
                    {
                        byJob[p] += h;
                        string strata = strataByJob[p];
                        double rural = ruralShare[p], lit = Pick(fixLit, i, literacy[i]);
                        if (rural == -1) rural = 1 - Clamp(Pick(fixCity, s, city[s]));
                        Weights(country, type, strata, sol, lit, true, law);
                        Weights(town, type, strata, sol, lit, false, law);
                        double active = Activity(type, strata == "upper", lit, (fed?[i] ?? double.NaN) + law.Food, law, org[n * P + p]);
                        double total = 0;
                        for (int g = 0; g < Groups; g++)
                        {
                            double loyalty = (law.Cabinet & (1 << g)) != 0 ? loyal?[i] ?? 0 : radicals?[i] ?? 0;
                            total += support[i * Groups + g] = (country[g] * rural + town[g] * (1 - rural)) * (1 + .25 * loyalty);
                        }
                        for (int g = 0; g < Groups; g++)
                        {
                            double fraction = support[i * Groups + g] *= total != 0 ? active / total : 0;
                            lean[(n * P + p) * Groups + g] += 100 * h * fraction;
                        }
                    }
                    double level = Pick(fixSol, i, levels?[i] ?? sol);
                    int z = (int)Math.Max(0, Math.Min(99, Math.Floor(level)));
                    double basis = z <= 49 ? Strength[z] : 250 + 25 * (z - 49);
                    double office = id switch
                    {
                        "gentry" => law.Bureau == 0 ? 15 : law.Bureau == 3 ? 5 : 10,
                        "bureaucrats" => law.Bureau < 2 ? 5 : 10,
                        "officers" when law.Bureau == 1 => 5, _ => 0
                    };
                    double education = id == "professionals" || (id == "clergymen" && law.Education == 1) ? 5 * schools : 0;
                    double speech = id == "professionals" ? Press[law.Speech] : 0;
                    double farm = id == "farmers" && law.Land == 3 ? .25 : 0;
                    double extra = basis * .5 * law.Loss, raw = basis + extra + office + education + speech + farm;
                    double adjusted = Math.Max(0, raw);
                    effects[0] = extra; effects[1] = office; effects[2] = education; effects[3] = speech; effects[4] = farm;
                    effects[5] = adjusted - raw;
                    effects[6] = s == capital ? adjusted * .25 : 0;
                    effects[7] = id == "officers" ? adjusted * law.Officers : 0;
                    effects[8] = law.Franchise == 0 && (id == "gentry" || id == "officers") ? adjusted * .5 : 0;
                    effects[9] = monarchy && id == "gentry" ? adjusted * .25 : 0;
                    effects[10] = id == "bureaucrats" && law.Economy == 3 ? adjusted * .25 : 0;
                    double power = adjusted + effects[7] + effects[6] + effects[8] + effects[9] + effects[10];
                    double vote = law.Franchise == 2 || (law.Franchise == 1 && level >= 20) ? 50 * (1 - .5 * law.Loss) : 0;
                    for (int g = 0; g < Groups; g++)
                    {
                        int k = start + g;
                        double members = h * support[i * Groups + g];
                        if (members == 0) continue;
                        var d = details[k];
                        d.Jobs.Add(jobSlot[p],members);
                        d.Base += basis * members;
                        for (int j = 0; j < effects.Length; j++)
                            if (effects[j] != 0) d.Changes.Add(j,effects[j]*members);
                        supporters[k] += members;
                        wealth[k] += local[i * Groups + g] = power * members;
                        ballots[k] += vote * members;
                    }
                }
                for (int p = 0; p < P; p++) if (byJob[p] != 0)
                    for (int g = 0; g < Groups; g++) lean[(n * P + p) * Groups + g] /= byJob[p];
                for (int k = start; k < start + Groups; k++)
                {
                    if (population[n] != 0) supporters[k] /= population[n];
                    modifier[k] = Math.Max(0, modifier[k]);
                }
            }
            if(pass!=null)
            {
                pass.Lean=lean;pass.Support=support;pass.Supporters=supporters;pass.Ballots=ballots;
                for(int k=0;k<size;k++)details[k].Modifier=modifier[k];
                pass.Details=new Breakdown(details);
                return null;
            }
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            Write(output, lean, support, supporters, ballots);
            for (int k = 0; k < size; k++)
            {
                var detail = details[k];
                detail.Jobs.Write(output); detail.Changes.Write(output);
                output.Write(detail.Base); output.Write(modifier[k]); detail.Bonuses.Write(output);
            }
            return Result(bytes);
        }

        public JObject Shares(JObject packet)
        {
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"], false));
            int size = nations * Groups;
            var elected = Read(input, size);
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Election strength size mismatch");
            var result=Shares(elected);
            using var bytes = new MemoryStream();
            using var output = new BinaryWriter(bytes);
            Write(output,result.Shares,result.State,result.Profession,result.Local);
            return Result(bytes);
        }

        internal (double[] Shares,double[] State,double[] Profession,double[] Local) Shares(double[] elected)
        {
            int size=nations*Groups;
            var shares = new double[size];
            var stateWeights = new double[states * Groups];
            var professionWeights = new double[size * professions];
            for (int n = 0; n < nations; n++)
            {
                int start = n * Groups;
                double total = 0;
                for (int k = start; k < start + Groups; k++) total += (wealth[k] + elected[k]) * modifier[k];
                for (int k = start; k < start + Groups; k++) shares[k] = Pick(fixedClout, k,
                    total != 0 ? (wealth[k] + elected[k]) * modifier[k] / total : 1.0 / Groups);
            }
            for (int s = 0; s < states; s++)
            {
                int n = (int)nation[s];
                if (n < 0) continue;
                for (int p = 0; p < professions; p++)
                {
                    int i = s * professions + p;
                    if (heads[i] == 0) continue;
                    for (int g = 0; g < Groups; g++)
                    {
                        int k = n * Groups + g, j = i * Groups + g;
                        double count = supporters[k] * population[n];
                        double fraction = count != 0 ? heads[i] * support[j] / count : 0;
                        double strength = local[j] = (local[j] + fraction * elected[k]) * modifier[k];
                        professionWeights[(n * professions + p) * Groups + g] += strength;
                        stateWeights[s * Groups + g] += strength;
                    }
                }
            }
            return (shares,stateWeights,professionWeights,local);
        }
    }
}
