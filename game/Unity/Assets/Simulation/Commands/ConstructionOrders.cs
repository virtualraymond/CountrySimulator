using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class ConstructionOrders
    {
        static string Id(JToken x) => x?.Type == JTokenType.String ? (string)x : null;
        static bool Number(JToken x) => x?.Type == JTokenType.Integer || x?.Type == JTokenType.Float;
        static bool Integer(JToken x) => Number(x) && (double)x % 1 == 0;
        static double Index(GameTables tables, string table, JToken x)
        {
            if (Number(x)) return (double)x;
            return Id(x) != null && tables.Has(table) ? tables[table].IndexOf(Id(x)) : -1;
        }

        static JObject Reason(JObject p, JToken row, double amount) => new JObject {
            ["kind"] = "invest", ["actor"] = new JObject { ["type"] = "nation", ["id"] = p["nation"] },
            ["act"] = "state_build_cancelled", ["target"] = new JObject { ["type"] = "building", ["id"] = row["type"] },
            ["where"] = new JObject { ["state"] = row["state"] }, ["amount"] = amount
        };

        static bool Cancellable(JToken site, int n) =>
            !(bool)site["gone"] && (bool)site["treasury"] && Id(site["purpose"]) == "state" &&
            (int?)site["owner"] == n && (int?)site["nation"] == n;

        static string CancelSite(JObject p, JObject r, int n, double state)
        {
            if (!Integer(p["site"]) || (double)p["site"] < 0 || !Integer(p["started"])) return "range";
            JToken site = p["selected"];
            if (site == null || (bool)site["gone"]) return "site_gone";
            if (!Cancellable(site,n)) return "not_state_project";
            if (state != (int)site["state"] || Id(p["type"]) != Id(site["type"]) ||
                (double)p["started"] != (double)p["week"] - ((double?)site["age"] ?? double.NaN)) return "stale";

            var cancel = new JArray();
            double amount = 0, refund = 0;
            void Return(JToken x)
            {
                double back = Math.Max(0, (double)x["cash"]);
                cancel.Add(new JArray(x["i"], back));
                refund += back;
                amount += (double)x["size"];
            }
            if ((bool)p["all"])
            {
                foreach (JToken other in p["related"])
                    if (Cancellable(other,n) && !(bool)other["retool"]) Return(other);
            }
            else Return(site);
            var reason = Reason(p,site,amount);
            reason["site"] = p["site"];
            reason["refund"] = refund;
            r["reason"] = reason;
            r["n"] = n;
            r["cancel"] = cancel;
            return null;
        }

        static string Queue(JObject p, JObject r, double state, bool move)
        {
            r["ensure"] = true;
            if (!Integer(p["index"]) || (double)p["index"] < 0) return "range";
            string dir = Id(p["dir"]);
            if (move && dir != "up" && dir != "down" && dir != "top" && dir != "bottom") return "range";
            var own = (JArray)p["own"];
            if ((double)p["index"] >= own.Count) return "no_project";
            int index = (int)p["index"];
            JToken row = own[index];
            if (move && p["site"] != null && (!Integer(p["site"]) || !Integer(p["started"]) ||
                (double)p["started"] != (double)p["week"] - ((double?)row["age"] ?? double.NaN) ||
                p["type"] == null || p["state"] == null)) return "stale";
            if (p["type"] != null && Id(p["type"]) != Id(row["type"])) return "stale";
            if (p["state"] != null && state != (int)row["state"]) return "stale";
            if (!move)
            {
                r["remove"] = row["i"];
                r["reason"] = Reason(p,row,(double)row["size"]);
                return null;
            }
            int to = dir == "top" ? 0 : dir == "bottom" ? own.Count - 1 : dir == "up" ? index - 1 : index + 1;
            if (to < 0 || to >= own.Count || to == index) return "edge";
            var order = new JArray();
            foreach (JToken entry in own) order.Add(entry["i"]);
            order.RemoveAt(index);
            order.Insert(to,row["i"]);
            if (p["site"] != null) r["destination"] = to;
            r["reorder"] = order;
            return null;
        }

        static string Build(JObject p, JObject r, GameTables tables, int n, double state)
        {
            if (state < 0 || state >= (int)p["states"]) return "unknown_state";
            if ((int?)p["owner"] != n) return "not_own";
            var row = tables.Find("buildings",Id(p["type"]));
            if (row == null) return "unknown_type";
            if ((bool)p["fixed"]) return "fixed";
            if (!(bool)p["open"]) return "locked";
            var size = p["size"] ?? p["defaultSize"];
            if (!Number(size) || !((double)size > 0) || double.IsInfinity((double)size)) return "range";
            var crew = Id(row["output"]) != null ? row["buildLabourWeeks"] : (row["build"] as JObject)?["crewWeeks"];
            if (!((double?)crew > 0)) return "unknown_type";

            JToken selected = null;
            if ((bool)p["rail"])
            {
                bool specified = p["leg"] != null;
                double leg = Index(tables,"legs",p["leg"]);
                if (specified && (leg < 0 || leg % 1 != 0 || !tables.Has("legs") || leg >= tables["legs"].Count)) return "bad_leg";
                if (p["legs"] == null) { r["observeRail"] = (int)state; return null; }
                foreach (JToken x in p["legs"])
                {
                    if (specified)
                    {
                        if ((int)x["leg"] == leg) { selected = x; break; }
                    }
                    else if (selected == null || (double)x["gap"] > (double)selected["gap"] ||
                        ((double)x["gap"] == (double)selected["gap"] &&
                         ((double)x["want"] > (double)selected["want"] ||
                           ((double)x["want"] == (double)selected["want"] && (int)x["leg"] < (int)selected["leg"]))))
                        selected = x;
                }
                if (selected == null) return specified ? "bad_leg" : "no_leg";
            }
            r["ensure"] = true;
            if (p["room"] != null && (double)p["room"] + (double)p["private"] - (double)p["queued"] + 1e-9 < (double)size)
                return "no_room";
            bool priority = (bool)p["priority"], ai = (bool)p["ai"], front = !ai && (bool)p["front"];
            var item = new JObject {
                ["nation"] = n, ["state"] = (int)state, ["type"] = p["type"], ["size"] = size,
                ["week"] = p["week"], ["priority"] = priority ? 1 : 0
            };
            if (front) item["front"] = (double)p["serial"] + 1;
            if (ai) item["ai"] = 1;
            if (ai && (bool)p["freight"]) item["freight"] = 1;
            if (selected != null) { item["leg"] = selected["leg"]; item["end"] = selected["end"]; }
            if (front || priority)
                foreach (JToken q in p["own"])
                    if (front || !(bool)q["front"]) { r["before"] = q["i"]; break; }
            r["item"] = item;
            return null;
        }

        public static JObject Run(JObject p, GameTables tables)
        {
            var r = new JObject();
            string kind = Id(p["kind"]);
            int n = (int)Index(tables,"nations",Id(p["nation"]));
            double state = Index(tables,"states",p["state"]);
            string code = !(bool)p["fiscal"] ? "no_fiscal" : n < 0 ? "unknown_nation" : kind switch {
                "state_build" => Build(p,r,tables,n,state),
                "state_site_cancel" => CancelSite(p,r,n,state),
                "state_build_move" => Queue(p,r,state,true),
                "state_build_cancel" => Queue(p,r,state,false),
                _ => throw new ArgumentException("Unsupported construction order: " + kind)
            };
            if (code != null) r["alert"] = new JObject { ["kind"] = "command-rejected", ["command"] = kind, ["code"] = code };
            return r;
        }
    }
}
