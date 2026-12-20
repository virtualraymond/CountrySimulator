using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Movement(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables)
        {
            var state=w.State;
            var p=state["politics"] as JObject;
            var d=state["diplo"] as JObject;
            var args=cmd["args"] as JObject;
            int n=tables["nations"].IndexOf(Scalar.Text(cmd["nation"])??"");
            var packet=new JObject {["kind"]=cmd["kind"],["nation"]=cmd["nation"],["week"]=state["week"],["politics"]=p!=null};
            JToken move=null;
            if (Scalar.Text(cmd["kind"])=="debug_political_events") packet["off"]=args?["off"];
            else if(n>=0 && p!=null)
            {
                if (Scalar.Text(cmd["kind"])=="press_claim")
                {
                    var key=args?["state"];
                    packet["state"]=key;
                    packet["diplomacy"]=d!=null;
                    var owners=NativeMovements.Numbers(w,state["states"]["nation"]);
                    packet["owners"]=new JArray(owners);
                    int s=key?.Type==JTokenType.String ? tables["states"].IndexOf(Scalar.Text(key))
                        : key?.Type==JTokenType.Integer || key?.Type==JTokenType.Float ? (int)Scalar.Real(key) : -1;
                    if (s>=0 && s<owners.Length && owners[s]>=0 && state["fiscal"]?["capital"] is JObject cap)
                        packet["fiscalSeat"]=Convert.ToInt32(w.Column(cap).GetValue((int)owners[s]));
                    packet["pending"]=d?["claims"]?.Any(x=>Scalar.Integer(x["claimant"])==n)??false;
                    if (d?["claimWeek"]?[n.ToString()] is JToken last) packet["last"]=last;
                    packet["cooldown"]=52;
                }
                else if(args?["movement"] is JValue id && (id.Type==JTokenType.Integer || id.Type==JTokenType.Float))
                {
                    var list=p["mov"]?["list"] as JArray;
                    move=list?.FirstOrDefault(x=>Scalar.Real(x["id"])==(double)id);
                    if (move!=null)
                    {
                        packet["owner"]=move["nation"];
                        packet["typeId"]=move["typeId"];
                        packet["active"]=(move["action"] as JObject)?["kind"];
                        packet["press"]=NativeMovements.Press(w,n);
                        packet["free"]=NativeMovements.Capacity(w,n)-200*list.Count(x=>Scalar.Integer(x["nation"])==n && x["action"] is JObject);
                        packet["cost"]=200;
                    }
                }
            }
            var r=MovementOrders.Run(packet,tables);
            if (Scalar.OptionalFlag(r["initialize"])==true)
            {
                d["claims"]??=new JArray();
                d["claimWeek"]??=new JObject();
            }
            if(r["alert"] is JObject alert) NativeMovements.Record(w,(JArray)state["alerts"],alert);
            else if(r["off"]!=null)
            {
                p["eventsOff"]=r["off"];
                if(Scalar.Integer(r["off"])!=0)
                {
                    p["strikes"]=new JArray();
                    p["mods"]=new JArray();
                    NativeMovements.ComposeOut(w);
                }
            }
            else if(r["claim"] is JObject claim)
            {
                ((JArray)d["claims"]).Add(claim);
                d["claimWeek"][n.ToString()]=claim["week"];
            }
            else if(r["reason"] is JObject reason)
            {
                if(r["action"]!=null) move["action"]=r["action"];
                NativeMovements.Record(w,reasons,reason);
                if(r["action"]==null) move["action"]=null;
            }
        }
    }
}
