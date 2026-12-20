using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePoliticalAi
    {
        static double Read(NativeWorld w, JToken t, string field, int i)
        {
            var a = (t as JObject)?[field];
            if (a == null || a.Type == JTokenType.Null) return 0;
            return a is JArray ? Scalar.Real(a[i]) : NativeWorld.NumberAt(w.Column(a), i);
        }

        static byte[] Pack(List<double> data)
        {
            var bytes = new byte[data.Count * 8];
            Buffer.BlockCopy(data.ToArray(), 0, bytes, 0, bytes.Length);
            return bytes;
        }

        static JObject Factor(string name, JToken value) => new JObject { ["factor"] = name, ["value"] = value };
        static JObject Details(string type, JToken id, JToken amount, params JObject[] factors)
        {
            var r = new JObject { ["target"] = new JObject { ["type"] = type, ["id"] = id }, ["because"] = new JArray(factors) };
            if (amount != null) r["amount"] = amount;
            return r;
        }

        sealed class Desk
        {
            public NativeWorld W;
            public int N;
            public JArray Reasons;
            public JObject Dials;
            public bool Queue(string kind, JObject args, string act, JObject details, string desk = "cabinet")
            {
                if (!NativeAi.Issue(W, N, kind, args)) return false;
                NativeAi.Reason(W, Reasons, N, desk, act, details);
                return true;
            }
        }

        static bool Panic(NativeWorld w, int n) => w.State["central"] is JObject c &&
            Read(w, w.State["banks"], "panic", n) == 1 && Read(w, c, "card", n) == 0 && Read(w, w.State["ai"], "cardDone", n) == 0;

        static IEnumerable<JObject> Cards(NativeWorld w, int n) =>
            (((w.State["events"] as JObject)?["cards"] as JArray) ?? new JArray())
            .OfType<JObject>().Where(c => Scalar.Integer(c["nation"]) == n && c["choice"]?.Type == JTokenType.Integer && Scalar.Integer(c["choice"]) == -1);

        public static int Cost(NativeWorld w, JArray reasons, JObject scratch, int n, string desk, JObject dials)
        {
            switch (desk)
            {
                case "crisis": return (Panic(w, n) ? 3 : 0) + Cards(w, n).Count();
                case "cabinet":
                    return 1 + (w.State["politics"] is JObject ? w.Data["laws"]["rows"].Count() - Groups.Length : 0)
                    + (w.State["diplo"] is JObject ? Scalar.Integer(w.State["dims"]["nNations"]) - 1 : 0);
                case "blocs": return NativeBloc.BlocCost(w, n);
                case "movements": return 1;
                case "nationalize": return Read(w, w.State["nations"], "econ", n) == 3 ? 2 : 0;
                default: throw new ArgumentException(desk);
            }
        }

        public static int Run(NativeWorld w, JArray reasons, JObject scratch, int n, string desk, JObject dials)
        {
            var ctx = new Desk { W = w, Reasons = reasons, N = n, Dials = dials };
            switch (desk)
            {
                case "crisis": return Crisis(ctx);
                case "cabinet": return Year(ctx);
                case "blocs": return NativeBloc.Bloc(w, reasons, scratch, n);
                case "movements": return Movements(ctx);
                case "nationalize": return Nationalize(ctx);
                default: throw new ArgumentException(desk);
            }
        }

        static int Crisis(Desk ctx)
        {
            var w = ctx.W;
            int n = ctx.N;
            var s = w.State;
            var banks = s["banks"] as JObject;
            var central = s["central"] as JObject;
            var nat = s["nations"];
            var ai = s["ai"];
            var d = ctx.Dials;
            double B(string key) => Read(w, banks, key, n);
            double N(string key) => Read(w, nat, key, n);
            var packet = new JObject();
            if (banks != null && central != null && B("panic") != 1) w.Column<byte>(ai["cardDone"])[n] = 0;
            if (Panic(w, n))
            {
                var techs = w.Data["techs"];
                int? t = Scalar.OptionalInteger(techs?["index"]?["T-38"]);
                packet["panic"] = new JObject
                {
                    ["crisis"] = d["crisis"],
                    ["deposits"] = B("deposits"),
                    ["capital"] = B("capital"),
                    ["loss"] = B("loss12"),
                    ["owners"] = N("ownersCash"),
                    ["treasury"] = N("treasury"),
                    ["banking"] = N("banking"),
                    ["lolr"] = N("banking") == 3 && t.HasValue && Read(w, nat, "tech", n * techs["rows"].Count() + t.Value) == 1
                };
            }
            if (Scalar.Text(d["crisis"]) == "lend_then_suspend" && banks != null && N("standard") == 2)
            {
                var date = new GameDate(Scalar.Integer(s["week"]));
                packet["gold"] = new JObject
                {
                    ["year"] = date.Year,
                    ["month"] = date.Month,
                    ["end"] = date.MonthEnd,
                    ["ring"] = new JArray(Enumerable.Range(n * 4, 4).Select(i => Read(w, ai, "goldRing", i))),
                    ["bank"] = B("gold"),
                    ["central"] = Read(w, central, "gold", n)
                };
            }
            var result = CrisisDesk.Run(packet);
            int units = Scalar.Integer(result["units"]);
            if (result["panic"] is JObject b && Scalar.Text(b["card"]) != null && ctx.Queue("crisisCard", new JObject { ["card"] = b["card"] },
                "card", Details("card", b["card"], b["amount"], Factor("cost_fail", b["fail"]), Factor("cost_bailout", b["bailout"]),
                Factor("cost_lend", b["lend"]), Factor("hole", b["hole"]), Factor("default", b["preferred"]))))
                w.Column<byte>(ai["cardDone"])[n] = 1;
            if (result["suspend"] is JToken loss)
                ctx.Queue("suspendGold", new JObject(), "card", Details("card", "suspend_gold", loss, Factor("gold_lost", loss)));
            foreach (var card in Cards(w, n).ToArray())
            {
                units++;
                string choice = Choice(ctx, card, out var scores);
                if (choice == null) continue;
                var reason = Details("event", card["event"], card["id"], Factor("choice", choice));
                var score = scores?.FirstOrDefault(x => Scalar.Text(x["id"]) == choice);
                if (score != null)
                {
                    var factors = (JArray)reason["because"];
                    factors.Add(Factor("win", score["win"]));
                    factors.Add(Factor("ruling_loss", Scalar.Flag(score["loss"]) ? 1 : 0));
                }
                ctx.Queue("event_choose", new JObject { ["card"] = card["id"], ["choice"] = choice }, "event", reason);
            }
            return units;
        }

        static string Choice(Desk ctx, JObject card, out JArray scores)
        {
            var w = ctx.W;
            int n = ctx.N;
            var s = w.State;
            string ev = Scalar.Text(card["event"]);
            var p = new JObject { ["event"] = ev };
            var offered = NativeEvents.OfferedChoices(w, card);
            string first = Scalar.Text(offered?.First);
            bool Open(string id) => offered?.Values<string>().Contains(id) == true;
            JArray Defaults(int? debtor) => new JArray((((s["credit"] as JObject)?["defaults"] as JArray) ?? new JArray())
                .Where(x => Scalar.OptionalInteger(x["nation"]) == debtor));
            scores = null;
            if (Scalar.Text(card["kind"]) == "enactment") p["options"] = scores = NativePolitics.ScoreOptions(w, card);
            else if (ev == "P5_DEFAULT")
            {
                p["arch"] = ctx.Dials["arch"];
                p["week"] = Scalar.OptionalInteger(card["week"]) ?? Scalar.Integer(s["week"]);
                p["defaults"] = Defaults(Scalar.OptionalInteger((card["unit"] as JObject)?["debtor"]));
            }
            else if (ev == "M07" || ev == "M09")
            {
                p["output"] = Read(w, s["nations"], "outputYear", n);
                p["revenue"] = Read(w, s["nations"], "revenueYear", n);
                p["debt"] = Read(w, s["nations"], "debt", n);
                p["interest"] = Read(w, s["fiscal"], "interestYear", n);
                p["ceiling"] = ctx.Dials["C"];
                if (ev == "M09")
                {
                    p["band"] = Read(w, s["ai"], "band", n);
                    p["defaults"] = Defaults(n);
                    p["week"] = s["week"];
                }
                else
                {
                    if (Open("A")) return "A";
                    p["rateTool"] = false;
                    p["deposits"] = Read(w, s["banks"], "deposits", n);
                    p["bankRate"] = Read(w, s["central"], "on", n) != 0 ? Read(w, s["central"], "rate", n)
                        : Scalar.OptionalReal((s["continent"] as JObject)?["rate"]) ?? .05;
                    p["premium"] = NativeCurrency.PremiumOf(w, n);
                    p["mult"] = NativeCurrency.LoanRateMult(w, n);
                }
            }
            else return first;
            string choice = Scalar.Text(CrisisDesk.Run(p)["choice"]);
            if (scores != null && choice != null) return choice;
            if (ev == "P5_DEFAULT" && choice == "C" && !Open("C")) choice = "B";
            return Open(choice) ? choice : first;
        }
    }
}
