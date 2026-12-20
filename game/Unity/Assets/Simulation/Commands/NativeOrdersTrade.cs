using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeOrders
    {
        public static void Trade(NativeWorld w,JObject cmd,JArray reasons,JObject scratch,GameTables tables) =>
            NativeTrade.Order(w,cmd,tables);
    }

    public static partial class NativeTrade
    {
        static void SyncClosed(NativeWorld w)
        {
            if(!(w.State["legs"]?["closed"] is JObject marker)) return;
            var closed=w.Column<byte>(marker);
            Array.Clear(closed,0,closed.Length);
            foreach(var item in w.State["trade"]["overrides"])
            {
                if(Scalar.Text(item["kind"])!="close_leg") continue;
                int i=Scalar.OptionalInteger(w.Data["legs"]?["index"]?[Scalar.Text(item["leg"])])??-1;
                if(i>=0 && i<closed.Length) closed[i]=1;
            }
        }

        public static void Expire(NativeWorld w,JArray reasons,JObject scratch)
        {
            if(!(w.State["trade"]?["overrides"] is JArray list)) return;
            int week=Scalar.Integer(w.State["week"]);
            bool rebuild=false;
            foreach(var item in list.ToList())
            {
                double left=(Scalar.OptionalReal(item["until"])??double.NaN)-week;
                if(!(left<=0 || left==2)) continue;
                ((JArray)w.State["alerts"]).Add(new JObject {
                    ["week"]=week,["kind"]=left<=0?"override-expired":"override-expiring",
                    ["nation"]=item["nation"],["override"]=item["kind"],["good"]=item["good"]
                });
                if(left>0) continue;
                if(Scalar.Text(item["kind"])=="close_leg") rebuild=true;
                item.Remove();
            }
            if(rebuild) SyncClosed(w);
        }

        public static void ApplyTradeLaw(NativeWorld w,int n,int step,bool opening=false)
        {
            var nat=w.State["nations"];
            w.Column<sbyte>(nat["tariffLevel"])[n]=(sbyte)step;
            foreach(string key in new[]{"tariffImp","tariffExp"})
            {
                if(!(nat[key] is JObject)) continue;
                var levels=w.Column<sbyte>(nat[key]);
                for(int i=n*Goods(w);i<(n+1)*Goods(w);i++)
                {
                    int next=opening?1:levels[i];
                    if(step==0 && next>0) next=0;
                    if(levels[i]==next) continue;
                    levels[i]=(sbyte)next;
                    w.Column<int>(nat[key+"Wk"])[i]=-1000000;
                }
            }
        }

        public static void Order(NativeWorld w,JObject cmd,GameTables tables)
        {
            var s=w.State;
            var nat=s["nations"];
            var tr=s["trade"];
            var args=cmd["args"] as JObject??new JObject();
            var p=new JObject {["kind"]=cmd["kind"],["nation"]=cmd["nation"],["args"]=args,
                ["week"]=s["week"],["trade"]=tr is JObject};
            int n=tables["nations"].IndexOf(Scalar.Text(cmd["nation"])??"");
            int Owner(JToken key)
            {
                int state=tables["states"].IndexOf(Scalar.Text(key)??"");
                return state<0?-1:Nation(w,state);
            }
            string kind=Scalar.Text(cmd["kind"]);
            if(n>=0 && (kind=="setTariff" || kind=="setTariffLevel"))
            {
                p["law"]=nat["tariffLevel"] is JObject law?At(w,law,n):0;
                p["playerLaw"]=s["politics"] is JObject && Scalar.OptionalInteger(s["setup"]?["player"])==n;
                int g=tables["goods"].IndexOf(Scalar.Text(args["good"])??"");
                if(kind=="setTariffLevel" && g>=0)
                {
                    int i=n*Goods(w)+g;
                    string key=Scalar.Text(args["dir"])=="import"?"tariffImp":"tariffExp";
                    p["current"]=At(w,nat[key],i);
                    p["start"]=nat[key+"Wk"] is JObject start?At(w,start,i):-1000000;
                    p["never"]=-1000000;
                    p["cooldown"]=13;
                    p["grace"]=1;
                }
            }
            if(n>=0 && kind=="override")
            {
                p["duration"]=26;
                int target=tables["nations"].IndexOf(Scalar.Text(args["target"])??"");
                int leader=Leader(w,n);
                p["barred"]=target>=0 && target!=n && leader==Leader(w,target) && HasPrinciple(w,leader,"market_unification");
                var leg=tables.Find("legs",Scalar.Text(args["leg"]));
                if(leg!=null) { p["from"]=Owner(leg["from"]);p["to"]=Owner(leg["to"]); }
                p["owner"]=Owner(args["state"]);
            }
            var result=TradeOrders.Run(p,tables,kind=="override" ? tr?["overrides"] as JArray : null);
            if(result["alert"] is JObject alert)
            {
                var record=new JObject {["week"]=s["week"]};
                record.Merge(alert);
                ((JArray)s["alerts"]).Add(record);
                return;
            }
            if(result["freeFreight"]!=null) tr["freeFreight"]=result["freeFreight"];
            if(result["law"]!=null) ApplyTradeLaw(w,n,Scalar.Integer(result["law"]));
            if(result["exception"] is JObject ex)
            {
                var exceptions=(JArray)tr["exceptions"];
                for(int i=exceptions.Count-1;i>=0;i--)
                {
                    var item=exceptions[i];
                    if(Scalar.Text(item["nation"])==Scalar.Text(ex["nation"]) && Scalar.Text(item["good"])==Scalar.Text(ex["good"])) item.Remove();
                }
                if(ex["kind"].Type!=JTokenType.Null) exceptions.Add(ex);
            }
            if(result["level"]!=null)
            {
                int i=n*Goods(w)+Scalar.Integer(result["good"]);
                string key=Scalar.Flag(result["import"])?"tariffImp":"tariffExp";
                if(result["start"]!=null) w.Column<int>(nat[key+"Wk"])[i]=Scalar.Integer(result["start"]);
                w.Column<sbyte>(nat[key])[i]=(sbyte)Scalar.Integer(result["level"]);
            }
            if(result["cancel"]!=null)
            {
                ((JArray)tr["overrides"]).RemoveAt(Scalar.Integer(result["cancel"]));
                SyncClosed(w);
            }
            else if(result["order"] is JObject order)
            {
                var list=(JArray)tr["overrides"];
                foreach(int i in result["drop"].Values<int>().Reverse()) list.RemoveAt(i);
                list.Add(order);
                if(Scalar.Text(order["kind"])=="close_leg") SyncClosed(w);
            }
        }
    }
}
