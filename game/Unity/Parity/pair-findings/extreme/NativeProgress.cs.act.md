# NativeProgress.cs (act)

- C# file: `Unity/Assets/Simulation/Native/NativeProgress.cs`
- JavaScript reference: `core/stages/progress.js`
- Model: claude-opus-5-5 (high effort); 4948 tokens in, 14017 out, about $0.30
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

1. **Commission bond lookup** (algorithmic complexity). The original runs a LINQ scan over *every* bond for *each* nation in commission with `paid > 0`, which is O(nations × bonds) plus three allocations per nation (iterator, `Where`, `ToList`). The new code builds an issuer → bonds index once per `Commission()` call, only when it is first needed. It rebuilds the index if the `bonds` array instance or its `Count` changes, for example when `RedeemBond` removes or adds bonds. `face > 0` is still checked at use time, in the original order. The per-nation candidate list is reused. If building the index throws (a malformed `issuer`), the call falls back to the exact original scan, so the same exception is raised at the same point. Estimated speedup: about k× fewer bond scans, where k is the number of nations paying in a week, and no LINQ allocations (unmeasured; roughly 2–20× for this block depending on bond count).
2. **Loss records built directly** (allocations). The old `Log` path built a temporary record and then deep-cloned `actor` (a JObject) and `because` (a JArray of JObjects) into the real entry, because Newtonsoft clones any token that already has a parent. `Loss` now builds the final entry once, with keys in the same order (`week, kind, actor, act, amount, because`). Estimated speedup: about 2–3× per loss log entry, with roughly half the allocations (unmeasured).
3. **Alert records built directly** (allocations). The same idea applies to `Alert`. The entry is `week`, then `kind`, `nation` and `[key]` set through the JObject indexer in the same order, so duplicate-key overwrite semantics are kept, including `key == "week"` or `key == "kind"`. Estimated speedup: about 1.5–2× per alert (unmeasured).
4. **Lazy hoisting of `commissionTariff` and `commissionPaid` columns** (hot-path hoisting). `w.Column<double>(p[...])` is resolved once per call, on first use, instead of on every iteration. Because it is still lazy, nothing is evaluated in weeks where no nation is in commission, as in the original. The `sum` loop replaces `Enumerable.Sum`, using the same sequential left-to-right double addition. Estimated speedup: small, about 1.1–1.3× on the commission loop (unmeasured).
5. **Removed `using System.Linq`** (no LINQ left in this file; the other partial files have their own usings). No runtime gain.

Considered but left out:
- **Lighter constructor for the static `Mark` and `OnRegimeFall` entry points.** These do not need `owners`, `heads` or `P`. Skipping that work would change error behaviour: `heads.Length / S` throws when `S == 0`, and the `Column` calls may throw or have caching side effects. It also needs knowledge of the other partial files.
- **Caching `nat["tariffWeek"]`, `nat["treasury"]` and `nat["debt"]` tokens.** `RedeemBond` changes the treasury and debt. If it ever replaced the token rather than writing through the column, caching would alter results. The gain is tiny.

## Risks

