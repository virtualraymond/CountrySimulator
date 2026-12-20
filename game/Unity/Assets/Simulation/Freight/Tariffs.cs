using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class Tariffs
    {
        public const int Gold = -1;
        public const double ExchangeFee = .005;

        // Keep input order. Warnings and expiry alerts are emitted while the old
        // list is still installed. Only an expired closure rebuilds the leg flags.
        public static JObject Expire(JObject packet, GameTables tables)
        {
            var list = packet["overrides"] as JArray ?? new JArray();
            int week = (int)packet["week"];
            var drop = new JArray();
            var alerts = new JArray();
            bool rebuild = false;
            for (int i = 0; i < list.Count; i++)
            {
                var item = list[i];
                double left = ((double?)item["until"] ?? double.NaN) - week;
                if (!(left <= 0 || left == 2)) continue;
                if (left <= 0)
                {
                    drop.Add(i);
                    if ((string)item["kind"] == "close_leg") rebuild = true;
                }
                alerts.Add(new JObject {
                    ["kind"] = left <= 0 ? "override-expired" : "override-expiring",
                    ["nation"] = item["nation"], ["override"] = item["kind"], ["good"] = item["good"]
                });
            }
            var result = new JObject { ["drop"] = drop, ["alerts"] = alerts };
            if (rebuild)
            {
                var closed = new JArray();
                if (tables.Has("legs")) foreach (var item in list)
                {
                    if ((string)item["kind"] != "close_leg" || (double?)item["until"] <= week) continue;
                    int leg = tables["legs"].IndexOf((string)item["leg"] ?? "");
                    if (leg >= 0) closed.Add(leg);
                }
                result["closed"] = closed;
            }
            return result;
        }

        public static double FxRate(double[] par, int from, int to)
        {
            if (from == to || par == null) return 1;
            return (from == Gold ? 1 : par[from]) / (to == Gold ? 1 : par[to]);
        }

        // A positive order selects a tariff, a negative one a subvention.
        static double Fraction(int level) => level <= 0 ? 0 : level == 1 ? .25 : level == 2 ? .5 : 1;
        static double ImportCap(int law) => law == 1 || law == 2 ? .5 : 0;

        // The diplomacy hook supplies the effective union law, treaty factor
        // and tariff-war increment. The importer's own law must allow duties too.
        public static double TariffRate(int importer, int exporter, int law, int level,
            bool embargo, int effectiveLaw, double factor = 1, double war = 0)
        {
            if (importer == exporter || importer == Gold) return 0;
            if (embargo) return -1;
            double cap = ImportCap(effectiveLaw);
            if (ImportCap(law) == 0 || cap == 0) return 0;
            return (cap * Fraction(level) + war) * factor;
        }

        public static double SubsidyRate(int exporter, int level) =>
            exporter == Gold ? 0 : .5 * Fraction(-level);

        public static double ExportTariffRate(int exporter, int law, int level) =>
            exporter == Gold ? 0 : (law == 1 ? .2 : law == 2 ? .5 : 0) * Fraction(level);

        public static double ImportSubventionRate(int importer, int law, int level) =>
            importer == Gold ? 0 : (law == 1 ? .2 : .5) * Fraction(-level);

        // Cross-border cost in destination currency. Apply the exchange fee to
        // the pre-border portion only. Keep the order of the browser's sums.
        public static (double border, double duty, double sub, double margin, double landed) LandedInto(
            double srcPrice, double before, double after, double rate, double tariff, double subsidy,
            double minMargin = .03, double expTariff = 0, double impSub = 0)
        {
            double border = (srcPrice + before) * rate / (1 - ExchangeFee);
            double duty = tariff * border + expTariff * srcPrice * rate;
            double sub = subsidy * srcPrice * rate + impSub * border;
            double margin = minMargin * srcPrice * rate;
            return (border, duty, sub, margin, border + after + duty - sub + margin);
        }

        public static string ExceptionKind(GameTables tables, JArray exceptions, int nation, int good)
        {
            if (nation == Gold || exceptions == null || exceptions.Count == 0) return null;
            string n = (string)tables["nations"][nation]["id"], g = (string)tables["goods"][good]["id"];
            foreach (var x in exceptions)
                if ((string)x["nation"] == n && (string)x["good"] == g) return (string)x["kind"];
            return null;
        }

        // Rules and exceptions do not change while a route pass is pricing.
        // Resolve their ids once. Null nations represent overseas endpoints,
        // while an unknown name must never match one.
        internal sealed class Policy
        {
            const int Unknown=-2, Any=-3;
            readonly Dictionary<(int,int),int> guarantees=new Dictionary<(int,int),int>();
            readonly Dictionary<(int,int),bool> exceptions=new Dictionary<(int,int),bool>();
            readonly List<(int Source,int Target,int State,int Good,bool Ban)> restrictions=new List<(int,int,int,int,bool)>();
            readonly HashSet<(int,int,int)> embargoes,bans;
            internal Policy(GameTables tables,JToken overrides,JToken exceptions)
            {
                int Id(string table,JToken id,int missing)
                {
                    string text=(string)id;
                    if(text==null)return missing;
                    int index=tables[table].IndexOf(text);
                    return index<0?Unknown:index;
                }
                if(exceptions is JArray items)foreach(var x in items)
                {
                    int nation=Id("nations",x["nation"],Unknown),good=Id("goods",x["good"],Unknown);
                    this.exceptions.TryAdd((nation,good),(string)x["kind"]=="embargo");
                }
                if(overrides is JArray rules)foreach(var x in rules)
                {
                    string kind=(string)x["kind"];
                    int nation=Id("nations",x["nation"],Gold),good=Id("goods",x["good"],Any);
                    int state=Id("states",x["state"],Any);
                    if(kind=="guarantee")guarantees.TryAdd((state,good),nation<0?-1:nation);
                    if(kind=="embargo" || kind=="export_ban")
                        restrictions.Add((nation,Id("nations",x["target"],Gold),state,good,kind=="export_ban"));
                }
                if(restrictions.Count>=16)
                {
                    embargoes=new HashSet<(int,int,int)>();
                    bans=new HashSet<(int,int,int)>();
                    foreach(var r in restrictions)
                        if(r.Ban)bans.Add((r.Source,r.State,r.Good));
                        else embargoes.Add((Math.Min(r.Source,r.Target),Math.Max(r.Source,r.Target),r.Good));
                }
            }
            internal int Guarantee(int state,int good)=>
                state>=0 && guarantees.TryGetValue((state,good),out int n)?n:-1;
            internal string Block(int src,int dst,int state,int good)
            {
                if(src==dst)return null;
                if(dst!=Gold && exceptions.TryGetValue((dst,good),out bool embargo) && embargo)return "embargo_good";
                if(embargoes!=null)
                {
                    int a=Math.Min(src,dst),b=Math.Max(src,dst);
                    if(embargoes.Contains((a,b,Any)) || embargoes.Contains((a,b,good)))return "embargo";
                    if(bans.Contains((src,Any,Any)) || bans.Contains((src,Any,good)) ||
                        (state>=0 && (bans.Contains((src,state,Any)) || bans.Contains((src,state,good)))))
                        return "export_ban";
                    return null;
                }
                bool banned=false;
                foreach(var r in restrictions)
                {
                    if(r.Good!=Any && r.Good!=good)continue;
                    if(r.Ban)
                    {
                        if(r.Source==src && (r.State==Any || (state>=0 && r.State==state)))banned=true;
                    }
                    else if((r.Source==src && r.Target==dst)||(r.Source==dst && r.Target==src))return "embargo";
                }
                return banned?"export_ban":null;
            }
        }

        public static string BlockedBy(GameTables tables, JArray overrides, JArray exceptions, byte[] closed,
            int srcNation, int dstNation, int srcState, int good, IReadOnlyList<int> legs)
        {
            if (srcNation != dstNation)
            {
                if (ExceptionKind(tables, exceptions, dstNation, good) == "embargo") return "embargo_good";
                if (overrides != null && overrides.Count > 0)
                {
                    string src = srcNation == Gold ? null : (string)tables["nations"][srcNation]["id"];
                    string dst = dstNation == Gold ? null : (string)tables["nations"][dstNation]["id"];
                    string sid = srcState < 0 ? null : (string)tables["states"][srcState]["id"];
                    string gid = (string)tables["goods"][good]["id"];
                    bool banned = false;
                    foreach (var x in overrides)
                    {
                        string item = (string)x["good"];
                        if (item != null && item != gid) continue;
                        string nation = (string)x["nation"], target = (string)x["target"];
                        if ((string)x["kind"] == "embargo" && ((nation == src && target == dst) ||
                            (nation == dst && target == src))) return "embargo";
                        if ((string)x["kind"] == "export_ban" && nation == src &&
                            ((string)x["state"] == null || (string)x["state"] == sid)) banned = true;
                    }
                    if (banned) return "export_ban";
                }
            }
            if (closed != null && legs != null)
                foreach (int i in legs) if ((uint)i < closed.Length && closed[i] != 0) return "closed_leg";
            return null;
        }

        public static int GuaranteeOf(GameTables tables, JArray overrides, int state, int good)
        {
            if (overrides == null || overrides.Count == 0) return -1;
            string sid = (string)tables["states"][state]["id"], gid = (string)tables["goods"][good]["id"];
            foreach (var x in overrides)
                if ((string)x["kind"] == "guarantee" && (string)x["state"] == sid && (string)x["good"] == gid)
                    return tables["nations"].IndexOf((string)x["nation"] ?? "");
            return -1;
        }
    }
}
