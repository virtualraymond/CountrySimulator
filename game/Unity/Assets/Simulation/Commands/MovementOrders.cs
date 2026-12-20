using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class MovementOrders
    {
        static string Text(JToken x) => x?.Type==JTokenType.String ? (string)x : null;

        static int State(JToken x,GameTables tables)
        {
            if (Text(x) is string id) return tables["states"].IndexOf(id);
            if (x?.Type!=JTokenType.Integer && x?.Type!=JTokenType.Float) return -1;
            double value=(double)x;
            return value>=0 && value<tables["states"].Count && value==Math.Truncate(value) ? (int)value : -1;
        }

        static bool Borders(int[] owners,GameTables tables,int s,int n)
        {
            string id=(string)tables["states"][s]["id"];
            foreach (var row in tables.Rows("legs"))
            {
                string from=Text(row["from"]), to=Text(row["to"]);
                string other=from==id ? to : to==id ? from : null;
                if (other==null) continue;
                // Maps without explicit modes use roads. Sea-only legs do
                // not provide a land border for a territorial claim.
                if (row["modes"] is JArray modes && !modes.Any(m=>Text(m)=="road" || Text(m)=="rail")) continue;
                int t=tables["states"].IndexOf(other);
                if (t>=0 && owners[t]==n) return true;
            }
            return false;
        }

        static string Claim(JObject p,GameTables tables,int n,JObject result)
        {
            if (!(bool)p["diplomacy"]) return "politics";
            int s=State(p["state"],tables);
            var owners=p["owners"].ToObject<int[]>();
            if (s<0 || s>=owners.Length) return "unknown_state";
            int holder=owners[s];
            if (holder==n) return "not_foreign";
            if (!Borders(owners,tables,s,n)) return "no_border";
            if (owners.Count(x=>x==holder)<=1) return "last_state";
            string capital=holder>=0 && holder<tables["nations"].Count
                ? Text(tables["nations"][holder]["capital"]) : null;
            int seat=capital==null?-1:tables["states"].IndexOf(capital);
            if (seat<0) seat=Array.IndexOf(owners,holder);
            if (s==seat || (int?)p["fiscalSeat"]==s) return "capital";

            // Older saves acquire both fields at this point, even if the
            // remaining checks reject the order.
            result["initialize"]=true;
            if ((bool)p["pending"]) return "pending";
            int week=(int)p["week"];
            if (p["last"]!=null && week-(int)p["last"]<(int)p["cooldown"]) return "cooldown";
            result["claim"]=new JObject { ["claimant"]=n, ["state"]=s, ["week"]=week };
            return null;
        }

        static string Action(JObject p,string kind,int n,JObject result)
        {
            if ((int?)p["owner"]!=n) return "not_found";
            bool cancel=kind=="movement_cancel_action";
            string previous=Text(p["active"]);
            if (cancel && previous==null) return "no_action";
            if (!cancel && previous!=null) return "busy";
            if (!cancel && (double?)p["press"]==0) return "free_speech";
            double cost=(double)p["cost"];
            if (!cancel && (double)p["free"]<cost) return "authority";
            string act=cancel ? previous+"_cancelled" : kind=="movement_bolster" ? "bolster" : "suppress";
            if (!cancel) result["action"]=new JObject { ["kind"]=act, ["since"]=p["week"] };
            var lines=new JArray();
            if (cancel) lines.Add(new JObject { ["factor"]="cancelled", ["value"]=1 });
            else
            {
                lines.Add(new JObject { ["factor"]="authority_free", ["value"]=p["free"] });
                lines.Add(new JObject { ["factor"]="authority_cost", ["value"]=cost });
                lines.Add(new JObject { ["factor"]="free_speech", ["value"]=p["press"] });
            }
            result["reason"]=new JObject {
                ["kind"]="politics", ["actor"]=new JObject { ["type"]="nation", ["id"]=p["nation"] },
                ["act"]=act, ["target"]=new JObject { ["type"]="movement", ["id"]=p["typeId"] },
                ["amount"]=cost, ["because"]=lines
            };
            return null;
        }

        public static JObject Run(JObject p,GameTables tables)
        {
            string command=Text(p["kind"]),nation=Text(p["nation"]);
            var result=new JObject();
            string code=null;
            if (command=="debug_political_events")
            {
                if (!(bool)p["politics"]) code="no_politics";
                else result["off"]=p["off"]?.Type==JTokenType.Boolean && (bool)p["off"] ? 1 : 0;
            }
            else
            {
                int n=nation==null?-1:tables["nations"].IndexOf(nation);
                if (n<0) code="unknown_nation";
                else if (!(bool)p["politics"]) code="politics";
                else code=command=="press_claim" ? Claim(p,tables,n,result) : Action(p,command,n,result);
            }
            if (code!=null) result["alert"]=new JObject {
                ["kind"]="command-rejected", ["command"]=command, ["code"]=code
            };
            return result;
        }
    }
}
