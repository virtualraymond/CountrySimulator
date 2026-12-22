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

        // Never mutate a queue after publication. Save exports and legacy
        // delegate runs retain the original JSON shape and occurrence order.
        internal sealed class JobQueue : List<(int Nation,string Desk,JToken Original)>
        {
            internal JArray Export()
            {
                var jobs=new JArray();
                foreach(var job in this)
                    jobs.Add(job.Original??new JObject { ["n"]=job.Nation,["desk"]=job.Desk });
                return jobs;
            }
        }

        internal static void Schedule(NativeWorld w,JArray reasons,JObject scratch,TreasuryDeskRun treasury,
            PoliticsDeskRun politicalCost,PoliticsDeskRun political,WorksDeskRun worksCost,WorksDeskRun works,AutoDeskRun auto)
        {
            var s=w.State;
            if(!(s["ai"] is JObject a)) return;
            scratch.RemoveAnnotations<HostIndex>();
            var lead=Setup(w);
            Records(w);
            var flags=w.Column<byte>(a["isAI"]);
            var nations=w.Data["nations"]["rows"];
            bool Auto(JToken flag,int i)=>flag is JArray list ? Scalar.Integer(list[i])!=0 : Value(w,flag,i)!=0;
            var plan=DeskCalendar.Build(Scalar.Integer(s["week"]),flags.Length,n=>flags[n]!=0,
                n=>Scalar.OptionalFlag(nations[n]["playable"])==false,
                n=>Auto(a["autoBudget"],n),
                n=>Auto(a["autoBuild"],n));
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
#if LEDGER_PROFILE
            long profileLookups=0, profileMisses=0, profileProcessed=0;
#endif
            var cache=new JObject[flags.Length];
            // The live desks read these settings. Keep an independent copy
            // for callers that supply their own delegates in standalone checks.
            JObject D(int n)
            {
#if LEDGER_PROFILE
                profileLookups++;
#endif
                if(cache[n]!=null)return cache[n];
#if LEDGER_PROFILE
                profileMisses++;
#endif
                var dial=(JObject)lead["dials"][Scalar.Integer(lead["index"][n])];
                return cache[n]=w.LiveAccounts ? dial : (JObject)dial.DeepClone();
            }
            var exceptions=new TradeExceptions();
            int units=0;
            var later=new JobQueue();
            var deferred=new HashSet<(int Nation,string Desk)>();
            const int limit=DeskCalendar.Plan.Limit;
            void Job(int n,string key,bool queued,JToken original=null)
            {
                if(n<0 || n>=flags.Length || flags[n]==0) return;
                if(!queued && deferred.Contains((n,key)))return;
                var d=D(n);
                int cost=key switch
                {
                    "treasury" or "central" or "trade_watch"=>1,
                    "trade_review"=>queued && later.Count>0 ? 0 : ReviewCost(w,n,d,exceptions),
                    "crisis" when queued && later.Count>0 && politicalCost==NativePoliticalAi.Cost=>0,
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
                    later.Add((n,key,original));
                    return;
                }
#if LEDGER_PROFILE
                profileProcessed++;
#endif
                units+=key switch
                {
                    "treasury"=>treasury(w,reasons,scratch,n,d,"normal"),
                    "central"=>Central(w,reasons,n,d),
                    "trade_review" or "trade_watch"=>Trade(w,reasons,scratch,n,d,key=="trade_watch",exceptions),
                    "works"=>works(w,reasons,scratch,n,d),
                    _=>political(w,reasons,scratch,n,key,d)
                };
            }
            var queue=a["deferred"];
            a["deferred"]=new JArray();
            if(queue.Annotation<JobQueue>() is JobQueue prior)
                foreach(var job in prior)Job(job.Nation,job.Desk,true,job.Original);
            else foreach(var job in queue)
                Job(Scalar.Integer(job["n"]),Scalar.Text(job["desk"]),true,job);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AiJobs, plan.Jobs.Count);
            foreach(var job in plan.Jobs)Job(job.Nation,job.Desk,false);
            foreach(int n in plan.Unclaimed)
            {
                units+=treasury(w,reasons,scratch,n,D(n),"unclaimed");
                units+=political(w,reasons,scratch,n,"crisis",D(n));
            }
            foreach(int n in plan.Budgets) units+=treasury(w,reasons,scratch,n,D(n),"auto");
            foreach(int n in plan.Works)
            {
                if(!Auto(a["autoBudget"],n)) treasury(w,reasons,scratch,n,D(n),"preview");
                auto(w,reasons,scratch,n,D(n));
            }
            scratch.RemoveAnnotations<HostIndex>();
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AiProcessed, profileProcessed);
#endif
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AiDeferred, later.Count);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AiUnits, units);
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AiDialHits, profileLookups - profileMisses);
#endif
#if LEDGER_PROFILE
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.AiDialMisses, profileMisses);
#endif
            if(w.LiveAccounts)a["deferred"].AddAnnotation(later);
            else a["deferred"]=later.Export();
            a["units"]=units;
        }
    }
}
