using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class DiplomaticOrders
    {
        static string Text(JToken x) => x?.Type==JTokenType.String ? (string)x : null;
        static int Index(GameTables tables,string table,JToken x) =>
            Text(x) is string id ? tables[table].IndexOf(id) : -1;

        static bool Decentralized(GameTables tables,int n)
        {
            var row=tables["nations"][n];
            return Text(row["id"])=="unclaimed" ||
                (row["playable"]?.Type==JTokenType.Boolean && !(bool)row["playable"]);
        }

        internal static bool AtLimit(int used,int admin,int limit)=>used>=limit+admin/3;

        static bool AtLimit(GameTables tables,JToken side,int n,int limit)
        {
            var agreements=(JArray)side["agreements"];
            int used=0,admin=0;
            for (int i=0;i<agreements.Count;i++)
                if (i!=n && (int)agreements[i]>0) used++;
            var known=(JArray)side["known"];
            for (int t=0;t<known.Count;t++)
                if ((int)known[t]==1 && Text(tables["techs"][t]["id"]).StartsWith("S-AD",StringComparison.Ordinal)) admin++;
            return AtLimit(used,admin,limit);
        }

        // The AI evaluates every partner. Inspect agreement and technology
        // columns only when this proposal would actually occupy another slot.
        internal static string Proposal(string kind,int agreement,int ally,double relation,double threshold,out bool needsSlot)
        {
            needsSlot=false;
            bool trade=kind=="treaty" || kind=="pact";
            if(!trade && kind!="guarantee" && kind!="alliance")return "bad_args";
            if(trade ? agreement>=(kind=="treaty"?1:2) : kind=="guarantee" ? ally>=1 : ally==2)return "exists";
            if(relation<threshold)return "relations";
            needsSlot=trade && agreement==0;
            return null;
        }

        internal static string Embassy(GameTables tables,int a,int b,bool embassy,double relation,double end,
            double goodwill,double maximum,bool war,bool embargo)
        {
            if(a==b)return "self";
            if(Decentralized(tables,a) || Decentralized(tables,b))return "decentralized";
            if(embassy)return "exists";
            if(relation>=end)return "relations";
            if(goodwill>=maximum)return "goodwill";
            if(war)return "war";
            return embargo?"embargo":null;
        }

        public static JObject Run(JObject p,GameTables tables)
        {
            string cmd=Text(p["kind"]),kind=Text(p["agreement"]);
            JObject Reject(string code) => new JObject {
                ["alert"]=new JObject { ["kind"]="command-rejected", ["command"]=cmd, ["code"]=code }
            };
            int a=Index(tables,"nations",p["nation"]),b=Index(tables,"nations",p["partner"]);
            if (a<0) return Reject("unknown_nation");
            if (!(bool)p["politics"]) return Reject("politics");
            JObject Act(string act) => new JObject { ["act"]=act, ["a"]=a, ["b"]=b };
            if (cmd=="retaliate" || cmd=="truce")
            {
                if (b<0 || !(bool)p["war"]) return Reject("no_war");
                if (cmd=="truce")
                {
                    if (!(bool)p["human"] && (double)p["relation"]<(double)p["truce"]) return Reject("relations");
                    return Act("truce");
                }
                // An omitted or unknown good uses the largest annual import.
                // Ties retain the first good in table order.
                int good=Index(tables,"goods",p["good"]);
                if (good<0)
                {
                    double best=-1;
                    var trade=(JArray)p["imports"];
                    for (int i=0;i<trade.Count;i++)
                    {
                        double value=(double)trade[i];
                        if (value>best) { best=value; good=i; }
                    }
                }
                var round=Act("retaliate");
                round["good"]=good;
                return round;
            }
            if (b<0) return Reject("bad_args");
            if (cmd=="improveRelations")
            {
                string code=Embassy(tables,a,b,(bool)p["embassy"],(double)p["relation"],(double)p["end"],
                    (double)p["goodwill"],(double)p["maximum"],(bool)p["war"],(bool)p["embargo"]);
                return code==null?Act("open"):Reject(code);
            }
            if (a==b) return Reject("bad_args");
            if (cmd=="recallEmbassy") return (bool)p["embassy"] ? Act("recall") : Reject("none");
            bool tradeKind=kind=="treaty" || kind=="pact",guarantee=kind=="guarantee";
            if (!tradeKind && !guarantee && kind!="alliance") return Reject("bad_args");
            int level=kind=="treaty" ? 1 : 2;
            int agreement=(int)p["agreed"],ally=(int)p["ally"];
            if (cmd=="proposeAgreement")
            {
                string code=Proposal(kind,agreement,ally,(double)p["relation"],(double)p["thresholds"][kind],out bool needsSlot);
                if(code!=null)return Reject(code);
                if(needsSlot)
                {
                    int limit=(int)p["limit"];
                    if (AtLimit(tables,p["from"],a,limit) || AtLimit(tables,p["to"],b,limit)) return Reject("limit");
                }
                return Act("propose");
            }
            if (cmd!="cancelAgreement") throw new ArgumentException("Unknown diplomatic command "+cmd);
            if (tradeKind && agreement!=level || kind=="alliance" && ally!=2) return Reject("none");
            // A guarantee has only one issuer but either party can cancel it.
            if (guarantee && ally!=1)
            {
                if ((int)p["reverse"]!=1) return Reject("none");
                return new JObject { ["act"]="cancel", ["a"]=b, ["b"]=a };
            }
            return Act("cancel");
        }
    }
}
