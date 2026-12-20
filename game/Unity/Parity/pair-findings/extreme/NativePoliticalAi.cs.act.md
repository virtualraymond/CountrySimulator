# NativePoliticalAi.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativePoliticalAi.cs`
- JavaScript reference: `core/ai/cabinet.js`
- Model: claude-opus-5-5 (high effort); 14685 tokens in, 9601 out, about $0.25
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Open-card scan (allocations / hot-path restructuring).** `Cards(w, n)` was LINQ (`OfType` → `Where` with a closure over `n`). It also allocated an empty `JArray` whenever the store was missing. `Cost` then ran it through `Count()`, and `Crisis` through `ToArray()`. This is replaced by:
   - a non-allocating counting loop for `Cost`;
   - a single-pass filter into one `List<JObject>` for `Crisis`;
   - a shared predicate that reads `c["choice"]` once instead of twice.
   
   The scan is O(all cards) and runs twice per nation per week. Estimate: about 2–4× faster on this path and no enumerator or closure garbage (unmeasured).
2. **Defaults filter in `Choice` (allocations).** `Where` plus an iterator passed to `new JArray(IEnumerable)` is replaced by an explicit loop that `Add`s into a new `JArray`. `Add` clones parented tokens exactly as the original constructor did. Estimate: about 1.5–2× on that branch (unmeasured).
3. **Enactment score lookup in `Crisis` (allocations).** `scores?.FirstOrDefault(x => …)` allocated a closure capturing `choice` for every card. It is now a plain `foreach` with early exit and the same first-match order. Estimate: about 1.5× on that line and one closure allocation removed per card (unmeasured).
4. **Gold ring packet (allocations).** `Enumerable.Range(...).Select(...)` fed to `new JArray` is replaced by a 4-iteration loop adding `new JValue(double)`. The token type (Float), values and order are unchanged. Estimate: small gain, about 1.3× on that block (unmeasured).
5. **Panic packet (hoisting).** `N("banking")` was read twice, once for `banking` and once for `lolr`. It is now read once and reused. Estimate: negligible (unmeasured).
6. **Rows count in the `cabinet` cost (specialise the common case).** An explicit `JArray.Count` fast path is used, falling back to `Enumerable.Count()` for other token types. Estimate: negligible (unmeasured).

No structural (order-of-magnitude) change is available inside this file. The dominant costs are `CrisisDesk.Run`, `NativeAi.Issue`/`Reason` and building the `JObject` packets and reasons. Those are defined elsewhere, and their JSON shapes are the saved output.

Indexing open cards by nation across calls would need cache invalidation hooks in the events code (other files). It is left out because `Issue` or other desks could change the card store between calls.

## Risks

- **Card scan:** none. Snapshot timing (after the `crisisCard`/`suspendGold` queues), predicate order and exception points are preserved.
- **Defaults loop:** none. Same tokens, same order, same clone-on-parent behaviour.
- **Score lookup:** none.
- **Gold ring:** none. Each element is still a Float `JValue`.
- **Banking read:** none, provided `Read` is a pure read, which it is here.
- **Rows count:** none.
- `Cards` is kept unchanged, because private members of this partial class may be used by its other parts.
- `Open` in `Choice` is left unchanged and lazy. Caching it could change when, or whether, a string conversion exception is thrown.

## Optimised file

