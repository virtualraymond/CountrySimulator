using System;

using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        readonly NativeWorld w;
        readonly JObject state, p, scratch;
        readonly JArray reasons;
        readonly int N, S, P;
        readonly GameDate date;
        readonly int[] owners;
        readonly double[] heads;
        static readonly string[] Feeds = "unemp unrest literacy pop workers wkInc inc spendWeek famineShare greatWorks".Split(' ');
        static readonly string[] Financial = "va inc wkInc workers pop stateP gp made svcSold".Split(' ');
        static readonly string[] Annual = "unemp unrest famineMax".Split(' ');

        NativeProgress(NativeWorld world, JArray log, JObject context)
        {
            w = world;
            state = w.State;
            p = (JObject)state["progress"];
            scratch = context;
            reasons = log;
            date = new GameDate(Scalar.Integer(state["week"]), Scalar.Integer(state["startYear"]));
            N = Scalar.Integer(state["dims"]["nNations"]);
            owners = w.Column<int>(state["states"]["nation"]);
            S = owners.Length;
            heads = w.Column<double>(state["households"]["heads"]);
            P = heads.Length / S;
        }

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            if (!(w.State["progress"] is JObject))
            {
                NativeEvents.Run(w, reasons, scratch, false);
                return;
            }
            new NativeProgress(w, reasons, scratch).Week();
        }

        void Week()
        {
            bool wasOver = p["over"] is JObject;
            UpdateFeeds();
            NativePublicServices.Run(w,reasons,scratch,out bool scrapped);
            Commission();
            bool dispatched=NativeEvents.RunTracked(w,reasons,scratch,wasOver || !(p["over"] is JObject));
            if(scrapped || dispatched)rawIncome=null;
            if (date.Week < 0) return; // No campaign verdict or annual score before play.
            Paths(false);
            Accumulate();
            if (date.WeekOfYear == 51)
            {
                Paths(true);
                Score(false);
            }
            if (p["over"] is JObject && Scalar.Integer(p["scored"]) == 0) Score(true);
        }

        static bool On(JToken value) => value != null && value.Type != JTokenType.Null && Scalar.Flag(value);
        JToken Id(int n) => n >= 0 && n < N ? w.Data["nations"]["rows"][n]["id"] : new JValue(n);
        static JObject Factor(string factor, JToken value) => new JObject { ["factor"]=factor, ["value"]=value };
        void Log(JArray list, JObject record)
        {
            var entry = new JObject { ["week"]=date.Week };
            foreach (var field in record.Properties()) entry[field.Name] = field.Value;
            list.Add(entry);
        }
        void Alert(int n, string kind, string key, JToken value) =>
            Log((JArray)state["alerts"], new JObject { ["kind"]=kind, ["nation"]=n < 0 ? null : Id(n), [key]=value });
        void Loss(int n, string act, double amount, params JObject[] because) =>
            Log(reasons, new JObject { ["kind"]="loss", ["actor"]=new JObject { ["type"]="nation", ["id"]=Id(n) },
                ["act"]=act, ["amount"]=amount, ["because"]=new JArray(because) });

        public static void Mark(NativeWorld w, JArray reasons, int n, string kind)
        {
            if (w.State["progress"] is JObject) new NativeProgress(w,reasons,null).Mark(n,kind);
        }
        void Mark(int n, string kind)
        {
            int pts = kind switch {
                "ruinous" => 6, "famine" => 6, "turbulent" => 3, "reschedule" => 5,
                "partial" => 10, "full" => 20, "charter" => 5, "crushed" => 10,
                "regime_fall" => 20, "state_lost" => 8, _ => 0
            };
            if (pts == 0 || n < 0) return;
            w.Column<double>(p["marks"])[n] += pts;
            ((JArray)p["markLog"]).Add(new JObject { ["nation"]=n, ["week"]=date.Week, ["year"]=date.Year, ["kind"]=kind, ["pts"]=pts });
            Loss(n,"mark",pts,Factor(kind,pts));
        }
        void End(int n, string kind)
        {
            if (p["over"] is JObject) return;
            p["over"] = new JObject { ["week"]=date.Week, ["nation"]=n, ["kind"]=kind };
            Alert(n,"game-over","end",kind);
        }

        public static void OnRegimeFall(NativeWorld w,JArray reasons,JObject scratch,int n,double how=0)
        {
            if (w.State["progress"] is JObject) new NativeProgress(w,reasons,scratch).Fall(n,how);
        }
        void Fall(int n, double how)
        {
            double treasury = w.Column<double>(state["nations"]["treasury"])[n], spend = w.Column<double>(p["spend13"])[n];
            bool collapse = treasury < 2 * spend;
            Loss(n,collapse ? "collapse" : "regime_fall",treasury,
                Factor("treasury_weeks",spend > 0 ? new JValue(treasury / spend) : null), Factor("how",how));
            if (collapse && Scalar.OptionalInteger(state["setup"]?["player"]) == n && Scalar.OptionalInteger(state["setup"]?["difficulty"]) >= 1)
            {
                Log((JArray)state["alerts"],new JObject { ["kind"]="collapse", ["nation"]=Id(n) });
                End(n,"collapse");
                return;
            }
            Mark(n,"regime_fall");
            if (!collapse) return;
            Log((JArray)state["alerts"],new JObject { ["kind"]="collapse", ["nation"]=Id(n) });
            NativeMovements.PushLaws(w,reasons,scratch,n,2);
        }

        public static void StartCommission(NativeWorld w,int n,int until)
        {
            if (!(w.State["progress"] is JObject progress)) return;
            var deadlines = w.Column<int>(progress["commissionUntil"]);
            deadlines[n] = Math.Max(deadlines[n],until);
        }
        void Commission()
        {
            var nat = state["nations"];
            var until = w.Column<int>(p["commissionUntil"]);
            var month = w.Column<double>(p["commissionMonth"]);
            for (int n=0; n<N; n++)
            {
                if (date.Week >= until[n]) continue;
                double tariff = At(nat["tariffWeek"],n);
                w.Column<double>(p["commissionTariff"])[n] += tariff;
                double paid = Math.Min(.5*tariff,Math.Min(Math.Max(0,At(nat["treasury"],n)),Math.Max(0,At(nat["debt"],n))));
                double done = 0;
                if (paid > 0 && (state["credit"] as JObject)?["bonds"] is JArray bonds)
                {
                    var mine = bonds.OfType<JObject>().Where(b => Scalar.Integer(b["issuer"]) == n && Scalar.Real(b["face"]) > 0).ToList();
                    double face = mine.Sum(b => Scalar.Real(b["face"]));
                    foreach (var b in mine) done += NativeCurrency.RedeemBond(w,b,paid*Scalar.Real(b["face"])/face,reasons,scratch);
                }
                month[n] += done;
                w.Column<double>(p["commissionPaid"])[n] += done;
                if (!date.MonthEnd || month[n] <= 0) continue;
                Loss(n,"commission",month[n],Factor("defaults_10y",2),Factor("share",.5));
                month[n] = 0;
            }
        }
    }
}
