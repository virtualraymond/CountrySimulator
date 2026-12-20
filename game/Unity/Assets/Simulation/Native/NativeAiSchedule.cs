using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        public delegate int TreasuryDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d,string mode);
        public delegate int PoliticsDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,string desk,JObject d);
        public delegate int WorksDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d);
        public delegate void AutoDeskRun(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d);

        internal static void Schedule(NativeWorld w,JArray reasons,JObject scratch,TreasuryDeskRun treasury,
            PoliticsDeskRun politicalCost,PoliticsDeskRun political,WorksDeskRun worksCost,WorksDeskRun works,AutoDeskRun auto)
        {
            var s=w.State;
            if(!(s["ai"] is JObject a)) return;
            scratch.RemoveAnnotations<HostIndex>();
            var lead=Setup(w);
            Records(w);
            var flags=w.Column<byte>(a["isAI"]);
            JArray Flags(string key)=>Values(w,a[key]) ?? new JArray(new int[flags.Length]);
            var plan=DeskCalendar.Run(new JObject { ["week"]=s["week"], ["ai"]=Flags("isAI"),
                ["budget"]=Flags("autoBudget"), ["build"]=Flags("autoBuild"),
                ["unclaimed"]=new JArray(w.Data["nations"]["rows"].Select(row=>Scalar.OptionalFlag(row["playable"])==false)) });
            foreach(var change in lead["changes"])
            {
                int n=Scalar.Integer(change["n"]);
                w.Column<sbyte>(a["leadPrev"])[n]=w.Column<sbyte>(a["lead"])[n];
                w.Column<sbyte>(a["lead"])[n]=unchecked((sbyte)Scalar.Integer(change["group"]));
                w.Column<int>(a["leadSince"])[n]=Scalar.Integer(s["week"]);
                var alert=new JObject { ["week"]=s["week"] };
                foreach(var field in ((JObject)change["alert"]).Properties()) alert.Add(field.Name,field.Value);
                ((JArray)s["alerts"]).Add(alert);
            }
            var cache=new JObject[flags.Length];
            // The live desks read these settings. Keep an independent copy
            // for callers that supply their own delegates in standalone checks.
            JObject D(int n)
            {
                if(cache[n]!=null)return cache[n];
                var dial=(JObject)lead["dials"][Scalar.Integer(lead["index"][n])];
                return cache[n]=w.LiveAccounts ? dial : (JObject)dial.DeepClone();
            }
            int units=0;
            var later=new JArray();
            var deferred=new HashSet<(int Nation,string Desk)>();
            int limit=Scalar.Integer(plan["limit"]);
            void Job(JToken job,bool queued)
            {
                int n=Scalar.Integer(job["n"]);
                string key=Scalar.Text(job["desk"]);
                if(n<0 || n>=flags.Length || flags[n]==0) return;
                if(!queued && deferred.Contains((n,key)))return;
                var d=D(n);
                int cost=key switch
                {
                    "treasury" or "central" or "trade_watch"=>1,
                    "trade_review"=>ReviewCost(w,n,d),
                    "works"=>worksCost(w,reasons,scratch,n,d),
                    "crisis" or "cabinet" or "blocs" or "movements" or "nationalize"=>politicalCost(w,reasons,scratch,n,key,d),
                    _=>-1
                };
                if(cost<0) return;
                if((queued && later.Count>0) || units+cost>limit)
                {
                    // Preserve every queued occurrence and its original order.
                    // Only new calendar jobs are checked against the index.
                    deferred.Add((n,key));
                    later.Add(job);
                    return;
                }
                units+=key switch
                {
                    "treasury"=>treasury(w,reasons,scratch,n,d,"normal"),
                    "central"=>Central(w,reasons,n,d),
                    "trade_review" or "trade_watch"=>Trade(w,reasons,scratch,n,d,key=="trade_watch"),
                    "works"=>works(w,reasons,scratch,n,d),
                    _=>political(w,reasons,scratch,n,key,d)
                };
            }
            var queue=a["deferred"];
            a["deferred"]=new JArray();
            foreach(var job in queue) Job(job,true);
            foreach(var job in plan["jobs"]) Job(job,false);
            foreach(int n in plan["unclaimed"].Values<int>())
            {
                units+=treasury(w,reasons,scratch,n,D(n),"unclaimed");
                units+=political(w,reasons,scratch,n,"crisis",D(n));
            }
            foreach(int n in plan["budgets"].Values<int>()) units+=treasury(w,reasons,scratch,n,D(n),"auto");
            foreach(int n in plan["works"].Values<int>())
            {
                if(Value(w,a["autoBudget"],n)==0) treasury(w,reasons,scratch,n,D(n),"preview");
                auto(w,reasons,scratch,n,D(n));
            }
            scratch.RemoveAnnotations<HostIndex>();
            a["deferred"]=later;
            a["units"]=units;
        }
    }
}
