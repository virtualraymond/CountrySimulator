using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class Professions
    {
        internal readonly struct Slot
        {
            public readonly int From, To;
            public readonly string Condition, Basis, Split;
            public readonly bool Gap, Open;
            public readonly double Rate;

            public Slot(JToken row)
            {
                From = (int)row["from"];
                To = (int)row["to"];
                Condition = (string)row["cond"];
                Basis = (string)row["base"];
                Split = (string)row["split"];
                Gap = (bool)row["gap"];
                Open = (bool)row["open"];
                Rate = (double?)row["rate"] ?? 0;
            }
        }

        readonly Slot[] slots;
        readonly string[] ids;
        readonly int states, count, width, co, sv, ha, pr, ge;
        readonly double months;
        readonly double[] people, lit, pw, land, prior, cash, qual, level, openings, wage, farmWage, spend, plot, jobless;
        readonly short[] poor;
        readonly (int Land,int Step,bool Separation)[] laws;
        internal sealed class Inputs
        {
            internal int States,Width;
            internal double Months;
            internal Slot[] Slots=Array.Empty<Slot>();
            internal (int Land,int Step,bool Separation)[] Laws;
            internal double[] People, Lit, Weights, Land, Prior, Cash, Stock, Level, Openings,
                Wage, FarmWage, Spend, Plot, Jobless, Legacy, Wealth, Bonus, Firms, Manors;
            internal short[] Poor;
            internal void School(int s,string tech,double levels,double fill)
            {
                double rate=tech switch {
                    "university.analytical_philosophy_department"=>.20,
                    "university.philosophy_department"=>.15, _=>.10 };
                Bonus[s]+=rate*levels*fill;
            }
            internal void Owner(int s,double levels,double old,double share)
            {
                Firms[s]+=.05*levels*((1-old)*(1-share));
                Manors[s]+=.05*levels*((1-old)*share);
            }
        }

        internal readonly struct Transfer
        {
            internal readonly int Key;
            internal readonly bool Move,Note;
            internal readonly double Young,Workers,Old,Amount,Gap,Open;
            internal Transfer(int key,bool move,bool note,double young,double workers,double old,double amount,double gap,double open)
            {
                Key=key;Move=move;Note=note;Young=young;Workers=workers;Old=old;Amount=amount;Gap=gap;Open=open;
            }
        }
        readonly double[] firms, manors;

        static T[] Decode<T>(JObject packet, string key, int size = 8) where T : struct
        {
            var text = (packet[key]?.Type is null or JTokenType.Null ? null : (byte[])packet[key]);
            if (text == null) return null;
            var bytes = text;
            var values = new T[bytes.Length / size];
            Buffer.BlockCopy(bytes, 0, values, 0, bytes.Length);
            return values;
        }

        static byte[] Encode(Array values)
        {
            var bytes = new byte[Buffer.ByteLength(values)];
            Buffer.BlockCopy(values, 0, bytes, 0, bytes.Length);
            return bytes;
        }

        static Inputs DecodeInputs(JObject packet)
        {
            double[] Read(string key)=>Decode<double>(packet,key);
            int ns=(int)packet["states"];
            var input=new Inputs {
                States=ns,Months=(double)packet["mf"],Width=(int)packet["width"],
                Slots=packet["slots"].Select(r=>new Slot(r)).ToArray(),
                Laws=packet["laws"].Select(r=>((int)r[0],(int)r[1],(bool)r[2])).ToArray(),
                People=Read("n"),Lit=Read("lit"),Weights=Read("pw"),Land=Read("land"),Prior=Read("prior"),
                Cash=Read("cash"),Level=Read("level"),Openings=Read("openings"),Wage=Read("wage"),
                FarmWage=Read("wfh"),Spend=Read("spendWeek"),Plot=Read("plotIncome"),Jobless=Read("u"),
                Poor=Decode<short>(packet,"poor",2),Stock=Read("qual"),Legacy=Read("legacy"),Wealth=Read("wealth"),
                Bonus=new double[ns],Firms=new double[ns],Manors=new double[ns]
            };
            foreach(var r in packet["schools"])input.School((int)r[0],(string)r[1],(double)r[2],(double)r[3]);
            foreach(var r in packet["owners"])input.Owner((int)r[0],(double)r[1],(double)r[2],(double)r[3]);
            return input;
        }

        Professions(Inputs input, GameTables tables)
        {
            ids = tables.Rows("professions").Select(r => (string)r["id"]).ToArray();
            if (ids.Length == 0) ids = new[] { "people" };
            count = ids.Length;
            co = Array.IndexOf(ids, "cottagers");
            sv = Array.IndexOf(ids, "servants");
            ha = Array.IndexOf(ids, "hands");
            pr = Array.IndexOf(ids, "proprietors");
            ge = Array.IndexOf(ids, "gentry");
            states=input.States; months=input.Months; width=input.Width;
            slots=input.Slots; laws=input.Laws;
            people=input.People; lit=input.Lit; pw=input.Weights; land=input.Land;
            prior=input.Prior; cash=input.Cash; level=input.Level; openings=input.Openings;
            wage=input.Wage; farmWage=input.FarmWage; spend=input.Spend; plot=input.Plot;
            jobless=input.Jobless; poor=input.Poor;
            qual=input.Stock??new double[lit.Length*count];
            Qualifications(input.Bonus,input.Stock==null,input.Legacy,input.Wealth);
            firms=input.Firms; manors=input.Manors;
        }

        static double Growth(string from, string to, double w, double l, bool serf, bool separation)
        {
            double excess = l - .2;
            switch (to)
            {
                case "farmers": return Math.Min(w, 30) / 2 * (from is "cottagers" or "hands" ? 2 : 1) * (serf ? .2 : 1);
                case "operatives": return Math.Max(0, l - .1) * 20 * (from == "hands" ? 2 : 1) * (serf ? .05 : 1);
                case "bookkeepers": return l * 20 * (from == "hands" ? 2 : 1) * (serf ? .1 : 1);
                case "clergymen": return excess <= 0 ? -1 : excess * 20 * (from is "professionals" or "gentry" ? 5 : 1)
                    * (serf ? .1 : 1) * (separation ? .5 : 1);
            }
            if (serf) return 0;
            switch (to)
            {
                case "mechanics": return excess <= 0 ? -2 : (excess * 10 + w / 20) * (from == "operatives" ? 5 : from == "bookkeepers" ? 4 : 1);
                case "professionals": return excess <= 0 ? -1 : (excess * 20 + w / 10) * (from is "bookkeepers" or "gentry" ? 5 : 1);
                case "bureaucrats": return excess <= 0 ? -1 : excess * 20 * 2 * (from is "bookkeepers" or "clergymen" ? 5 : 1);
                case "officers": return Math.Max(0, excess) * 10 * (from == "gentry" ? 5 : 1);
                case "merchants": return Math.Max(0, w - 5) * (from == "bookkeepers" ? 5 : from == "farmers" ? 4 : 1);
                case "proprietors": return w > 10 ? ((w - 10) / 5 + 2 * l) * (from is "merchants" or "mechanics" ? 5 : 1) : -2;
                case "gentry": return w < 15 ? -2 : ((w - 14) / 20 + Math.Max(0, w - 20) / 5) * (.5 + l / 2)
                    * (from == "bureaucrats" ? 2 : from == "officers" ? 3 : from is "farmers" or "clergymen" ? 5 : 1);
                default: return 0;
            }
        }

        void Qualifications(double[] bonus, bool seed, double[] legacy, double[] wealth)
        {
            // Each state owns disjoint poor-month and qualification ranges.
            void State(int s)
            {
                bool bonded = laws[s].Step == 0, separation = laws[s].Separation;
                for (int q = 0; q < count; q++)
                {
                    int g = s * count + q;
                    double work = people[g * 3 + 1];
                    if (level != null && (q == pr || q == ge)) poor[g] = (short)(level[g] < 3 ? Math.Min(32000, poor[g] + 1) : 0);
                    for (int p = 0; p < count; p++)
                    {
                        if (p == q || p == ha || p == co || p == sv) continue;
                        int i = g * count + p;
                        bool carry = seed && p == pr && legacy != null;
                        double rate = Growth(ids[q], ids[p], wealth?[g] ?? 0, lit[g], bonded && q == co, separation);
                        double delta = work * rate * .0003 * (seed && !carry ? 60 : months) * (rate > 0 ? 1 + bonus[s] : 1);
                        qual[i] = Math.Max(0, Math.Min(work, (carry ? legacy[g] : qual[i]) + delta));
                    }
                }
            }
            if(states<128)for(int s=0;s<states;s++)State(s);
            else System.Threading.Tasks.Parallel.For(0,states,State);
        }

        double Request(int s, Slot r, out double gap)
        {
            gap = 0;
            int offset = s * count, g = offset + r.From, o = g * 3;
            double work = people[o + 1];
            if (!(work > 0)) return 0;
            switch (r.Condition)
            {
                case "plot": if (!(wage[offset + r.To] > 1.2 * plot[s])) return 0; break;
                case "savings":
                    double heads = people[o] + work + people[o + 2];
                    if (!((heads > 0 ? Math.Max(0, cash[g]) / heads : 0) >= 26 * spend[g])) return 0;
                    break;
                case "owner": return Math.Min(work, qual[g * count + r.To]);
                case "land": if (!(land[s] > 0)) return 0; break;
                case "noland": if (land[s] > 0) return 0; break;
                case "poor":
                    if (poor[g] < (r.From == pr ? 12 : 24)) return 0;
                    double pool = r.To == ha ? work : qual[g * count + r.To];
                    return Math.Min(pool, openings[offset + r.To] / pw[r.To]);
            }
            double k = r.Rate;
            if (r.Gap)
            {
                double Effective(int p) => wage[offset + p] + (p == sv ? .3 * farmWage[s] : 0);
                double from = Effective(r.From), to = Effective(r.To);
                double diff = from > 0 ? Math.Min(2, to / from - 1) : to > 0 ? 2 : 0;
                if (!(diff > 0)) return 0;
                gap = diff;
                k *= diff;
            }
            double basis = r.Basis == "lit" ? lit[g] * work : r.Basis == "jobless" ? jobless[g] * work : work;
            double value = k * months * basis;
            if (r.Split == "lit") value *= lit[g];
            else if (r.Split == "illit") value *= 1 - lit[g];
            if (r.From == co && laws[s].Land == 0) value *= .25;
            return Math.Min(value, work);
        }

        void Allocate(int s, double[] x, double[] leaving, double[] wanted)
        {
            int offset = s * count;
            double Work(int p) => people[(offset + p) * 3 + 1];
            void Limit(int target, bool exits, double maximum)
            {
                bool Matches(Slot r) => exits ? r.From == target && r.Condition == "poor" : r.To == target;
                double total = 0;
                for (int i = 0; i < slots.Length; i++) if (Matches(slots[i])) total += x[i];
                if (total > maximum)
                    for (int i = 0; i < slots.Length; i++) if (Matches(slots[i])) x[i] *= maximum / total;
            }
            if (pr >= 0) Limit(pr, false, Math.Max(0, firms[s] / pw[pr] - Work(pr)));
            if (ge >= 0) Limit(ge, false, Math.Max(0, manors[s] / pw[ge] - Work(ge)));
            if (pr >= 0) Limit(pr, true, Work(pr) * months * .02);
            if (ge >= 0) Limit(ge, true, Work(ge) * months * .01);

            // Cap departures before applying constraints at destinations.
            Array.Clear(leaving,0,count);
            Array.Clear(wanted,0,count);
            for (int i = 0; i < slots.Length; i++) leaving[slots[i].From] += x[i];
            for (int i = 0; i < slots.Length; i++)
            {
                var r = slots[i];
                if (leaving[r.From] > Work(r.From)) x[i] *= Work(r.From) / leaving[r.From];
                if (r.Open && x[i] > 0) wanted[r.To] += x[i] * pw[r.To];
            }
            double needed = 0;
            for (int i = 0; i < slots.Length; i++)
            {
                var r = slots[i];
                double vacant = openings[offset + r.To];
                if (r.Open && x[i] > 0 && wanted[r.To] > vacant) x[i] *= vacant > 0 ? vacant / wanted[r.To] : 0;
                if (r.Condition == "land" && x[i] > 0) needed += x[i] * pw[r.To];
            }
            if (needed > 0)
            {
                double f = needed > land[s] ? land[s] / needed : 1;
                for (int i = 0; i < slots.Length; i++) if (slots[i].Condition == "land") x[i] *= f;
                land[s] = Math.Max(0, land[s] - needed * f);
            }
        }

        void Month(Action<Transfer> record)
        {
            var x = new double[slots.Length];
            var gap = new double[slots.Length];
            var leaving = new double[count];
            var wanted = new double[count];
            for (int s = 0; s < states; s++)
            {
                for (int i = 0; i < slots.Length; i++) x[i] = Request(s, slots[i], out gap[i]);
                Allocate(s, x, leaving, wanted);
                for (int i = 0; i < slots.Length; i++)
                {
                    var r = slots[i];
                    int key = s * width + i;
                    double prev = prior[key];
                    bool move = x[i] > 0;
                    bool note = (prev == 0 && move) || (prev > 0 && (!move || Math.Abs(x[i] / prev - 1) >= .25));
                    if (!move && !note) continue;
                    // Capture every take against the original family mix.
                    int o=(s*count+r.From)*3;
                    double fraction=move?Math.Min(1,x[i]/people[o+1]):0;
                    record(new Transfer(key,move,note,fraction*people[o],fraction*people[o+1],
                        .25*fraction*people[o+2],x[i],gap[i],note?openings[s*count+r.To]:0));
                }
            }
        }

        internal static double[] Calculate(Inputs input,GameTables tables,Action<Transfer> record=null)
        {
            var model=new Professions(input,tables);
            if(record!=null)model.Month(record);
            return model.qual;
        }

        internal static double[] QualificationsOnly(JObject packet,GameTables tables)=>Calculate(DecodeInputs(packet),tables);

        public static JObject Run(JObject packet,GameTables tables)
        {
            var input=DecodeInputs(packet);
            using var stream=new MemoryStream();
            using var output=new BinaryWriter(stream);
            var stock=Calculate(input,tables,r=>{
                output.Write(r.Key);
                output.Write((byte)((r.Move?1:0)|(r.Note?2:0)));
                if(r.Move){output.Write(r.Young);output.Write(r.Workers);output.Write(r.Old);}
                if(r.Note){output.Write(r.Amount);output.Write(r.Gap);output.Write(r.Open);}
            });
            return new JObject {
                ["moves"]=stream.ToArray(), ["qual"]=Encode(stock),
                ["poor"]=Encode(input.Poor), ["land"]=Encode(input.Land)
            };
        }
    }
}
