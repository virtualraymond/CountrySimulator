using System;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeEvents
    {
        public static void Run(NativeWorld w,JArray reasons,JObject scratch,bool enabled=true)
        {
            Cards(w,reasons,scratch);
            var s=w.State; var e=s["events"]; var banks=s["banks"];
            int week=Scalar.Integer(s["week"]), count=Scalar.Integer(s["dims"]["nNations"]);
            if(e?["goldRing"] is JObject ring && banks?["gold"] is JObject gold)
            {
                var values=w.Column<double>(ring); var current=w.Column<double>(gold);
                if(!(e["drain"] is JObject)) e["drain"]=w.AddColumn(new byte[count]);
                var drain=w.Column<byte>(e["drain"]);
                for(int n=0;n<count;n++)
                {
                    int i=n*13+week%13;
                    double before=values[i],now=current[n];
                    drain[n]=(byte)(before>0 && (before-now)/before>.1?1:0);
                    values[i]=now;
                }
            }
            if(!enabled || !(e?["ids"] is JArray ids)) return;
            int stride=Math.Max(count,Scalar.Integer(s["dims"]["nStates"]));
            var stage=w.Column<sbyte>(e["stage"]); var last=w.Column<int>(e["last"]);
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
                    var rows=new JArray();
                    for(int n=0;n<count;n++) rows.Add(new JArray(
                        counters[offset+n],stage[offset+n],last[offset+n],
                        Value(w,banks,"phase",n,-1),Value(w,banks,"panic",n,-1),Value(w,banks,"conf",n),
                        Value(w,s["progress"]?["feed"],"unemp",n),Value(w,banks,"loss12",n),
                        Value(w,banks,"capital",n),Value(w,s["central"],"card",n,-1),
                        Value(w,s["nations"],"standard",n,-1),Value(w,e,"drain",n)));
                    var result=EventTriggers.Run(new JObject {
                        ["id"]=id,["week"]=week,["finance"]=banks is JObject && s["central"] is JObject,
                        ["closing"]=closing,["rows"]=rows,["threshold"]=threshold,["cooldown"]=id=="M03"?52:id=="M04"?0:156
                    });
                    for(int n=0;n<count;n++) counters[offset+n]=(short)result["counts"][n];
                    foreach(int n in result["actions"].Values<int>())
                    {
                        if(closing)
                        {
                            stage[offset+n]=0;
                            Reason(w,reasons,n,id,"end",n,Factor("end_weeks",threshold));
                            continue;
                        }
                        if(s["politics"] is JObject p && (Scalar.OptionalInteger(p["eventsOff"])??1)==1) continue;
                        last[offset+n]=week;
                        if(situation) stage[offset+n]=1;
                        Fire(w,reasons,scratch,n,id,situation);
                    }
                }
            }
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
