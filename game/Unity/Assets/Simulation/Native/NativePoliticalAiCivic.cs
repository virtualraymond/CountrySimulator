using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePoliticalAi
    {
        // Both law and movement rows belong to the same immutable content object.
        sealed class MovementMetadata
        {
            internal readonly int[] Flat;
            readonly Dictionary<int,double[]> stances = new Dictionary<int,double[]>();
            internal MovementMetadata(int[][] order) => Flat = order.SelectMany(a => a).ToArray();

            internal double[] For(NativeWorld w, int type)
            {
                lock (stances)
                {
                    if (stances.TryGetValue(type, out var values)) return values;
                    var source = w.Data["movements"]["rows"][type]["stances"];
                    values = new double[Flat.Length];
                    for (int i = 0; i < Flat.Length; i++)
                    {
                        var law = w.Data["laws"]["rows"][Flat[i]];
                        string id = Scalar.Text(law["id"]);
                        values[i] = Scalar.OptionalInteger(source?[Scalar.Text(law["group"])]?[id.Substring(id.IndexOf('.') + 1)]) ?? 0;
                    }
                    return stances[type] = values;
                }
            }
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JObject,MovementMetadata> MovementTables =
            new System.Runtime.CompilerServices.ConditionalWeakTable<JObject,MovementMetadata>();

        static int Movements(Desk ctx)
        {
            var w = ctx.W;
            int n = ctx.N;
            if (!(w.State["politics"] is JObject p) || !(p["mov"] is JObject mov)) return 1;
            var list = mov["list"].Where(m => Scalar.Integer(m["nation"]) == n).ToArray();
            if (list.Length == 0) return 1;
            int g = (int)Read(w, p, "ruling", n);
            double free = NativeMovements.Capacity(w, n) - 200 * list.Count(m => m["action"] is JObject);
            bool permitted = free >= 200 && NativeMovements.Press(w, n) != 0;
            var rows = NativePolitics.OrderedLaws(w);
            var metadata = g >= 0 && free >= 200 ? MovementTables.GetValue(w.Data, _ => new MovementMetadata(rows)) : null;
            var data = new List<double>();
            var moves = new JArray();
            bool rank = metadata != null;
            if (rank && metadata.Flat.Length != 0)
            {
                var positions = new NativePolitics.PositionsForNation(w, n);
                foreach (int row in metadata.Flat) data.Add(positions.At(g, row));
            }
            foreach (var m in list)
            {
                var action = m["action"] as JObject;
                bool ok = permitted && action == null;
                moves.Add(new JArray(m["id"], m["activism"], Scalar.Text(action?["kind"]) == "suppress", action != null, ok, ok));
                if (rank) data.AddRange(metadata.For(w, Scalar.Integer(m["type"])));
            }
            var result = CivicDesk.Run(new JObject
            {
                ["desk"] = "movements",
                ["free"] = free,
                ["g"] = g,
                ["moves"] = moves,
                ["steps"] = rank ? new JArray(rows.Select(a => a.Length)) : new JArray()
            },data.ToArray());
            foreach (var action in result["actions"])
            {
                var m = list[Scalar.Integer(action[0])];
                string act = Scalar.Text(action[1]);
                var activism = Factor("activism", m["activism"]);
                var support = Factor("support", m["support"]);
                var reason = act == "cancel_suppress" ? Details("movement", m["typeId"], null, activism) :
                    act == "suppress" ? Details("movement", m["typeId"], m["activism"], activism, Factor("conflict", action[2]), support) :
                    Details("movement", m["typeId"], m["support"], Factor("agreement", action[2]), support);
                if (ctx.Queue(act == "cancel_suppress" ? "movement_cancel_action" : "movement_" + act,
                    new JObject { ["movement"] = m["id"] }, act, reason, "movements")) break;
            }
            return 1;
        }

        // Read-only quote. A sole share mirrors the building, including stale saves.
        public static JObject[] OwnerShares(NativeWorld w, JObject bd, int n)
        {
            string type = Scalar.Text(bd["type"]);
            var buildings = w.Data["buildings"];
            int? row = Scalar.OptionalInteger(buildings["index"][type]);
            if (Scalar.OptionalFlag(bd["plot"]) == true || Scalar.OptionalFlag(bd["closed"]) == true || bd["into"]?.Type != null && bd["into"].Type != JTokenType.Null ||
                Read(w, w.State["states"], "nation", Scalar.Integer(bd["state"])) != n || type == "school" || type == "trade_centre" ||
                row.HasValue && Scalar.OptionalFlag(buildings["rows"][row.Value]["public"]) == true) return Array.Empty<JObject>();
            var shares = bd["shares"] as JArray;
            if (shares == null || shares.Count <= 1)
            {
                double levels = Scalar.OptionalReal(bd["levels"]) ?? 0;
                if (!(levels > 0)) levels = Math.Max(1, Math.Ceiling(Math.Max(Scalar.OptionalReal(bd["built"]) ?? 0, Scalar.OptionalReal(bd["capacity"]) ?? 0) - 1e-6));
                shares = new JArray(new JObject
                {
                    ["type"] = Scalar.OptionalInteger(bd["ownerType"]) ?? 3,
                    ["id"] = Scalar.OptionalInteger(bd["ownerNation"]) ?? n,
                    ["lv"] = levels,
                    ["book"] = Scalar.OptionalReal(bd["book"]) ?? 0,
                    ["cash"] = Scalar.OptionalReal(bd["cash"]) ?? 0,
                    ["loanIds"] = bd["loanIds"] as JArray ?? new JArray(),
                    ["heldBy"] = Scalar.OptionalFlag(bd["bankHeld"]) == true ? bd["heldBy"] : null
                });
            }
            return shares.OfType<JObject>().Where(x => Scalar.Integer(x["type"]) == 3 && (x["heldBy"] == null || x["heldBy"].Type == JTokenType.Null) && Scalar.Real(x["lv"]) > 0)
                .OrderBy(x => x["loanIds"].Any()).ThenByDescending(x => Scalar.Real(x["lv"])).ThenBy(x => Scalar.Integer(x["id"])).ToArray();
        }

        static int Nationalize(Desk ctx,JObject scratch)
        {
            var w = ctx.W;
            var s = w.State;
            int n = ctx.N;
            if (Read(w, s["nations"], "econ", n) != 3) return 0;
            if (!(s["politics"] is JObject p)) return 2;
            var hosts = NativeAi.Hosts(w,scratch);
            var pieces = new List<double>();
            int count = Scalar.Integer(s["dims"]["nStates"]);
            if (p["rad"] is JObject rad && s["households"]["heads"] is JObject)
            {
                int groups = w.Column(rad).Length / count;
                foreach (int state in hosts.States[n])
                        for (int i = state * groups; i < (state + 1) * groups; i++)
                        {
                            pieces.Add(Read(w, s["households"], "heads", i));
                            pieces.Add(Read(w, p, "rad", i));
                        }
            }
            var groupsData = pieces.ToArray();
            if (CivicDesk.RadicalShare(groupsData) >= .3) return 2;
            var buildings = new JArray();
            var all = (JArray)s["buildings"];
            foreach (int i in hosts.Positions[n])
            {
                var bd = (JObject)all[i];
                var shares = OwnerShares(w, bd, n);
                if (shares.Length == 0) continue;
                var parts = new JArray();
                foreach (var sh in shares)
                {
                    int owner = Scalar.Integer(sh["id"]);
                    var loans = new JArray();
                    foreach (var id in sh["loanIds"])
                    {
                        var l = NativeFirms.LoanById(w, id);
                        loans.Add(new JArray(Scalar.OptionalReal(l?["principal"]) ?? 0, Scalar.OptionalReal(l?["arrears"]) ?? 0));
                    }
                    parts.Add(new JArray(owner, sh["lv"], owner != n && !NativeBlocs.SameBloc(w, n, owner), loans));
                }
                buildings.Add(new JArray(i, NativeFirms.BasePrice(w, bd), parts));
            }
            var result = CivicDesk.Run(new JObject
            {
                ["desk"] = "nationalize",
                ["treasury"] = Read(w, s["nations"], "treasury", n),
                ["cut"] = NativeBlocs.Fx(w, n, "natNonMember"),
                ["buildings"] = buildings
            },groupsData);
            foreach (var plan in result["plan"])
            {
                var id = all[Scalar.Integer(plan[0])]["id"];
                ctx.Queue("nationalize", new JObject { ["building"] = id, ["levels"] = plan[1], ["paid"] = plan[2] },
                    Scalar.Flag(plan[2]) ? "nationalize" : "nationalize_unpaid",
                    Details("building", id, plan[1], Factor("command_economy", 1), Factor("levels", plan[1])));
            }
            return 2;
        }
    }
}
