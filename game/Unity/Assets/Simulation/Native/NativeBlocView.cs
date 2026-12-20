using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeBlocs
    {
        static double Hundredth(double value)
        {
            if(double.IsInfinity(value)||double.IsNaN(value)) return 0;
            double x=value*100,floor=Math.Floor(x);
            return (x-floor>=.5?floor+1:floor)/100;
        }
        public static JObject CardView(NativeWorld w,JObject card)
        {
            string id=Scalar.Text(card["event"]);
            if(id=="BLOC_IMPOSE") return DemandView(w,Scalar.Integer(card["nation"]));
            if(id!="BLOC_INVITE"&&id!="BLOC_ASK") return null;
            bool invite=id=="BLOC_INVITE";
            int from=Scalar.Integer(card["unit"]["from"]),n=Scalar.Integer(card["nation"]),l=invite?from:n,t=invite?n:from;
            if(Led(w,l)==null) return null;
            var offer=Invite(w,l,t);
            var parts=new JObject();
            double score=invite?Scalar.Real(offer["score"]):Ask(w,l,t,parts);
            if(invite) parts=(JObject)offer["parts"];
            var view=new JObject{["kind"]=invite?"invite":"ask",["from"]=Id(w,from),["score"]=Hundredth(score),["accept"]=10,
                ["advantage"]=Hundredth(invite?Scalar.Real(offer["adv"]):Advantage(w,l,t))};
            if(!invite) view["mine"]=Hundredth(Scalar.Real(offer["score"]));
            view["parts"]=new JObject(parts.Properties().Select(x=>new JProperty(x.Name,Hundredth(Scalar.Real(x.Value)))));
            return view;
        }
        static JObject DemandView(NativeWorld w,int n)
        {
            var x=(w.State["diplo"]?["impose"] as JArray)?.FirstOrDefault(r=>Scalar.Integer(r["target"])==n);
            if(x==null) return null;
            int leader=Scalar.Integer(x["leader"]),step=Scalar.Integer(x["step"]),lg=Scalar.Integer(x["lg"]);
            var row=w.Data["laws"]["rows"].First(r=>Scalar.Text(r["group"])=="education"&&Scalar.Integer(r["order"])==step+1);
            bool ask=Scalar.Text(x["stage"])=="ask";
            var campaign=w.State["politics"]["campaign"][n] as JObject;
            var lines=new JArray();
            if(Effect(Led(w,leader),"imposeEdu")>0) lines.Add("Trade League principle: Advanced research yes");
            return new JObject{["kind"]="impose",["target"]=Id(w,n),["from"]=Id(w,leader),["law"]=row["id"],["lawName"]=row["name"]??row["id"],
                ["stage"]=x["stage"],["enacted"]=x["enacted"],["start"]=x["start"],["enact"]=NativeImposition.CanEnact(w,n,step),
                ["busy"]=campaign!=null&&!(campaign["lg"]?.Type==JTokenType.Integer&&Scalar.Integer(campaign["lg"])==lg&&Scalar.Integer(campaign["target"])==step),
                ["chance"]=Hundredth(NativeImposition.Chance(w,n,lg,step)),["success"]=.1,
                ["refuse"]=new JObject{["rel"]=ask?-30:-50,["coh"]=ask?-5:-10},["done"]=20,
                ["interference"]=Scalar.Text(x["stage"])!="open"?null:Scalar.Flag(x["enacted"])?"cancel":"start",["principle"]=lines};
        }
    }
}
