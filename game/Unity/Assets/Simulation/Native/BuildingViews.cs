using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static double At(NativeWorld w,JToken field,int i,double fallback=0) =>
            field is JObject ? Convert.ToDouble(w.Column(field).GetValue(i)) : fallback;
        static bool Flag(JToken b,string key) => (bool?)b?[key] ?? false;
        static bool Has(JToken v) => v!=null && v.Type!=JTokenType.Null;
        static bool Fixed(string type) => type=="trade_centre" || type=="school";
        static int Nation(NativeWorld w,int s) => (int)At(w,w.State["states"]["nation"],s);
        static string Slot(string type)=>type switch {
            "farm" or "opiump" or "orchard" or "cottonp" or "sugarp" or "tobaccop" or "teap" or
            "coffeep" or "silkp" or "vineyard" or "stock"=>"arable",
            "timbercamp"=>"forest","fishery"=>"fish",_=>null
        };

        public static double Room(NativeWorld w,int s,string type)
        {
            string Key(string t)=>Slot(t)??"type:"+t;
            double pending=0;
            foreach(var site in w.State["sites"] as JArray ?? new JArray())
                if(!Flag(site,"done") && !Flag(site,"abandoned") && (int)site["state"]==s &&
                   (string)site["purpose"]!="state" && Key((string)site["type"])==Key(type))
                    pending+=(double?)site["size"]??0;
            return NativeConstruction.LimitRoom(w,s,type)+pending-NativeInvestment.QueuedLevels(w,s,type);
        }

        static JObject Funding(NativeWorld w,int n)
        {
            var s=w.State;
            var f=s["fiscal"] as JObject;
            var nat=s["nations"];
            var queue=new JArray();
            foreach(var q in f?["queue"] as JArray ?? new JArray())
                if((int)q["nation"]==n)
                    queue.Add(new JObject { ["state"]=w.Data["states"]["rows"][(int)q["state"]]["id"],
                        ["type"]=q["type"],["size"]=q["size"],["leg"]=q["leg"],["week"]=q["week"] });
            bool forced=At(w,f?["forced"],n)!=0;
            int weeks=new GameDate((int)s["week"]).Month%3==2?5:4;
            double cap=(int)At(w,nat["publicSpending"],n) switch {1=>1.25,2=>1.5,_=>1};
            return new JObject { ["queue"]=queue,["cap"]=f==null?0:forced?.8:cap,["forced"]=forced,
                ["room"]=f==null?0:At(w,nat["treasury"],n)-At(w,f["keep"],n)*At(w,f["spendMonth"],n)/weeks };
        }

        public static JObject Plan(NativeWorld w,int n,string type,int size=1)
        {
            var result=Funding(w,n);
            if(type!=null) CompletePlan(w,n,type,size,result,null);
            return result;
        }

        static partial void CompletePlan(NativeWorld w,int n,string type,int size,JObject plan,BuildingViews reader);
    }
}
