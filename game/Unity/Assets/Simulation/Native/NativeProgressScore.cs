using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        void Paths(bool closing)
        {
            if (closing ? date.Year != 1865 : date.Year != 1851 || date.WeekOfYear != 0) return;
            var rows=new JArray();
            var fork=w.Column<sbyte>(p["fork"]);
            for (int n=0; n<N; n++) rows.Add(new JArray(At(p["archetype"],n),fork[n],Id(n)));
            var result=WeeklyPaths.Run(new JObject {
                ["closing"]=closing, ["week"]=date.Week, ["until"]=1865, ["rows"]=rows
            });
            foreach (var action in result["actions"])
            {
                if (action["alert"] is JObject alert) Log((JArray)state["alerts"],alert);
                else
                {
                    int n=(int)action["n"];
                    fork[n]=(sbyte)action["reason"]["amount"];
                    w.Column<int>(p["forkWeek"])[n]=date.Week;
                    Log(reasons,(JObject)action["reason"]);
                }
            }
        }

        void Score(bool early)
        {
            // Scoring reads the encoded save shape. Copy results back into the
            // original columns so existing observers retain their references.
            var result=CampaignVerdict.Run(new JObject {
                ["year"]=date.Year, ["early"]=early, ["world"]=w.Capture().State,
                ["goals"]=w.Data["pathGoals"]
            },NativeData.Tables(w.Data));
            var v=state["verdict"];
            foreach (var field in ((JObject)result["values"]).Properties())
            {
                if (field.Value is JObject value && value["$ta"] != null)
                    SaveArrays.Decode(value).CopyTo(w.Column(v[field.Name]),0);
                else v[field.Name]=field.Value;
            }
            if (!early)
            {
                foreach (var acc in new[]{(JObject)v["acc"],(JObject)p["yearAcc"]})
                {
                    foreach (var field in acc.Properties())
                        if (field.Value is JObject marker && marker["$ta"] != null)
                        {
                            var a=w.Column(marker);
                            Array.Clear(a,0,a.Length);
                        }
                    acc["weeks"]=0;
                }
            }
            foreach (JObject reason in result["reasons"]) Log(reasons,reason);
            if (early) p["scored"]=1;
            else if ((int)p["scored"] == 0 && date.Year >= 1900)
            {
                int n=(int)state["setup"]["player"];
                v["final"]=1;
                if (!(p["over"] is JObject)) p["over"]=new JObject { ["week"]=date.Week, ["nation"]=n, ["kind"]="verdict" };
                p["scored"]=1;
                Alert(n,"game-over","end","verdict");
            }
        }
    }
}