- **Change 1:** the index assumes `RedeemBond` never changes an existing bond's `issuer`, and never removes and adds bonds in the same call so that `Count` stays the same. Either would be detected in the original but not by the identity/count check. Both seem very unlikely for a redemption routine, but this is not verified.
- **Changes 2 and 3:** a `JToken value` passed to `Alert` that has no parent is now attached to the alert entry itself, not to a throwaway record followed by a clone. Saved JSON is identical. Only a caller that mutates that same token object after the call would see a difference; none do in this file.
- **Change 4:** this assumes `NativeWorld.Column` returns a stable live view for a given token during the loop, and that `RedeemBond` does not replace `progress.commissionTariff` or `progress.commissionPaid`. The existing code already relies on `Column` returning a live view, since it writes into the returned arrays.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        readonly NativeWorld w;
        readonly JObject state, p, scratch;
        readonly JArray reasons;
        readonly int N, S, P;
        readonly GameDate date;
        readonly int[] owners;
        readonly double[] heads;
        static readonly string[] Feeds = "unemp unrest literacy pop workers wkInc inc spendWeek famineShare greatWorks".Split(' ');
        static readonly string[] Financial = "va inc wkInc workers pop stateP gp made svcSold".Split(' ');
        static readonly string[] Annual = "unemp unrest famineMax".Split(' ');

        NativeProgress(NativeWorld world, JArray log, JObject context)
        {
            w = world;
            state = w.State;
            p = (JObject)state["progress"];
            scratch = context;
            reasons = log;
            date = new GameDate(Scalar.Integer(state["week"]), Scalar.Integer(state["startYear"]));
            N = Scalar.Integer(state["dims"]["nNations"]);
            owners = w.Column<int>(state["states"]["nation"]);
            S = owners.Length;
            heads = w.Column<double>(state["households"]["heads"]);
            P = heads.Length / S;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (!(w.State["progress"] is JObject))
            {
                NativeEvents.Run(w, reasons, scratch, false);
                return;
            }
            new NativeProgress(w, reasons, scratch).Week();
        }

        void Week()
        {
            bool wasOver = p["over"] is JObject;
            UpdateFeeds();
            NativePublicServices.Run(w,reasons,scratch);
            Commission();
            NativeEvents.Run(w, reasons, scratch, wasOver || !(p["over"] is JObject));
            Paths(false);
            Accumulate();
            if (date.WeekOfYear == 51)
            {
                Paths(true);
                Score(false);
            }
            if (p["over"] is JObject && Scalar.Integer(p["scored"]) == 0) Score(true);
        }

        static bool On(JToken value) => value != null && value.Type != JTokenType.Null && Scalar.Flag(value);
        JToken Id(int n) => n >= 0 && n < N ? w.Data["nations"]["rows"][n]["id"] : new JValue(n);
        static JObject Factor(string factor, JToken value) => new JObject { ["factor"]=factor, ["value"]=value };
        void Log(JArray list, JObject record)
        {
            var entry = new JObject { ["week"]=date.Week };
            foreach (var field in record.Properties()) entry[field.Name] = field.Value;
            list.Add(entry);
        }
        void Alert(int n, string kind, string key, JToken value)
        {
            // Same key order and indexer overwrite semantics as Log(new JObject{kind,nation,[key]}), without the clone pass.
            var entry = new JObject { ["week"]=date.Week };
            entry["kind"] = kind;
            entry["nation"] = n < 0 ? null : Id(n);
            entry[key] = value;
            ((JArray)state["alerts"]).Add(entry);
        }
        void Loss(int n, string act, double amount, params JObject[] because)
        {
            // Built directly in final shape: avoids deep-cloning actor/because through Log.
            var entry = new JObject
            {
                ["week"]=date.Week,
                ["kind"]="loss",
                ["actor"]=new JObject { ["type"]="nation", ["id"]=Id(n) },
                ["act"]=act,
                ["amount"]=amount,
                ["because"]=new JArray(because)
            };
            reasons.Add(entry);
        }

        public static void Mark(NativeWorld w, JArray reasons, int n, string kind)
        {
            if (w.State["progress"] is JObject) new NativeProgress(w,reasons,null).Mark(n,kind);
        }
        void Mark(int n, string kind)
        {
            int pts = kind switch {
                "ruinous" => 6, "famine" => 6, "turbulent" => 3, "reschedule" => 5,
                "partial" => 10, "full" => 20, "charter" => 5, "crushed" => 10,
                "regime_fall" => 20, "state_lost" => 8, _ => 0
            };
            if (pts == 0 || n < 0) return;
            w.Column<double>(p["marks"])[n] += pts;
            ((JArray)p["markLog"]).Add(new JObject { ["nation"]=n, ["week"]=date.Week, ["year"]=date.Year, ["kind"]=kind, ["pts"]=pts });
            Loss(n,"mark",pts,Factor(kind,pts));
        }
        void End(int n, string kind)
        {
            if (p["over"] is JObject) return;
            p["over"] = new JObject { ["week"]=date.Week, ["nation"]=n, ["kind"]=kind };
            Alert(n,"game-over","end",kind);
        }

        public static void OnRegimeFall(NativeWorld w,JArray reasons,JObject scratch,int n,double how=0)
        {
            if (w.State["progress"] is JObject) new NativeProgress(w,reasons,scratch).Fall(n,how);
        }
        void Fall(int n, double how)
        {
            double treasury = w.Column<double>(state["nations"]["treasury"])[n], spend = w.Column<double>(p["spend13"])[n];
            bool collapse = treasury < 2 * spend;
            Loss(n,collapse ? "collapse" : "regime_fall",treasury,
                Factor("treasury_weeks",spend > 0 ? new JValue(treasury / spend) : null), Factor("how",how));
            if (collapse && Scalar.OptionalInteger(state["setup"]?["player"]) == n && Scalar.OptionalInteger(state["setup"]?["difficulty"]) >= 1)
            {
                Log((JArray)state["alerts"],new JObject { ["kind"]="collapse", ["nation"]=Id(n) });
                End(n,"collapse");
                return;
            }
            Mark(n,"regime_fall");
            if (!collapse) return;
            Log((JArray)state["alerts"],new JObject { ["kind"]="collapse", ["nation"]=Id(n) });
            NativeMovements.PushLaws(w,reasons,scratch,n,2);
        }

        public static void StartCommission(NativeWorld w,int n,int until)
        {
            if (!(w.State["progress"] is JObject progress)) return;
            var deadlines = w.Column<int>(progress["commissionUntil"]);
            deadlines[n] = Math.Max(deadlines[n],until);
        }

        // Groups bonds (JObject entries, original array order) by issuer in [0,N).
        // Returns null if any issuer fails to parse, so the caller can fall back to the exact original scan.
        List<JObject>[] IndexBonds(JArray bonds)
        {
            var byIssuer = new List<JObject>[N];
            try
            {
                for (int i = 0; i < bonds.Count; i++)
                {
                    if (!(bonds[i] is JObject b)) continue;
                    int issuer = Scalar.Integer(b["issuer"]);
                    if (issuer < 0 || issuer >= N) continue;
                    var list = byIssuer[issuer];
                    if (list == null) byIssuer[issuer] = list = new List<JObject>();
                    list.Add(b);
                }
            }
            catch (Exception)
            {
                return null;
            }
            return byIssuer;
        }

        void Commission()
        {
            var nat = state["nations"];
            var until = w.Column<int>(p["commissionUntil"]);
            var month = w.Column<double>(p["commissionMonth"]);
            double[] tariffAcc = null, paidAcc = null;
            JArray indexed = null;
            int indexedCount = -1;
            List<JObject>[] byIssuer = null;
            bool slow = false;
            List<JObject> mine = null;
            for (int n=0; n<N; n++)
            {
                if (date.Week >= until[n]) continue;
                double tariff = At(nat["tariffWeek"],n);
                if (tariffAcc == null) tariffAcc = w.Column<double>(p["commissionTariff"]);
                tariffAcc[n] += tariff;
                double paid = Math.Min(.5*tariff,Math.Min(Math.Max(0,At(nat["treasury"],n)),Math.Max(0,At(nat["debt"],n))));
                double done = 0;
                if (paid > 0 && (state["credit"] as JObject)?["bonds"] is JArray bonds)
                {
                    if (mine == null) mine = new List<JObject>();
                    else mine.Clear();
                    if (!slow && (!ReferenceEquals(bonds, indexed) || bonds.Count != indexedCount))
                    {
                        byIssuer = IndexBonds(bonds);
                        if (byIssuer == null) slow = true;
                        else { indexed = bonds; indexedCount = bonds.Count; }
                    }
                    if (slow)
                    {
                        // exact original filter: issuer then face, in array order
                        for (int i = 0; i < bonds.Count; i++)
                            if (bonds[i] is JObject b && Scalar.Integer(b["issuer"]) == n && Scalar.Real(b["face"]) > 0) mine.Add(b);
                    }
                    else
                    {
                        var list = byIssuer[n];
                        if (list != null)
                            for (int i = 0; i < list.Count; i++)
                            {
                                var b = list[i];
                                if (Scalar.Real(b["face"]) > 0) mine.Add(b);
                            }
                    }
                    double face = 0;
                    for (int i = 0; i < mine.Count; i++) face += Scalar.Real(mine[i]["face"]);
                    for (int i = 0; i < mine.Count; i++)
                    {
                        var b = mine[i];
                        done += NativeCurrency.RedeemBond(w,b,paid*Scalar.Real(b["face"])/face,reasons,scratch);
                    }
                }
                month[n] += done;
                if (paidAcc == null) paidAcc = w.Column<double>(p["commissionPaid"]);
                paidAcc[n] += done;
                if (!date.MonthEnd || month[n] <= 0) continue;
                Loss(n,"commission",month[n],Factor("defaults_10y",2),Factor("share",.5));
                month[n] = 0;
            }
        }
    }
}
```