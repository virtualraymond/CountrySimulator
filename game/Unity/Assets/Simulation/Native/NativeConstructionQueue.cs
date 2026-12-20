using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeConstruction
    {
        static bool Public(NativeWorld w,string type)=>type=="construction"||Yes(Row(w,"buildings",type)?["public"]);
        static bool Infra(NativeWorld w,string type)=>Public(w,type)||type is "port" or "railway" or "wagons" or "wagonyard" or "canal" or "levee" or "school" or "harbour";
        public static bool ShareAllows(NativeWorld w,int n,string type) {
            double limit=At(w,w.State["lawFx"]?["stateBuild"],n,1);
            if(limit>=1||!(w.State["politics"] is JObject)||Infra(w,type))return true;
            if(Scalar.OptionalInteger(w.State["setup"]?["player"])==n&&At(w,w.State["ai"]?["autoBuild"],n)>0)return true;
            double all=0,state=0;
            bool priv=At(w,w.State["invest"]?["unfunded"],n)>0;
            foreach(var a in NativeInvestment.LocalSites(w,n,true)){
                if(!Live(a)||Scalar.Integer(a["owner"])!=n)continue;
                double c=Scalar.OptionalReal(a["cost"])??0;
                all+=c;
                if(Scalar.OptionalInteger(a["ownerType"])==4&&Scalar.Text(a["purpose"])=="state"){
                    if(!Infra(w,Scalar.Text(a["type"])))state+=c;
                }else priv=true;
            }
            return !priv||state<limit*all-1e-9||NativePublicServices.GovernmentGap(w,n)>1e-9;
        }
        static JObject OrderReason(NativeWorld w,int n,JObject q,string act) => new JObject{
            ["kind"]="invest",["actor"]=new JObject{["type"]="nation",["id"]=w.Data["nations"]["rows"][n]["id"]},
            ["act"]=act,["target"]=new JObject{["type"]="building",["id"]=q["type"]},
            ["where"]=new JObject{["state"]=q["state"]},["amount"]=q["size"]
        };
        public static int StartOrder(NativeWorld w,JArray reasons,JObject scratch,int n,JObject q,double size) {
            int count=Math.Max(1,(int)Math.Floor(size+.5)),first=-1;
            double each=Scalar.OptionalInteger(q["leg"])>=0?size/count:1,total=0;
            double cost=NativeInvestment.ProjectCost(w,Scalar.Text(q["type"]),Scalar.Integer(q["state"]),each);
            for(int j=0;j<count;j++){
                var spec=new JObject{["state"]=q["state"],["type"]=q["type"],["owner"]=n,["ownerType"]=4,["purpose"]="state",
                    ["size"]=each,["cost"]=cost,["priority"]=Yes(q["priority"]),["leg"]=q["leg"],["end"]=q["end"]};
                int i=StartSite(w,reasons,scratch,spec);
                if(Yes(q["front"]))w.State["sites"][i]["front"]=q["front"];
                if(first<0)first=i;
                total+=cost;
            }
            w.Column<int>(w.State["fiscal"]["stateStarted"])[n]++;
            var r=OrderReason(w,n,q,"state_build");
            r["site"]=first;r["because"]=new JArray(new JObject{["factor"]="cost",["value"]=total});
            Emit(w,reasons,r);
            return first;
        }
        public static void StartQueued(NativeWorld w,JArray reasons,JObject scratch,int n,bool frontOnly=false)
        {
            var f=EnsureState(w);
            var pending=new List<JObject>();
            foreach(JObject q in f["queue"])
                if(Scalar.Integer(q["nation"])==n && (!frontOnly||Yes(q["front"])))pending.Add(q);
            StartQueued(w,reasons,scratch,n,pending,false);
        }

        static void StartQueued(NativeWorld w,JArray reasons,JObject scratch,int n,List<JObject> pending,bool shared) {
            var f=EnsureState(w);
            foreach(var q in pending){
                string type=Scalar.Text(q["type"]);
                int s=Scalar.Integer(q["state"]);
                bool ai=Scalar.OptionalInteger(q["ai"])==1,rail=Scalar.OptionalInteger(q["leg"])>=0;
                void Drop(string factor=null){
                    q.Remove();
                    var reason=OrderReason(w,n,q,"state_build_dropped");
                    if(factor!=null)reason["because"]=new JArray(new JObject{["factor"]=factor,["value"]=1});
                    Emit(w,reasons,reason);
                }
                if(Host(w,s)!=n){Drop();continue;}
                if(!ShareAllows(w,n,type)||(!ai&&!rail&&LimitRoom(w,s,type)+1e-9<1&&PrivateLevels(w,s,type)>0))continue;
                if(!BuildingOpen(w,n,type)){Drop();continue;}
                if(At(w,f["forced"],n)!=0||At(w,f["worksPaused"],n)==1||
                    (At(w,f["worksAutoPause"],n)!=0&&At(w,w.State["nations"]["treasury"],n)<=0))continue;
                if(ai&&w.State["invest"] is JObject){
                    if(shared && w.State.Annotation<NativeInvestment.BuildingIndex>()==null)
                        w.State.AddAnnotation(new NativeInvestment.BuildingIndex(w){Planning=true});
                    var check=NativeInvestment.QueuedCheck(w,reasons,scratch,n,q);
                    if(Yes(check["wait"]))continue;
                    if(Scalar.Text(check["drop"])!=null){Drop(Scalar.Text(check["drop"]));continue;}
                    q["size"]=check["size"];
                }
                if(!ai&&!rail){
                    double fit=Math.Floor(LimitRoom(w,s,type)+1e-9);
                    if(fit<1){Drop("no_room");continue;}
                    if(fit<Scalar.Real(q["size"]))q["size"]=fit;
                }
                double size=Scalar.Real(q["size"]);
                if(rail){
                    var t=NativeData.Tables(w.Data);
                    size*=LegSize(w,t,RouteUnits.For(t),Scalar.Integer(q["leg"]));
                }
                q.Remove();
                if(size>0)StartOrder(w,reasons,scratch,n,q,size);
            }
        }
        public static void StartFront(NativeWorld w,JArray reasons,JObject scratch) => Drain(w,reasons,scratch,true);
        static void Drain(NativeWorld w,JArray reasons,JObject scratch,bool front){
            if(!(w.State["fiscal"]?["queue"] is JArray queue) || queue.Count==0)return;
            // Starting sites changes the queue and placement limits, but leaves
            // buildings, prices and producing methods fixed for this pass.
            bool scoped=w.State.Annotation<NativeInvestment.BuildingIndex>()==null;
            try
            {
                int nations=Scalar.Integer(w.State["dims"]["nNations"]);
                // Physical removals stay immediate for validators and forecasts.
                var pending=new List<JObject>[nations];
                foreach(var order in queue)
                {
                    int owner=Scalar.Integer(order["nation"]);
                    if((uint)owner<(uint)nations && (!front || Yes(order["front"])))(pending[owner]??=new List<JObject>()).Add((JObject)order);
                }
                for(int n=0;n<nations;n++)if(pending[n]!=null)StartQueued(w,reasons,scratch,n,pending[n],scoped);
            }
            finally
            {
                if(scoped)w.State.RemoveAnnotations<NativeInvestment.BuildingIndex>();
            }
        }
    }
}
