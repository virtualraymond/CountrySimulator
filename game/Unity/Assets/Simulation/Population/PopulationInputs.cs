using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PopulationInputs
    {
        const double Month = 52.0 / 12;
        static double Value(double[] values, int i, double fallback = 0) =>
            values != null && (uint)i < values.Length ? values[i] : fallback;

        // Pin precedence is state and profession, state, profession, all.
        public static double? Pin(JObject pins, string name, string state, string profession = null)
        {
            if (!(pins?[name] is JObject map)) return null;
            JToken value = profession == null ? null : map[state + ":" + profession];
            value ??= map[state];
            if (profession != null) value ??= map["*:" + profession];
            value ??= map["*"];
            return value == null ? null : (double?)value ?? 0;
        }

        internal sealed class Result
        {
            internal double[] Wage,U,Openings,Fed,RealSpend,RealIncome,Ls,Levels,SpendWeek,
                Hands,PlotIncome,Yeoman,Rents,Cpi,Room;
            internal List<(int group,double value)> Literacy;
            internal double Income,HandWage;
        }

        internal static Result Calculate(GameTables tables,bool first,bool labour,bool ownIncome,double weeks,
            JObject pins,bool livePopulation,
            double[] pw,double[] multiplier,double[] n,double[] city,double[] slum,
            double[] fedSum,double[] cp,double[] budget,double[] heads,double[] income,
            double[] pay,double[] employed,double[] spend,double[] level,double[] vacant,
            double[] openProd,double[] hired,double[] tier,double[] rent,double[] par,
            double[] onPlot,double[] plot,double[] coOwned,double[] crew,double[] ages,
            double[] workers,Result buffers=null)
        {
            string[] professions = tables.Rows("professions").Select(row => (string)row["id"]).ToArray();
            if (professions.Length == 0) professions = new[] { "people" };
            int co = Array.IndexOf(professions, "cottagers"), ha = Array.IndexOf(professions, "hands");
            int pr = Array.IndexOf(professions, "proprietors"), ge = Array.IndexOf(professions, "gentry");
            int states = tables["states"].Count, count = professions.Length, groups = states * count;
            int generic = Math.Max(0, ha);
            bool test = !tables.Has("methods");
            if (!(weeks > 0)) weeks = 1;
            if(pins?.Count==0)pins=null;
            bool current = livePopulation && n.Length == heads.Length * 3;
            double Heads(int g) => n[g * 3] + n[g * 3 + 1] + n[g * 3 + 2];

            // Only live month inputs borrow storage. Packet callers own their arrays.
            buffers??=new Result();
            static double[] Reset(double[] values,int size)
            {
                if(values?.Length!=size)return new double[size];

                return values;
            }
            var wage = Reset(buffers.Wage,groups); var u = Reset(buffers.U,groups);
            var openings = Reset(buffers.Openings,groups); var fed = Reset(buffers.Fed,groups);
            var realSpend = Reset(buffers.RealSpend,groups); var realIncome = Reset(buffers.RealIncome,groups);
            var ls = Reset(buffers.Ls,groups); var levels = Reset(buffers.Levels,groups);
            var spendWeek = Reset(buffers.SpendWeek,groups);
            var hands = Reset(buffers.Hands,states); var plotIncome = Reset(buffers.PlotIncome,states);
            var yeoman = Reset(buffers.Yeoman,states); var rents = Reset(buffers.Rents,states);
            var cpi = Reset(buffers.Cpi,states); var room = Reset(buffers.Room,states);
            Array.Clear(room,0,states); // Plot room is conditional.
            var literacy = new List<(int group, double value)>();
            double earnings = 0, population = 0, handPay = 0, laborers = 0;
            for (int s = 0; s < states; s++)
            {
                string id = (string)tables["states"][s]["id"];
                int start = s * count;
                double c = cp[s];
                if (c == 0 || double.IsNaN(c)) c = 1;
                cpi[s] = c;
                rents[s] = Pin(pins, "rent", id) ?? Value(rent, s);
                double total = 0, people = 0;
                for (int g = start; g < start + count; g++)
                {
                    total += budget[g];
                    people += Heads(g);
                }
                double stateSpend = people > 0 ? total * Month / people : 0;
                for (int p = 0; p < count; p++)
                {
                    int g = start + p;
                    double size = Heads(g), work = n[g * 3 + 1];
                    double? Override(string name) => pins==null ? null : Pin(pins, name, id, professions[p]);
                    bool owner = p == pr || p == ge;
                    double monthly = owner ? (heads[g] > 0 ? Value(income, g, double.NaN) / heads[g] : 0) * Month :
                        (!labour && test ? pay[start + generic] * multiplier[p] : pay[g]) * Month;
                    wage[g] = Override("wage") ?? monthly;
                    double lost = 0;
                    if (labour && work > 0 && employed != null && p != co && !owner)
                    {
                        double workforce = work * pw[p];
                        if (workforce > 0) lost = Math.Max(0, workforce - employed[g]) / workforce;
                    }
                    u[g] = Math.Min(1, Math.Max(0, Override("jobless") ?? lost));
                    openings[g] = Override("openings") ?? (vacant != null ? vacant[g] :
                        openProd != null && hired != null ? Math.Max(0, openProd[g] - hired[g]) : 0);
                    fed[g] = Override("fed") ?? fedSum[g] / weeks;
                    realSpend[g] = Override("realSpend") ?? (spend != null ? spend[g] : stateSpend / c);
                    realIncome[g] = Override("realIncome") ?? (ownIncome && size > 0 ? income[g] * Month / size / c :
                        (size > 0 ? wage[g] * work * pw[p] / size : wage[g] * pw[p] * .56) / c);
                    levels[g] = Override("level") ?? (level != null ? level[g] : 2);
                    double slumShare = city[g] > 0 ? slum[g] / city[g] : 0;
                    ls[g] = Override("ls") ?? (level != null ? 5 * level[g] - 1.5 * slumShare : 7);
                    spendWeek[g] = Override("spendWeek") ?? realSpend[g] * c / Month;
                    if (Override("lit") is double lit) literacy.Add((g, lit));
                    if (first)
                    {
                        earnings += size * realIncome[g];
                        population += size;
                        if (p == ha) { handPay += size * wage[g] * par[s]; laborers += size; }
                    }
                }
                hands[s] = wage[start + generic];
                plotIncome[s] = Pin(pins, "plotIncome", id) ?? (labour && co >= 0 ? pay[start + co] * Month : hands[s]);
                yeoman[s] = Pin(pins, "yeomanShare", id) ?? Value(tier, s);
                if (Pin(pins, "plotRoom", id) is double fixedRoom) room[s] = fixedRoom;
                else if (onPlot != null)
                {
                    int g = start + co, o = 3 * g;
                    double peasants = current ? n[o + 1] * workers[0] :
                        ages != null && ages[o] + ages[o + 1] + ages[o + 2] > 0 ?
                            heads[g] * ages[o + 1] * workers[0] : heads[g] * workers[1] / workers[2];
                    double land = Value(plot, s);
                    if (test) land = Math.Max(land, peasants);
                    double occupied = Math.Max(0, peasants - Value(coOwned, s) - Value(crew, s));
                    for (int p = 0; p < count; p++) occupied += onPlot[start + p];
                    room[s] = Math.Max(0, land - occupied);
                }
            }

            return new Result {
                Wage=wage,U=u,Openings=openings,Fed=fed,RealSpend=realSpend,
                RealIncome=realIncome,Ls=ls,Levels=levels,SpendWeek=spendWeek,Hands=hands,
                PlotIncome=plotIncome,Yeoman=yeoman,Rents=rents,Cpi=cpi,Room=room,
                Literacy=literacy,Income=population>0?earnings/population:0,HandWage=laborers>0?handPay/laborers:0
            };
        }

        public static JObject Run(JObject packet, GameTables tables)
        {
            using var input = new BinaryReader(new MemoryStream((byte[])packet["data"], false));
            double[] Read()
            {
                int size = input.ReadInt32();
                if (size < 0) return null;
                var values = new double[size];
                var bytes = input.ReadBytes(size * 8);
                Buffer.BlockCopy(bytes, 0, values, 0, size * 8);
                return values;
            }
            var pw = Read(); var multiplier = Read(); var n = Read(); var city = Read();
            var slum = Read(); var fedSum = Read(); var cp = Read(); var budget = Read();
            var heads = Read(); var income = Read(); var pay = Read(); var employed = Read();
            var spend = Read(); var level = Read(); var vacant = Read(); var openProd = Read();
            var hired = Read(); var tier = Read(); var rent = Read(); var par = Read();
            var onPlot = Read(); var plot = Read(); var coOwned = Read(); var crew = Read();
            var ages = Read(); var workers = Read();
            if (input.BaseStream.Position != input.BaseStream.Length) throw new InvalidDataException("Extra population inputs");
            bool first=(bool)packet["first"];
            var result=Calculate(tables,first,(bool)packet["hasLabour"],(bool)packet["ownIncome"],
                (double?)packet["weeks"]??0,packet["pin"] as JObject,(bool)packet["population"],
                pw,multiplier,n,city,slum,fedSum,cp,budget,
                heads,income,pay,employed,spend,level,vacant,openProd,
                hired,tier,rent,par,onPlot,plot,coOwned,crew,
                ages,workers);
            using var stream = new MemoryStream();
            using var writer = new BinaryWriter(stream);
            foreach (var field in new[] {
                result.Wage,result.U,result.Openings,result.Fed,result.RealSpend,
                result.RealIncome,result.Ls,result.Levels,result.SpendWeek,result.Hands,
                result.PlotIncome,result.Yeoman,result.Rents,result.Cpi,result.Room })
                foreach (double value in field) writer.Write(value);
            foreach (var item in result.Literacy) { writer.Write(item.group); writer.Write(item.value); }
            writer.Write(-1);
            if (first)
            {
                writer.Write(result.Income);
                writer.Write(result.HandWage);
            }
            return new JObject { ["data"] = stream.ToArray() };
        }
    }
}
