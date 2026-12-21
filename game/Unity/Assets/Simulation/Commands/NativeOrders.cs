using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        delegate void Handler(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables);
        static readonly Dictionary<string, Handler> Actions = new Dictionary<string, Handler>();
        public static IEnumerable<string> Kinds => Actions.Keys;

        static NativeOrders()
        {
            void Register(Handler action, params string[] kinds)
            {
                foreach (string kind in kinds) Actions.Add(kind, action);
            }
            Register(Currency, "setStandard","suspendGold");
            Register(Building, "set_method","set_idle","downsize");
            Register(Construction, "state_build","state_build_move","state_build_cancel","state_site_cancel");
            Register(Movement, "debug_political_events","press_claim","movement_bolster","movement_suppress","movement_cancel_action");
            Register(Treasury, "repay_now","lend_abroad","issue_bond","nudge");
            Register(Bloc, "formBloc","inviteToBloc","imposeLaw","imposeAnswer","askToJoin","adoptPrinciple","changePrinciple","leaveBloc");
            Register(Diplomatic, "proposeAgreement","improveRelations","recallEmbassy","cancelAgreement","retaliate","truce");
            Register(Ownership, "buy_held","nationalize");
            Register(Political, "event_choose","startCampaign","cancelCampaign","reform_government","set_law","patronage","concede","decree");
            Register(Tax, "set_tax_on","set_tax","set_duty","set_spending","set_stamp");
            Register(Trade, "setTariff","tariffException","setTariffLevel","override","debug_free_freight");
            Register(Research, "researchQueue","setResearchAuto","setAutoMethods","buyLicence");
            Register(Policy, "quarantine","set_economic_system","set_plan_order","set_decree","set_store_order","set_output_mod","progress_setup","choose_path");
            Register(Bank, "setBankRate","setLendingLimit","setForeignLimit","capitalControls","crisisCard");
            Register(Institution, "set_schools","set_workplace_safety","set_health","set_social_security","set_police","set_home_affairs");
            Register(Works, "set_works_pause","set_private_ban","set_works_autopause","set_works","set_auto_budget","set_auto_build","set_repay");
        }

        // Transactions separates late commands before settlement. Commands issued by
        // effects must remain queued for next week, even if they have no sequence.
        // Valid only across consecutive commands which leave building IDs and state borders intact.
        internal sealed class Targets
        {
            int searches;
            Dictionary<JToken,int> ids;
            ILookup<int,int> states;

            internal IEnumerable<int> States(NativeWorld w,int owner)
            {
                var owners=w.Column<int>(w.State["states"]["nation"]);
                states??=Enumerable.Range(0,owners.Length).ToLookup(i=>owners[i]);
                return states[owner];
            }

            internal int Find(JArray buildings,JToken id)
            {
                if (id==null || ++searches==1) return Linear(buildings,id);
                if (ids==null)
                {
                    ids=new Dictionary<JToken,int>(JToken.EqualityComparer);
                    for(int i=0;i<buildings.Count;i++)
                        if(buildings[i]["id"] is JToken key) ids.TryAdd(key,i);
                }
                return ids.TryGetValue(id,out int found) ? found : -1;
            }
        }

        static int Linear(JArray buildings,JToken id)
        {
            for(int i=0;i<buildings.Count;i++)
                if(JToken.DeepEquals(buildings[i]["id"],id)) return i;
            return -1;
        }

        internal static int Locate(JObject scratch,JArray buildings,JToken id) =>
            scratch?.Annotation<Targets>()?.Find(buildings,id) ?? Linear(buildings,id);

        public static void Run(NativeWorld w, JArray reasons, JObject scratch)
        {
            var batch = w.Inbox.Cast<JObject>().ToArray();
            w.Inbox.Clear();
            try
            {
                foreach (var cmd in batch)
                {
                    if(scratch!=null)
                    {
                        if (Scalar.Text(cmd["kind"]) is "nationalize" or "buy_held" or "nudge" or "set_idle" or "set_method")
                        {
                            if(scratch.Annotation<Targets>()==null) scratch.AddAnnotation(new Targets());
                        }
                        else scratch.RemoveAnnotations<Targets>();
                    }
                    Dispatch(w, reasons, scratch, cmd);
                }
            }
            finally { scratch?.RemoveAnnotations<Targets>(); }
        }

        public static void Dispatch(NativeWorld w, JArray reasons, JObject scratch, JObject cmd)
        {
            string kind = cmd["kind"]?.Type == JTokenType.String ? Scalar.Text(cmd["kind"]) : null;
            if (kind == null || !Actions.TryGetValue(kind, out var action))
            {
                var unknown = new JObject { ["kind"]="command-unknown" };
                if (cmd["kind"] != null) unknown["command"] = cmd["kind"];
                OrderAlert(w, unknown);
                return;
            }
            var alerts = (JArray)w.State["alerts"];
            int first = alerts.Count;
            action(w, cmd, reasons, scratch, NativeData.Tables(w.Data));
            if (Scalar.Text(cmd["src"]) == "ai" || !Truthy((cmd["args"] as JObject)?["receiptId"])) return;
            string code = null;
            for (int i=first; i<alerts.Count; ++i)
                if (Scalar.Text(alerts[i]["kind"]) == "command-rejected") code = Scalar.Text(alerts[i]["code"]);
            scratch["receipts"] ??= new JArray();
            ((JArray)scratch["receipts"]).Add(kind.Replace('_',' ') +
                (string.IsNullOrEmpty(code) ? " accepted" : " declined · " + code.Replace('_',' ')));
        }

        static bool Truthy(JToken v) => v?.Type switch
        {
            null or JTokenType.Null or JTokenType.Undefined => false,
            JTokenType.Boolean => Scalar.Flag(v),
            JTokenType.String => (Scalar.Text(v)).Length > 0,
            JTokenType.Integer or JTokenType.Float => Scalar.Real(v) != 0,
            _ => true
        };

        static void OrderRecord(NativeWorld w, JArray list, JToken record)
        {
            if (!(record is JObject obj)) return;
            var entry = new JObject { ["week"]=w.State["week"] };
            foreach (var p in obj.Properties()) entry[p.Name] = p.Value;
            list.Add(entry);
        }
        static void OrderAlert(NativeWorld w, JToken alert) => OrderRecord(w, (JArray)w.State["alerts"], alert);
        static void OrderReject(NativeWorld w, JObject cmd, JToken code) =>
            OrderAlert(w, new JObject { ["kind"]="command-rejected", ["command"]=cmd["kind"], ["code"]=code });

        static int OrderNation(GameTables tables, JObject cmd) => cmd["nation"]?.Type == JTokenType.String
            ? tables["nations"].IndexOf(Scalar.Text(cmd["nation"])) : -1;

        static JToken At(NativeWorld w, JToken col, int i)
        {
            if (i<0 || col == null || col.Type == JTokenType.Null) return null;
            if (col is JArray a) return i<a.Count ? a[i] : null;
            var values = w.Column(col);
            return i<values.Length ? new JValue(values.GetValue(i)) : null;
        }
        static void Put(NativeWorld w, JToken col, int i, JToken value)
        {
            if (col is JArray a) { a[i] = value; return; }
            var values = w.Column(col);
            values.SetValue(value.ToObject(values.GetType().GetElementType()), i);
        }
        static byte Known(NativeWorld w, GameTables tables, int n, string id)
        {
            int t = tables.Has("techs") ? tables["techs"].IndexOf(id) : -1;
            return t < 0 || n < 0 ? (byte)0 : (byte?)At(w,w.State["nations"]["tech"],n*tables["techs"].Count+t) ?? 0;
        }
        static JObject OrderPacket(JObject cmd) => new JObject
        {
            ["kind"]=cmd["kind"], ["nation"]=cmd["nation"], ["args"]=cmd["args"] as JObject ?? new JObject()
        };

        static void Policy(NativeWorld w, JObject cmd, JArray reasons, JObject scratch, GameTables tables)
        {
            string kind = Scalar.Text(cmd["kind"]);
            var state = w.State;
            var view = new JObject { ["week"]=state["week"], ["startYear"]=state["startYear"],
                ["alerts"]=new JArray(), ["dims"]=state["dims"], ["nations"]=new JObject() };
            void Include(string parent, string key)
            {
                var v = state[parent]?[key];
                if (v == null) return;
                view[parent] ??= new JObject();
                view[parent][key] = v;
            }
            switch (kind)
            {
                case "choose_path":
                    foreach (var key in new[]{"fork","forkWeek","archetype"}) Include("progress",key);
                    break;
                case "progress_setup": view["setup"]=state["setup"]; break;
                case "set_output_mod": Include("mods","output"); break;
                case "set_store_order": Include("states","nation"); Include("nations","storeOrders"); break;
                case "set_decree": Include("nations","decrees"); break;
                case "set_plan_order": Include("nations","planOrder"); break;
                case "set_economic_system": Include("nations","econ"); break;
                case "quarantine": Include("nations","quarantine"); break;
            }
            if (kind is "choose_path" or "progress_setup") ProgressCommands.Apply(view,tables,cmd,reasons,new ColumnAccess(w.Column));
            else StandingOrders.Apply(view,tables,cmd,new ColumnAccess(w.Column));
            foreach (var parent in new[]{"nations","mods","progress","setup"})
            {
                if (!(view[parent] is JObject fields)) continue;
                foreach (var p in fields.Properties())
                {
                    if (p.Value is JObject marker && marker["$ta"] != null)
                        continue;
                    else state[parent][p.Name]=p.Value;
                }
            }
            foreach (var alert in view["alerts"]) OrderAlert(w,alert);
        }
    }
}
