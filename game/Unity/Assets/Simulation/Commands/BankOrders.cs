using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // Opening commands write policy, never cash. The weekly central bank
    // moves the actual rate and settles the emergency lending.
    public static class BankOrders
    {
        const int Chartered=2, Central=3, Gold=2, Paper=3;
        const int Rate=1, Limit=2;

        static string Text(JToken x) => x?.Type==JTokenType.String ? (string)x : null;
        static double Number(JToken x) =>
            x?.Type==JTokenType.Float || x?.Type==JTokenType.Integer ? (double)x : double.NaN;

        public static JObject Run(JObject packet,GameTables tables)
        {
            string kind=(string)packet["kind"], nation=Text(packet["nation"]);
            var args=packet["args"] as JObject;
            int n=nation==null?-1:tables["nations"].IndexOf(nation);
            var reply=new JObject { ["n"]=n };
            JObject Reject(string code)
            {
                reply["alert"]=new JObject { ["kind"]="command-rejected", ["command"]=kind, ["code"]=code };
                return reply;
            }
            if (n<0) return Reject("unknown_nation");
            if (!(bool)packet["finance"]) return Reject("no_finance");
            int? law=(int?)packet["banking"];
            switch (kind)
            {
                case "setBankRate":
                case "setLendingLimit":
                {
                    bool rate=kind=="setBankRate";
                    if (rate && law!=Central) return Reject("no_central_bank");
                    if (!rate && (law!=Central || (int?)packet["inspection"]!=1)) return Reject("no_tool");
                    int bit=rate?Rate:Limit, manual=(int)packet["manual"];
                    if ((bool)packet["auto"])
                    {
                        reply["manual"]=manual & ~bit;
                        break;
                    }
                    double value=Number(args?[rate?"rate":"factor"]);
                    if (rate && !(value>=.02 && value<=.10)) return Reject("bad_rate");
                    if (!rate && !(value>=.75 && value<=1.75)) return Reject("bad_factor");
                    reply[rate?"rateTarget":"limitFactor"]=value;
                    reply["manual"]=manual | bit;
                    break;
                }
                case "setForeignLimit":
                {
                    double share=Number(args?["share"]);
                    if (!(share>=0 && share<=.4)) return Reject("bad_share");
                    reply["foreignLimit"]=share;
                    break;
                }
                case "capitalControls":
                    reply["controls"]=args?["on"]?.Type==JTokenType.Boolean && !(bool)args["on"] ? 0 : 1;
                    break;
                case "crisisCard":
                {
                    int card=Text(args?["card"]) switch
                    {
                        "lend"=>1, "bailout"=>2, "fail"=>3, "suspend_gold"=>4, _=>0
                    };
                    if (card==0) return Reject("bad_card");
                    if ((int?)packet["panic"]!=1) return Reject("not_in_panic");
                    int? standard=(int?)packet["standard"];
                    if ((card==1 && (law!=Central || (int?)packet["lastResort"]!=1)) ||
                        (card==2 && law<Chartered) || (card==4 && standard==Paper))
                        return Reject("card_unavailable");
                    if ((int)packet["card"]!=0) return Reject("card_played");
                    reply["card"]=card;
                    // The browser consumes a valid card before the delegated
                    // currency command checks that the nation is on gold.
                    if (card==4)
                    {
                        if (standard!=Gold) return Reject("not_gold");
                        reply["standard"]=Paper;
                    }
                    break;
                }
                default: throw new ArgumentException("Unknown bank command "+kind);
            }
            return reply;
        }
    }
}
