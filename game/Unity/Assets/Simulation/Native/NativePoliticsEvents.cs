using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativePolitics
    {
        // Pay existing commitments even when the player disables new events.
        public static void Events(NativeWorld w, JArray reasons, JObject scratch)
        {
            var p = w.State["politics"];
            var pin = (JObject)scratch["politicsPin"];
            PayQueue(w, pin);
            if ((Scalar.OptionalInteger(p["eventsOff"]) ?? 1) == 1) return;
            // An immediate response to a card can change the next stage's inputs.
            for (int stage = 0; stage < 3; stage++)
            {
                var inputs=EventInputs(w,pin,scratch["bread"],stage,out var columns);
                var result=PoliticalEvents.Run(inputs,columns);
                if (result["clear"].HasValues)
                {
                    var clear = result["clear"].Values<int>().ToArray();
                    p["mods"] = new JArray(p["mods"].Where(x => Scalar.Text(x["code"]) != "L03" || !clear.Contains(Scalar.Integer(x["nation"]))));
                }
                foreach (var group in result["groups"])
                {
                    var bits = (group["bits"]?.Type is null or JTokenType.Null ? null : (byte[])group["bits"]);
                    var values = bits;
                    var flags = bits == null ? null : w.Column<byte>(p["trig"][Scalar.Text(group["code"])]);
                    int pos = 0;
                    void CopyUntil(int end)
                    {
                        if (values != null) Array.Copy(values, pos, flags, pos, end - pos);
                        pos = end;
                    }
                    foreach (var action in group["actions"])
                    {
                        CopyUntil(Scalar.Integer(action["index"]) + 1);
                        FirePoliticalEvent(w, reasons, scratch, action);
                    }
                    if (values != null) CopyUntil(values.Length);
                }
            }
        }

        static void PayQueue(NativeWorld w, JObject pin)
        {
            var state = w.State;
            var p = state["politics"];
            var law = w.Column<byte>(p["law"]);
            int weeks = new GameDate(Scalar.Integer(state["week"])).Month % 3 == 2 ? 5 : 4;
            var press = new JArray();
            for (int n = 0; n < Scalar.Integer(state["dims"]["nNations"]); n++)
                press.Add(new JArray(law[n * LawKeys.Length + 10], CampaignCapital(w, n), pin["weekOutput"][n]));
            var result = LawCampaigns.Run(new JObject {
                ["queue"] = p["queue"], ["press"] = press, ["weeks"] = weeks, ["upkeep"] = .0002
            });
            foreach (var payment in result["payments"])
            {
                int n = Scalar.Integer(payment[1]), s = Scalar.Integer(payment[2]);
                double amount = Scalar.Real(payment[3]);
                string kind = Scalar.Text(payment[0]);
                if (kind == "seedRepay")
                {
                    NativeMoney.HhPayOut(w, s, NativeMoney.Treasury, n, amount, new JObject { ["prof"] = "cottagers" });
                    continue;
                }
                if (kind == "patron") NativeMoney.Pay(w, NativeMoney.Treasury, n, NativeMoney.Owners, n, amount);
                else amount = NativeMoney.HhPayIn(w, NativeMoney.Treasury, n, s, amount,
                    kind == "press" ? (object)new JObject { ["prof"] = "professionals" } : "wages");
                if (state["fiscal"] is JObject) NativePublicFinance.BookSpend(w, n, 13, amount);
            }
            var queue = (JArray)p["queue"];
            for (int i = 0; i < queue.Count; i++) queue[i]["weeks"] = result["left"][i];
            p["queue"] = new JArray(queue.Where(q => Scalar.OptionalInteger(q["weeks"]) > 0));
        }

        static JObject EventInputs(NativeWorld w, JObject pin, JToken bread, int stage,out PoliticalEvents.Columns columns)
        {
            var state = w.State;
            var p = state["politics"];
            int count = Scalar.Integer(state["dims"]["nNations"]);
            var packet = new JObject {
                ["stage"] = stage, ["N"] = count, ["S"] = state["dims"]["nStates"],
                ["NG"] = GroupKeys.Length, ["week"] = state["week"], ["cool"] = p["cool"]
            };
            double[] Values(JToken token)=>NativeMovements.Numbers(w,token);
            columns=new PoliticalEvents.Columns {
                Owner=NativeWorld.Integers(w.Column(state["states"]["nation"])),Unrest=Values(p["unrest"])
            };
            if (stage < 2)
            {
                packet["strikes"] = new JArray(p["strikes"].Select(s => new JArray(s["state"], s["until"])));
                packet["hold"] = new JArray(p["mods"].Where(m => Scalar.Text(m["code"]) == "L03").Select(m => m["nation"]));
            }
            var t = p["trig"];
            if (stage == 0)
            {
                packet["months"] = p["months"];
                packet["P"] = pin["nP"];
                packet["league"] = new JArray(LeagueJobs(w));
                columns.First=Values(t["L01"]);
                columns.Second=Values(t["L02"]);
                columns.Mood=Values(p["mood"]);
                columns.History=Values(p["rwHist"]);
                columns.Works=Values(p["worksRing"]);
                var law = w.Column<byte>(p["law"]);
                columns.Law=new double[count];
                for(int n=0;n<count;n++) columns.Law[n]=law[n*LawKeys.Length+5];
                columns.Active=new bool[columns.Owner.Length];
                columns.Wages=new double[columns.Owner.Length];
                columns.Heads=Values(pin["heads"]);
                columns.Real=Values(pin["rw"]);
                foreach (var b in state["buildings"])
                {
                    int cls = Scalar.OptionalInteger(p["typeCls"][Scalar.Text(b["type"])]) ?? 3;
                    if (cls != 1 && cls != 2) continue;
                    int s=Scalar.Integer(b["state"]);
                    if(s<0 || s>=columns.Owner.Length) continue;
                    if(Scalar.OptionalFlag(b["closed"])!=true) columns.Active[s]=true;
                    if(cls==2) columns.Wages[s]+=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Wages)??0;
                }
            }
            else if (stage == 1)
            {
                packet["grainN"] = p["grainN"];
                columns.First=Values(t["H05"]);
                columns.Second=Values(t["L06"]);
                columns.Mood=Values(p["mood"]);
                columns.Grain=Values(p["grainYear"]);
                columns.Clout=Values(p["clout"]);
                columns.Bread=Values(bread);
            }
            else
            {
                columns.First=Values(t["L07"]);
                columns.Second=Values(t["L10"]);
                columns.Clout=Values(p["clout"]);
                columns.Demand=Values(p["demand"]);
                columns.Since=Values(p["demandSince"]);
                columns.Weights=Values(p["weightS"]);
                columns.Capital=new double[count];
                for(int n=0;n<count;n++) columns.Capital[n]=CampaignCapital(w,n);
            }
            return packet;
        }

        static void FirePoliticalEvent(NativeWorld w, JArray reasons, JObject scratch, JToken action)
        {
            var p = w.State["politics"];
            int n = Scalar.Integer(action["n"]), s = Scalar.Integer(action["s"]), unit = Scalar.Integer(action["unit"]);
            string code = Scalar.Text(action["code"]);
            var nation = w.Data["nations"]["rows"][n]["id"];
            void Reason(string factor = null, JToken value = null) => reasons.Add(new JObject {
                ["week"] = w.State["week"], ["kind"] = "event", ["actor"] = new JObject { ["type"] = "nation", ["id"] = nation },
                ["act"] = code, ["amount"] = unit, ["because"] = factor == null ? new JArray() :
                    new JArray(new JObject { ["factor"] = factor, ["value"] = value })
            });
            ((JArray)p["cool"]).Add(new JObject { ["code"] = code, ["nation"] = n, ["state"] = s, ["until"] = action["until"] });
            var spec = new JObject { ["event"] = code, ["nation"] = n, ["unit"] = unit };
            if (code == "L01" || code == "H05")
            {
                NativeEvents.Alert(w, new JObject { ["kind"] = code == "L01" ? "strike" : "bread-riot",
                    ["nation"] = nation, ["state"] = w.Data["states"]["rows"][s]["id"] });
                if (Scalar.Integer(action["law"]) == 0)
                {
                    NativeMovements.AddUnrest(w, s, 10);
                    Reason("riot", 10);
                    return;
                }
                if (Scalar.Integer(action["law"]) == 2)
                {
                    if (w.Random["politics"].Next() < .5)
                    {
                        NativeEvents.WageShock(w, s, 1.05);
                        Reason("settled", 1.05);
                    }
                    return;
                }
            }
            if (code == "L03")
            {
                var windows = w.Column<int>(p["window"]);
                foreach (int lg in new[] { 5, 4 })
                {
                    int i = n * LawKeys.Length + lg;
                    windows[i] = Math.Max(windows[i], Scalar.Integer(w.State["week"]) + 52);
                }
                NativeEvents.Alert(w, new JObject { ["kind"] = "general-strike", ["nation"] = nation });
                spec["kind"] = "situation";
                spec["unit"] = n;
            }
            if (code == "L07")
            {
                Reason("group", GroupKeys[Scalar.Integer(action["group"])]);
                spec["unit"] = new JObject { ["g"] = action["group"], ["row"] = unit };
            }
            else Reason();
            NativeEvents.Open(w, reasons, scratch, spec);
        }
    }
}
