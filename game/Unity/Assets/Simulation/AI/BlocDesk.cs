using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class BlocDesk
    {
        static JObject Factor(string factor, JToken value) => new JObject { ["factor"] = factor, ["value"] = value };

        static JObject Order(string command, JObject args, string act, JToken amount, params JObject[] because) =>
            new JObject { ["command"] = command, ["args"] = args, ["act"] = act, ["amount"] = amount,
                ["because"] = new JArray(because) };

        public static JObject Run(JObject packet)
        {
            var orders = new JArray();
            var result = new JObject { ["units"] = 1, ["orders"] = orders };
            switch ((string)packet["mode"])
            {
                case "disabled":
                    result["units"] = 0;
                    break;
                case "member":
                    if ((bool)packet["leave"] && (double)packet["score"] < 0)
                    {
                        var parts = packet["parts"];
                        orders.Add(Order("leaveBloc", new JObject(), "bloc_leave", packet["score"],
                            Factor("leverage", parts["leverage"]), Factor("bloc_cohesion", parts["bloc"]),
                            Factor("own_cohesion", parts["own"])));
                    }
                    break;
                case "form":
                    orders.Add(Order("formBloc", new JObject(), "bloc_form", 1, Factor("cooldown_weeks", packet["cooldown"])));
                    break;
                case "principle":
                    // Only one of the two can be issued. A missing swap handler permits an adoption.
                    result["units"] = 0;
                    if (packet["swap"] is JObject swap && (bool)packet["canSwap"])
                        orders.Add(Order("changePrinciple", new JObject { ["group"] = swap["group"], ["into"] = swap["into"] },
                            "bloc_principle_swap", swap["weight"], Factor("ai_weight", swap["weight"]),
                            Factor("ai_weight_held", swap["held"])));
                    else if (packet["pick"] is JObject pick)
                        orders.Add(Order("adoptPrinciple", new JObject { ["group"] = pick["group"] },
                            "bloc_principle", pick["weight"], Factor("ai_weight", pick["weight"])));
                    break;
                case "leader":
                    result["units"] = 1 + (int)packet["count"];
                    foreach (var candidate in packet["laws"])
                    {
                        if ((double)candidate["chance"] < (double)packet["threshold"]) continue;
                        orders.Add(Order("imposeLaw", new JObject { ["target"] = candidate["id"] },
                            "bloc_impose_law", candidate["chance"], Factor("no_schools", 1),
                            Factor("enactment_chance", candidate["chance"])));
                        break;
                    }
                    var invites = new List<JToken>();
                    foreach (var candidate in packet["invites"])
                        if ((double)candidate["score"] >= (double)packet["accept"]) invites.Add(candidate);
                    invites.Sort((a, b) => {
                        int cmp = ((double)b["adv"]).CompareTo((double)a["adv"]);
                        return cmp != 0 ? cmp : ((int)a["t"]).CompareTo((int)b["t"]);
                    });
                    foreach (var invite in invites)
                        orders.Add(Order("inviteToBloc", new JObject { ["target"] = invite["id"] }, "bloc_invite",
                            invite["score"], Factor("leverage_advantage", invite["adv"]), Factor("accept_score", invite["score"])));
                    break;
                case "outside":
                    result["units"] = 1 + (int)packet["count"];
                    JToken best = null;
                    double accept = (double)packet["accept"];
                    foreach (var leader in packet["leaders"])
                        if (((double)leader["ask"] >= accept || (bool)leader["human"]) &&
                            (double)leader["invite"] >= accept && (best == null || (double)leader["invite"] > (double)best["invite"]))
                            best = leader;
                    if (best != null)
                        orders.Add(Order("askToJoin", new JObject { ["leader"] = best["id"] }, "bloc_ask", best["invite"],
                            Factor("own_accept_score", best["invite"]), Factor("leader_accept_score", best["ask"])));
                    break;
            }
            return result;
        }
    }
}
