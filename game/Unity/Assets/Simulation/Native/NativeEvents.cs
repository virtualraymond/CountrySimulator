using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        public static Action<NativeWorld,JArray,JObject,JObject> DispatchCommand=NativeOrders.Dispatch;
        static partial void BondChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied);
        static partial void HarvestChoice(NativeWorld w,JObject card,JArray reasons,JObject scratch,string choice,ref bool applied);
        static partial void LawCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice);
        static partial void PoliticalCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice);
        static partial void DiplomaticCards(NativeWorld w,JObject card,ref JArray choices,ref bool stale,JArray reasons,JObject scratch,string choice);

        static JToken NationId(NativeWorld w,int n) =>
            w.Data["nations"]?["rows"] is JArray rows && n>=0 && n<rows.Count ? rows[n]["id"] : new JValue(n);
        public static void Alert(NativeWorld w,JObject alert)
        {
            alert.AddFirst(new JProperty("week",w.State["week"]));
            ((JArray)w.State["alerts"]).Add(alert);
        }
        static JObject Factor(string name,JToken value) => new JObject { ["factor"]=name, ["value"]=value };
        static void Reason(NativeWorld w,JArray reasons,int n,string id,string act,int amount,params JObject[] factors)
        {
            reasons.Add(new JObject {
                ["week"]=w.State["week"], ["kind"]="event", ["actor"]=new JObject { ["type"]="nation",["id"]=NationId(w,n) },
                ["act"]=act, ["target"]=new JObject { ["type"]="event",["id"]=id },
                ["amount"]=amount, ["because"]=new JArray(factors)
            });
        }

        static void RollYear(NativeWorld w)
        {
            var e=w.State["events"];
            int year=Scalar.Integer(w.State["startYear"])+Scalar.Integer(w.State["week"])/52;
            if(Scalar.OptionalInteger(e["capYear"])==year) return;
            var counts=w.Column<short>(e["cardsYear"]);
            Array.Clear(counts,0,counts.Length);
            e["capYear"]=year;
        }

        public static JObject Open(NativeWorld w,JArray reasons,JObject scratch,JObject spec)
        {
            var s=w.State; var e=s["events"];
            int n=Scalar.Integer(spec["nation"]), week=Scalar.Integer(s["week"]), id=Scalar.Integer(e["nextId"]);
            string name=Scalar.Text(spec["event"]),kind=Scalar.Text(spec["kind"])??"event";
            var card=new JObject {
                ["id"]=id, ["event"]=name, ["kind"]=kind, ["unit"]=spec["unit"]??n, ["nation"]=n,
                ["week"]=week, ["due"]=Scalar.OptionalInteger(spec["due"])??week+4, ["stage"]=spec["stage"]??1, ["choice"]=-1
            };
            var choices=OfferedChoices(w,card)??throw new InvalidOperationException("Unregistered event "+name);
            RollYear(w);
            e["nextId"]=id+1;
            bool capped=kind=="event" && w.Column<short>(e["cardsYear"])[n]++>=6;
            if(capped || (n!=Scalar.OptionalInteger(s["setup"]?["player"]) && !(s["ai"] is JObject)))
            {
                if(capped) Alert(w,new JObject { ["kind"]="gazette",["event"]=name,["nation"]=NationId(w,n),["card"]=id });
                Apply(w,reasons,scratch,card,Scalar.Text(choices.First),"auto");
                return null;
            }
            ((JArray)e["cards"]).Add(card);
            Alert(w,new JObject { ["kind"]="event-card",["event"]=name,["nation"]=NationId(w,n),["unit"]=card["unit"],["card"]=id });
            return card;
        }

        static void Dispatch(NativeWorld w,JArray reasons,JObject scratch,string kind,JToken nation,JToken args,string src)
        {
            var dispatch=DispatchCommand??throw new InvalidOperationException("Event command dispatcher not bound");
            dispatch(w,reasons,scratch,new JObject { ["kind"]=kind,["nation"]=nation,["args"]=args,["seq"]=-1,["src"]=src });
        }

        static bool Cards(NativeWorld w,JArray reasons,JObject scratch)
        {
            var e=w.State["events"];
            int week=Scalar.Integer(w.State["week"]);
            if(!(e?["cards"] is JArray cards)) return false;
            bool dispatched=false;
            RollYear(w);
            var timers=(JArray)e["timers"];
            if(timers.Count!=0)
            {
                // Detach only when something is due. Install future timers before callbacks append.
                System.Collections.Generic.List<JToken> due=null;
                JArray future=null;
                for(int i=0;i<timers.Count;i++)
                {
                    var timer=timers[i];
                    if(Scalar.Integer(timer["week"])>week)
                    {
                        future?.Add(timer);
                        continue;
                    }
                    if(due==null)
                    {
                        due=new System.Collections.Generic.List<JToken>();
                        future=new JArray();
                        for(int j=0;j<i;j++)future.Add(timers[j]);
                    }
                    due.Add(timer);
                }
                if(due!=null)e["timers"]=future;
                global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.DueTimers, due?.Count ?? 0);
                if(due!=null)foreach(var t in due)
                {
                    dispatched=true;
                    var n=t["nation"];
                    Dispatch(w,reasons,scratch,Scalar.Text(t["kind"]),n.Type==JTokenType.Integer?NationId(w,Scalar.Integer(n)):n,t["args"],"timer");
                }
            }
            if(cards.Count==0) return dispatched;
#if LEDGER_PROFILE
            long profileApplied=0;
#endif
            JArray keep=null;
            for(int i=0;i<cards.Count;i++)
            {
                var card=(JObject)cards[i];
                var choices=Choices(w,card,out bool stale);
                var choice=card["choice"];
                bool chosen=!stale && choices!=null && choices.Any(c=>JToken.DeepEquals(c,choice));
                if(!stale && !chosen && week<Scalar.Integer(card["due"]))
                {
                    keep?.Add(card);
                    continue;
                }
                if(keep==null)
                {
                    keep=new JArray();
                    for(int j=0;j<i;j++)keep.Add(cards[j]);
                }
                if(stale)continue;
                dispatched=true;
#if LEDGER_PROFILE
                profileApplied++;
#endif
                Apply(w,reasons,scratch,card,Scalar.Text(chosen?choice:choices?.First),chosen?"choose":"default");
            }
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AppliedCards, profileApplied);
#endif
            if(keep!=null)e["cards"]=keep;
            return dispatched;
        }
    }
}