```csharp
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

        // Kept for other parts of this partial class; the hot paths below use the non-allocating helpers.
        static IEnumerable<JObject> Cards(NativeWorld w, int n) =>
            (((w.State["events"] as JObject)?["cards"] as JArray) ?? new JArray())
            .OfType<JObject>().Where(c => Scalar.Integer(c["nation"]) == n && c["choice"]?.Type == JTokenType.Integer && Scalar.Integer(c["choice"]) == -1);

        static JArray CardStore(NativeWorld w) => (w.State["events"] as JObject)?["cards"] as JArray;

        // Same predicate and evaluation order as Cards: nation first, then choice type, then choice value.
        static bool IsOpenCard(JObject c, int n)
        {
            if (Scalar.Integer(c["nation"]) != n) return false;
            var ch = c["choice"];
            return ch != null && ch.Type == JTokenType.Integer && Scalar.Integer(ch) == -1;
        }

        static int CountOpenCards(NativeWorld w, int n)
        {
            var arr = CardStore(w);
            if (arr == null) return 0;
            int k = 0;
            for (int i = 0; i < arr.Count; i++)
                if (arr[i] is JObject c && IsOpenCard(c, n)) k++;
            return k;
        }

        static List<JObject> OpenCards(NativeWorld w, int n)
        {
            var arr = CardStore(w);
            var list = new List<JObject>();
            if (arr == null) return list;
            for (int i = 0; i < arr.Count; i++)
                if (arr[i] is JObject c && IsOpenCard(c, n)) list.Add(c);
            return list;
        }

        public static int Cost(NativeWorld w, JArray reasons, JObject scratch, int n, string desk, JObject dials)
        {
            switch (desk)
            {
                case "crisis": return (Panic(w, n) ? 3 : 0) + CountOpenCards(w, n);
                case "cabinet":
                    {
                        int lawPart = 0;
                        if (w.State["politics"] is JObject)
                        {
                            var rows = w.Data["laws"]["rows"];
                            lawPart = (rows is JArray ra ? ra.Count : rows.Count()) - Groups.Length;
                        }
                        return 1 + lawPart
                            + (w.State["diplo"] is JObject ? Scalar.Integer(w.State["dims"]["nNations"]) - 1 : 0);
                    }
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
            var packet = new JObject();
            if (banks != null && central != null && Read(w, banks, "panic", n) != 1) w.Column<byte>(ai["cardDone"])[n] = 0;
            if (Panic(w, n))
            {
                var techs = w.Data["techs"];
                int? t = Scalar.OptionalInteger(techs?["index"]?["T-38"]);
                var panic = new JObject();
                panic["crisis"] = d["crisis"];
                panic["deposits"] = Read(w, banks, "deposits", n);
                panic["capital"] = Read(w, banks, "capital", n);
                panic["loss"] = Read(w, banks, "loss12", n);
                panic["owners"] = Read(w, nat, "ownersCash", n);
                panic["treasury"] = Read(w, nat, "treasury", n);
                double banking = Read(w, nat, "banking", n);
                panic["banking"] = banking;
                panic["lolr"] = banking == 3 && t.HasValue && Read(w, nat, "tech", n * techs["rows"].Count() + t.Value) == 1;
                packet["panic"] = panic;
            }
            if (Scalar.Text(d["crisis"]) == "lend_then_suspend" && banks != null && Read(w, nat, "standard", n) == 2)
            {
                var date = new GameDate(Scalar.Integer(s["week"]));
                var gold = new JObject();
                gold["year"] = date.Year;
                gold["month"] = date.Month;
                gold["end"] = date.MonthEnd;
                var ring = new JArray();
                int r0 = n * 4;
                for (int i = r0; i < r0 + 4; i++) ring.Add(new JValue(Read(w, ai, "goldRing", i)));
                gold["ring"] = ring;
                gold["bank"] = Read(w, banks, "gold", n);
                gold["central"] = Read(w, central, "gold", n);
                packet["gold"] = gold;
            }
            var result = CrisisDesk.Run(packet);
            int units = Scalar.Integer(result["units"]);
            if (result["panic"] is JObject b && Scalar.Text(b["card"]) != null && ctx.Queue("crisisCard", new JObject { ["card"] = b["card"] },
                "card", Details("card", b["card"], b["amount"], Factor("cost_fail", b["fail"]), Factor("cost_bailout", b["bailout"]),
                Factor("cost_lend", b["lend"]), Factor("hole", b["hole"]), Factor("default", b["preferred"]))))
                w.Column<byte>(ai["cardDone"])[n] = 1;
            if (result["suspend"] is JToken loss)
                ctx.Queue("suspendGold", new JObject(), "card", Details("card", "suspend_gold", loss, Factor("gold_lost", loss)));
            var cards = OpenCards(w, n);
            for (int ci = 0; ci < cards.Count; ci++)
            {
                var card = cards[ci];
                units++;
                string choice = Choice(ctx, card, out var scores);
                if (choice == null) continue;
                var reason = Details("event", card["event"], card["id"], Factor("choice", choice));
                JToken score = null;
                if (scores != null)
                {
                    foreach (var x in scores)
                    {
                        if (Scalar.Text(x["id"]) == choice) { score = x; break; }
                    }
                }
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
            JArray Defaults(int? debtor)
            {
                var res = new JArray();
                var src = (s["credit"] as JObject)?["defaults"] as JArray;
                if (src == null) return res;
                foreach (var x in src)
                    if (Scalar.OptionalInteger(x["nation"]) == debtor) res.Add(x);
                return res;
            }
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
                var nat = s["nations"];
                p["output"] = Read(w, nat, "outputYear", n);
                p["revenue"] = Read(w, nat, "revenueYear", n);
                p["debt"] = Read(w, nat, "debt", n);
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
```