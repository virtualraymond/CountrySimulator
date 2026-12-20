using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        static string Pack(params double[] data)
        {
            var bytes=new byte[data.Length*8];
            Buffer.BlockCopy(data,0,bytes,0,bytes.Length);
            return Convert.ToBase64String(bytes);
        }

        static void Build(NativeWorld w,JArray reasons,int n,JObject c,JObject result)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var u=c["perUnit"];
            var place=c["place"] as JObject;
            var staff=place?["staff"] as JObject;
            int? rail=(int?)c["leg"];
            double size=1;
            if(rail is int l)
            {
                var leg=new RouteUnits(t).GetLeg(l);
                bool built=(bool?)t["legs"][l]["needsPass"]==true && At(w,w.State["legs"]["passBuilt"],l)>0;
                double factor=built?3.5:leg.Rail;
                if(factor>0 && leg.Length>0) size=leg.Length*factor;
            }
            var packet=new JObject {
                ["mode"]="build",["band"]=Band(w,n),["queued"]=Items(f["queue"]).Any(q=>(int)q["nation"]==n),
                ["sites"]=Items(w.State["sites"]).Count(x=>Government(x) && Owner(w,(int)x["state"])==n),
                ["cp"]=NativeInvestment.SiteLimit(w,n)["cp"],["rail"]=rail.HasValue,["whole"]=Flag(c["whole"]),
                ["capped"]=(double?)c["maxSize"]!=null,["staffed"]=(int?)staff?["prof"]>=0,
                ["data"]=Pack((double)result["score"],(double)result["bar"],(double)c["scale"],
                    (double)u["ret"],(double)u["hurdle"],(double?)c["maxSize"]??double.PositiveInfinity,
                    (double?)place?["room"]??double.PositiveInfinity,(double?)staff?["perCap"]??0,(double?)staff?["free"]??0,size)
            };
            var order=WorksOrders.Run(packet);
            if(order["size"]==null) return;
            var args=new JObject { ["state"]=t["states"][(int)c["state"]]["id"],["type"]=c["type"],["size"]=order["size"] };
            if(rail.HasValue) args["leg"]=t["legs"][rail.Value]["id"];
            if(NativeConstruction.Check(w,n,args)!=null || !NativeAi.Issue(w,n,"state_build",args)) return;
            BuildReason(w,reasons,n,args,new JArray(Factor("benefit_ratio",result["score"]),Factor("bar",result["bar"]),
                Factor("cost_unit",u["cost"])));
        }

        static void Nudge(NativeWorld w,JArray reasons,int n,JObject d,JArray all)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var types=new JArray();
            var ids=new Dictionary<string,int>();
            var mine=new HashSet<string>(Items(f["nudges"]).Where(x=>(int)x["nation"]==n).Select(x=>(string)x["type"]));
            var full=new HashSet<string>((f["fullSubsidy"]?[n] as JArray)?.Values<string>()??new[]{"wagonyard","railway","port"});
            int Id(string type)
            {
                if(ids.TryGetValue(type,out int i)) return i;
                ids[type]=i=types.Count;
                types.Add(new JArray(type,Weight(w,d,type),mine.Contains(type),full.Contains(type)));
                return i;
            }
            var values=new List<double>();
            foreach(var c in all)
            {
                var u=c["perUnit"];
                values.Add(Id((string)c["type"]));
                values.Add((double)u["hurdle"]); values.Add((double)u["ret"]); values.Add((double?)u["signal"]??double.NaN);
            }
            foreach(var b in w.State["buildings"])
            {
                if(!ids.TryGetValue((string)b["type"],out int id) || Flag(b["closed"]) ||
                    Owner(w,(int)b["state"])!=n || ((int?)b["ownerType"]??3)!=3) continue;
                values.Add(id); values.Add((double?)(b["acct"] as JObject)?["revenue"]??0);
            }
            var licences=new JArray();
            var seen=new HashSet<string>();
            if((w.State["ai"]["tw"] as JObject)?["floor"] is JObject floor)
                foreach(var x in Items(w.State["sites"]))
                {
                    if(!Active(x) || x["retool"] is JObject || (int?)x["owner"]!=n || ((int?)x["ownerType"]??3)!=3) continue;
                    string type=(string)x["type"];
                    if(!seen.Add(type)) continue;
                    int g=t["goods"].IndexOf((string)t.Find("buildings",type)?["output"]??"");
                    if(g>=0) licences.Add(new JArray(Id(type),At(w,floor,n*t["goods"].Count+g)));
                }
            var packet=new JObject { ["mode"]="nudge",["band"]=Band(w,n),["types"]=types,
                ["licences"]=licences,["spend"]=Spend(w,n),["count"]=all.Count,["data"]=Pack(values.ToArray()) };
            foreach(var proposal in WorksOrders.Run(packet)["proposals"])
            {
                var args=(JObject)proposal["args"];
                if((string)NativeOrders.CheckNudge(w,n,args)["code"]!=null || !NativeAi.Issue(w,n,"nudge",args)) continue;
                NativeAi.Reason(w,reasons,n,"works","nudge",new JObject {
                    ["target"]=new JObject { ["type"]="building",["id"]=args["type"] },
                    ["amount"]=proposal["amount"], ["because"]=proposal["because"] });
                break;
            }
        }

        public static int Run(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d)
        {
            if(w.State["invest"] is not JObject) return 1;
            var all=NativeInvestment.Candidates(w,reasons,scratch,n,n);
            var result=Score(w,n,d,all,NativeInvestment.InvestorHold);
            Project(w,reasons,scratch,n,"construction");
            int index=(int)result["index"];
            if(index>=0) Build(w,reasons,n,(JObject)all[index],result);
            Project(w,reasons,scratch,n,"bureaucracy");
            Project(w,reasons,scratch,n,"freight");
            Nudge(w,reasons,n,d,all);
            return (int)result["units"];
        }

        public static void FillGovernment(NativeWorld w,JArray reasons,JObject scratch,int n)
        {
            var x=w.State;
            var t=NativeData.Tables(w.Data);
            if(x["fiscal"] is not JObject || x["invest"] is not JObject || (int?)x["setup"]?["player"]!=n ||
                At(w,x["ai"]?["autoBuild"],n)==0 || (bool?)t["nations"][n]["playable"]==false || Paused(w,n)) return;
            double cash=At(w,x["nations"]["treasury"],n), spend=Spend(w,n);
            if(cash<13*spend*(double)NativeAi.Dials(w,n)["B"] || cash< -1e-9) return;
            double gap=NativePublicServices.GovernmentGap(w,n);
            if(!(gap>1e-9)) return;
            var all=NativeInvestment.Candidates(w,reasons,scratch,n,n);
            var choices=all.OfType<JObject>().Where(c=>Flag(c["whole"]) && (int?)c["leg"]==null &&
                (double)c["place"]["room"]>=1).ToList();
            while(gap>1e-9)
            {
                JObject best=null;
                foreach(var c in choices)
                    if(NativeInvestment.InvestorHold(c)==null && (best==null || (double)c["perUnit"]["ret"]>(double)best["perUnit"]["ret"]))
                        best=c;
                if(best==null) break;
                int state=(int)best["state"];
                string type=(string)best["type"];
                var place=best["place"];
                var args=new JObject { ["state"]=t["states"][state]["id"],["type"]=type,["size"]=1 };
                if(NativeConstruction.Check(w,n,args)!=null) { place["room"]=0; continue; }
                var q=new JObject { ["state"]=state,["type"]=type,["size"]=1 };
                int index=NativeConstruction.StartOrder(w,reasons,scratch,n,q,1);
                gap-=NativeServices.SitePlan(w,(JObject)x["sites"][index]);
                BuildReason(w,reasons,n,args,new JArray(Factor("expected_return",best["perUnit"]["ret"]),
                    Factor("hurdle",best["perUnit"]["hurdle"])));
                var st=place["staff"];
                double per=(double)st["perCap"], shared=Math.Max(0,per-((double)st["free"]-((double?)st["pool"]??0)));
                foreach(var c in choices)
                {
                    if((int)c["state"]!=state || (int)st["prof"]<0) continue;
                    var staff=c["place"]["staff"];
                    double pool=(double?)staff["pool"]??0;
                    if((int)staff["prof"]==(int)st["prof"]) staff["free"]=(double)staff["free"]-per;
                    else if(pool!=0) staff["free"]=(double)staff["free"]-shared;
                    if(pool!=0) staff["pool"]=pool-shared;
                }
                NativeInvestment.Reprice(best,choices,1);
                place["room"]=(double)place["room"]-1;
            }
        }
    }
}
