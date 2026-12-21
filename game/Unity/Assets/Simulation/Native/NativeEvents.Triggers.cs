using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,bool enabled=true) =>
            RunTracked(w,reasons,scratch,enabled);

        internal static bool RunTracked(NativeWorld w,JArray reasons,JObject scratch,bool enabled)
        {
            bool dispatched=Cards(w,reasons,scratch);
            var s=w.State; var e=s["events"]; var banks=s["banks"];
            int week=Scalar.Integer(s["week"]), count=Scalar.Integer(s["dims"]["nNations"]);
            if(e?["goldRing"] is JObject ring && banks?["gold"] is JObject gold)
            {
                var values=w.Column<double>(ring); var current=w.Column<double>(gold);
                if(!(e["drain"] is JObject)) e["drain"]=w.AddColumn(new byte[count]);
                var drain=w.Column<byte>(e["drain"]);
                for(int n=0;n<count;n++)
                {
                    int i=n*13+GameDate.Slot(week, 13);
                    double before=values[i],now=current[n];
                    drain[n]=(byte)(before>0 && (before-now)/before>.1?1:0);
                    values[i]=now;
                }
            }
            if(!enabled || !(e?["ids"] is JArray ids)) return dispatched;
            int stride=Math.Max(count,Scalar.Integer(s["dims"]["nStates"]));
            var stage=w.Column<sbyte>(e["stage"]); var last=w.Column<int>(e["last"]);
            var actions=new int[count];
            NativeWorld.NumericColumn Column(JToken root,string field) =>
                new NativeWorld.NumericColumn(w,(root as JObject)?[field] as JObject);
            for(int pass=0;pass<2;pass++)
            {
                bool closing=pass==1;
                var counters=w.Column<short>(e[closing?"endHold":"hold"]);
                for(int j=0;j<ids.Count;j++)
                {
                    string id=Scalar.Text(ids[j]);
                    bool situation=id=="M04"||id=="M06";
                    if(!situation && (closing || (id!="M01"&&id!="M03"&&id!="M07"))) continue;
                    int offset=j*stride;
                    int threshold=closing?13:id switch { "M01"=>8,"M06"=>13,"M07"=>4,_=>1 };
                    // Fire can modify a later event's inputs. Bind for one event,
                    // advance all nations, then dispatch actions in nation order.
                    bool finance=banks is JObject && s["central"] is JObject;
                    int cooldown=id=="M03"?52:id=="M04"?0:156;
                    var phase=Column(banks,"phase"); var panic=Column(banks,"panic");
                    var confidence=Column(banks,"conf"); var loss=Column(banks,"loss12");
                    var capital=Column(banks,"capital"); var unemp=Column(s["progress"]?["feed"],"unemp");
                    var card=Column(s["central"],"card"); var standard=Column(s["nations"],"standard");
                    var drains=Column(e,"drain");
                    bool phaseRule=finance && (id=="M01" || id=="M06");
                    bool crisis=finance && id=="M03";
                    bool panicRule=crisis || (finance && id=="M04");
                    bool confidenceRule=crisis || (closing && panicRule);
                    bool goldRule=finance && id=="M07";
                    int pending=0;
                    for(int n=0;n<count;n++)
                    {
                        int i=offset+n, held=counters[i];
                        if(EventTriggers.Advance(id,closing,finance,threshold,week,cooldown,
                            ref held,stage[i]!=0,last[i],phaseRule?Convert.ToInt32(phase.At(n,-1)):0,panicRule?Convert.ToInt32(panic.At(n,-1)):0,
                            confidenceRule?confidence.At(n):0,id=="M06"?unemp.At(n):0,crisis?loss.At(n):0,crisis?capital.At(n):0,crisis?Convert.ToInt32(card.At(n,-1)):0,
                            goldRule?Convert.ToInt32(standard.At(n,-1)):0,goldRule?Convert.ToInt32(drains.At(n)):0)) actions[pending++]=n;
                        counters[i]=(short)held;
                    }
                    for(int k=0;k<pending;k++)
                    {
                        int n=actions[k];
                        if(closing)
                        {
                            stage[offset+n]=0;
                            Reason(w,reasons,n,id,"end",n,Factor("end_weeks",threshold));
                            continue;
                        }
                        if(s["politics"] is JObject p && (Scalar.OptionalInteger(p["eventsOff"])??1)==1) continue;
                        last[offset+n]=week;
                        if(situation) stage[offset+n]=1;
                        dispatched=true;
                        Fire(w,reasons,scratch,n,id,situation);
                    }
                }
            }
            return dispatched;
        }

        static void Fire(NativeWorld w,JArray reasons,JObject scratch,int n,string id,bool situation)
        {
            var s=w.State; var banks=s["banks"];
            JObject Bank(string field) => Factor(field,Value(w,banks,field,n));
            var factors=id switch {
                "M01"=>new[]{Factor("phase","overheating")},
                "M03"=>new[]{Bank("loss12"),Bank("capital"),Bank("conf")},
                "M04"=>new[]{Bank("conf"),Bank("loss12")},
                "M06"=>new[]{banks?["phase"] is JObject?Bank("phase"):Factor("phase",null),
                    Factor("unemp",Value(w,s["progress"]["feed"],"unemp",n))},
                _=>new[]{Bank("gold")}
            };
            Reason(w,reasons,n,id,"fire",n,factors);
            var spec=new JObject { ["event"]=id,["nation"]=n,["kind"]=situation?"situation":"event" };
            if(id=="M06" && OfferedChoices(w,spec).Count<=1)
            {
                Alert(w,new JObject { ["kind"]="gazette",["event"]=id,["nation"]=NationId(w,n) });
                Reason(w,reasons,n,id,"auto",-1,Factor("choice","A"));
                return;
            }
            if((id=="M03"||id=="M04") && s["ai"] is JObject ai &&
                (ai["override"]?["nations"] is JArray ? Value(w,ai,"isAI",n)==1 : Scalar.OptionalInteger(s["setup"]?["player"])!=n)) return;
            Open(w,reasons,scratch,spec);
        }
    }
}
