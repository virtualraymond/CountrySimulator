using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class TradeOrders
    {
        static readonly string[] Laws = { "tariff.free_trade_0", "tariff.moderate_10", "tariff.protectionist_25" };
        static readonly string[] Identity = { "kind", "nation", "target", "good", "state", "leg" };

        static bool Missing(JToken x) => x==null || x.Type==JTokenType.Null || x is JValue { Value:null };
        static string Text(JToken x) => x?.Type==JTokenType.String ? (string)x : null;

        static bool Integer(JToken raw,int min,int max,out int value)
        {
            value=0;
            if (raw?.Type!=JTokenType.Integer && raw?.Type!=JTokenType.Float) return false;
            double x=(double)raw;
            if (!(x>=min && x<=max && x==Math.Truncate(x))) return false;
            value=(int)x;
            return true;
        }

        static bool Same(JToken a,JObject b)
        {
            foreach (string key in Identity)
                if (!(Missing(a[key]) && Missing(b[key])) && !JToken.DeepEquals(a[key],b[key])) return false;
            return true;
        }

        public static JObject Run(JObject p,GameTables tables) => Run(p,tables,null);

        internal static JObject Run(JObject p,GameTables tables,JArray overrides)
        {
            string command=(string)p["kind"],nation=Text(p["nation"]);
            var a=p["args"] as JObject ?? new JObject();
            var result=new JObject();
            JObject Reject(string code) => new JObject { ["alert"]=new JObject {
                ["kind"]="command-rejected",["command"]=command,["code"]=code
            } };
            if (command=="debug_free_freight")
            {
                if (!(bool)p["trade"]) return Reject("no_trade");
                result["freeFreight"]=a["on"]?.Type==JTokenType.Boolean && (bool)a["on"];
                return result;
            }
            int n=nation==null?-1:tables["nations"].IndexOf(nation);
            if (n<0) return Reject("unknown_nation");
            result["n"]=n;
            string kind=Text(a["kind"]),good=Text(a["good"]);
            int g=good==null?-1:tables["goods"].IndexOf(good);
            if (command=="setTariff")
            {
                int level;
                if (a["level"]?.Type==JTokenType.String) level=Array.IndexOf(Laws,(string)a["level"]);
                else if (!Integer(a["level"],0,Laws.Length-1,out level)) return Reject("bad_level");
                if (level<0) return Reject("bad_level");
                if ((bool)p["playerLaw"] && level!=(int)p["law"]) return Reject("law");
                result["law"]=level;
                return result;
            }
            if (command=="tariffException")
            {
                if (g<0) return Reject("unknown_good");
                if (!Missing(a["kind"]) && kind!="embargo") return Reject("bad_kind");
                result["exception"]=new JObject { ["nation"]=nation,["good"]=good,["kind"]=kind == null ? JValue.CreateNull() : new JValue(kind) };
                return result;
            }
            if (command=="setTariffLevel")
            {
                if (g<0) return Reject("unknown_good");
                string dir=Text(a["dir"]);
                if (dir!="import" && dir!="export") return Reject("bad_dir");
                if (!Integer(a["level"],-3,3,out int level)) return Reject("bad_level");
                // Free Trade permits subventions but no positive duty.
                if ((int)p["law"]==0 && level>0) return Reject("law");
                if ((int)p["current"]==level) return result;
                int week=(int)p["week"],start=(int)p["start"];
                if (start<=(int)p["never"] || week-start>=(int)p["cooldown"]) result["start"]=week;
                else if (week-start>(int)p["grace"]) return Reject("level_locked");
                result["import"]=dir=="import";
                result["good"]=g;
                result["level"]=level;
                return result;
            }
            if (command!="override") throw new ArgumentException("Unknown trade command "+command);
            var list=overrides ?? (JArray)p["overrides"];
            if (a["cancel"]!=null)
            {
                if (!Integer(a["cancel"],0,list.Count-1,out int i) || (string)list[i]["nation"]!=nation)
                    return Reject("bad_cancel");
                result["cancel"]=i;
                return result;
            }
            int limit=(int)p["duration"],weeks=limit;
            if (!Missing(a["weeks"]) && !Integer(a["weeks"],1,limit,out weeks)) return Reject("bad_weeks");
            if (!Missing(a["good"]) && g<0) return Reject("unknown_good");
            var order=new JObject { ["kind"]=kind, ["nation"]=nation };
            switch (kind)
            {
                case "embargo":
                    string target=Text(a["target"]);
                    if (target==null || tables["nations"].IndexOf(target)<0 || target==nation) return Reject("bad_target");
                    if ((bool)p["barred"]) return Reject("bloc_members");
                    order["target"]=target;
                    order["good"]=good;
                    break;
                case "export_ban":
                case "guarantee":
                    string state=Text(a["state"]);
                    if (kind=="guarantee" || !Missing(a["state"]))
                    {
                        if (state==null || tables["states"].IndexOf(state)<0) return Reject("unknown_state");
                        if ((int?)p["owner"]!=n) return Reject("not_own_state");
                    }
                    if (kind=="guarantee" && good==null) return Reject("unknown_good");
                    order["good"]=good;
                    order["state"]=state;
                    break;
                case "close_leg":
                    string leg=Text(a["leg"]);
                    if (tables.Find("legs",leg)==null) return Reject("unknown_leg");
                    if ((int?)p["from"]!=n && (int?)p["to"]!=n) return Reject("not_own_leg");
                    order["leg"]=leg;
                    break;
                default: return Reject("bad_kind");
            }
            order["from"]=p["week"];
            order["until"]=(int)p["week"]+weeks;
            // Reissuing a restriction renews it at the end of the list.
            var drop=new JArray();
            for (int i=0;i<list.Count;i++) if (Same(list[i],order)) drop.Add(i);
            result["drop"]=drop;
            result["order"]=order;
            return result;
        }
    }
}
