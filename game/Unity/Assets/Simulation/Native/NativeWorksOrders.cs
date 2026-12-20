using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        static void Build(NativeWorld w,JArray reasons,int n,JObject c,JObject result)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var u=c["perUnit"];
            var place=c["place"] as JObject;
            var staff=place?["staff"] as JObject;
            int? rail=Scalar.OptionalInteger(c["leg"]);
            double size=1;
            if(rail is int l)
            {
                var leg=new RouteUnits(t).GetLeg(l);
                bool built=Scalar.OptionalFlag(t["legs"][l]["needsPass"])==true && At(w,w.State["legs"]["passBuilt"],l)>0;
                double factor=built?3.5:leg.Rail;
                if(factor>0 && leg.Length>0) size=leg.Length*factor;
            }
            var order=WorksOrders.Build(Band(w,n),Items(f["queue"]).Any(q=>Scalar.Integer(q["nation"])==n),
                Items(w.State["sites"]).Count(x=>Government(x) && Owner(w,Scalar.Integer(x["state"]))==n),
                Scalar.Real(NativeInvestment.SiteLimit(w,n)["cp"]),rail.HasValue,Flag(c["whole"]),
                Scalar.OptionalReal(c["maxSize"])!=null,Scalar.OptionalInteger(staff?["prof"])>=0,
                Scalar.Real(result["score"]),Scalar.Real(result["bar"]),Scalar.Real(c["scale"]),
                Scalar.Real(u["ret"]),Scalar.Real(u["hurdle"]),Scalar.OptionalReal(c["maxSize"])??double.PositiveInfinity,
                Scalar.OptionalReal(place?["room"])??double.PositiveInfinity,Scalar.OptionalReal(staff?["perCap"])??0,Scalar.OptionalReal(staff?["free"])??0,size);
            if(!order.Size.HasValue) return;
            var args=new JObject { ["state"]=t["states"][Scalar.Integer(c["state"])]["id"],["type"]=c["type"],["size"]=order.Size.Value };
            if(rail.HasValue) args["leg"]=t["legs"][rail.Value]["id"];
            if(NativeConstruction.Check(w,n,args)!=null || !NativeAi.Issue(w,n,"state_build",args)) return;
            BuildReason(w,reasons,n,args,new JArray(Factor("benefit_ratio",result["score"]),Factor("bar",result["bar"]),
                Factor("cost_unit",u["cost"])));
        }

        static void Nudge(NativeWorld w,JArray reasons,int n,JObject d,JArray all,JObject scratch)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var types=new List<WorksOrders.Industry>();
            var ids=new Dictionary<string,int>();
            var mine=new HashSet<string>(Items(f["nudges"]).Where(x=>Scalar.Integer(x["nation"])==n).Select(x=>Scalar.Text(x["type"])));
            var full=new HashSet<string>((f["fullSubsidy"]?[n] as JArray)?.Values<string>()??new[]{"wagonyard","railway","port"});
            int Id(string type)
            {
                if(ids.TryGetValue(type,out int i)) return i;
                ids[type]=i=types.Count;
                types.Add(new WorksOrders.Industry { Name=type,Weight=Weight(w,d,type),Active=mine.Contains(type),Full=full.Contains(type) });
                return i;
            }
            var candidates=new WorksOrders.Candidate[all.Count];
            int next=0;
            foreach(var c in all)
            {
                var u=c["perUnit"];
                candidates[next++]=new WorksOrders.Candidate { Type=Id(Scalar.Text(c["type"])),Hurdle=Scalar.Real(u["hurdle"]),
                    Return=Scalar.Real(u["ret"]),Signal=Scalar.OptionalReal(u["signal"])??double.NaN };
            }
            foreach(var b in NativeAi.Hosts(w,scratch).Firms[n])
            {
                if(!ids.TryGetValue(Scalar.Text(b["type"]),out int id) || Flag(b["closed"]) ||
                    Owner(w,Scalar.Integer(b["state"]))!=n || (Scalar.OptionalInteger(b["ownerType"])??3)!=3) continue;
                var type=types[id];
                type.Revenue+=Math.Max(0,WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Revenue)??0);
                types[id]=type;
            }
            var licences=new List<(int,double)>();
            var seen=new HashSet<string>();
            if((w.State["ai"]["tw"] as JObject)?["floor"] is JObject floor)
                foreach(var x in Items(w.State["sites"]))
                {
                    if(!Active(x) || x["retool"] is JObject || Scalar.OptionalInteger(x["owner"])!=n || (Scalar.OptionalInteger(x["ownerType"])??3)!=3) continue;
                    string type=Scalar.Text(x["type"]);
                    if(!seen.Add(type)) continue;
                    int g=t["goods"].IndexOf(Scalar.Text(t.Find("buildings",type)?["output"])??"");
                    if(g>=0) licences.Add((Id(type),At(w,floor,n*t["goods"].Count+g)));
                }
            foreach(var proposal in WorksOrders.Nudge(Band(w,n),Spend(w,n),types,candidates,licences))
            {
                var args=WorksOrderWire.Arguments(proposal);
                if(Scalar.Text(NativeOrders.CheckNudge(w,n,args)["code"])!=null || !NativeAi.Issue(w,n,"nudge",args)) continue;
                NativeAi.Reason(w,reasons,n,"works","nudge",new JObject {
                    ["target"]=new JObject { ["type"]="building",["id"]=args["type"] },
                    ["amount"]=proposal.Subsidy ? .05 : -.05, ["because"]=WorksOrderWire.Factors(proposal) });
                break;
            }
        }

        public static int Run(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d)
        {
            if(w.State["invest"] is not JObject) return 1;
            var all=NativeInvestment.Candidates(w,reasons,scratch,n,n);
            var result=Score(w,n,d,all,NativeInvestment.InvestorHold,NativeAi.Hosts(w,scratch).States[n].ToArray());
            Project(w,reasons,scratch,n,"construction");
            int index=Scalar.Integer(result["index"]);
            if(index>=0) Build(w,reasons,n,(JObject)all[index],result);
            Project(w,reasons,scratch,n,"bureaucracy");
            Project(w,reasons,scratch,n,"freight");
            Nudge(w,reasons,n,d,all,scratch);
            return Scalar.Integer(result["units"]);
        }

        public static void FillGovernment(NativeWorld w,JArray reasons,JObject scratch,int n)
        {
            var x=w.State;
            var t=NativeData.Tables(w.Data);
            if(x["fiscal"] is not JObject || x["invest"] is not JObject || Scalar.OptionalInteger(x["setup"]?["player"])!=n ||
                At(w,x["ai"]?["autoBuild"],n)==0 || Scalar.OptionalFlag(t["nations"][n]["playable"])==false || Paused(w,n)) return;
            double cash=At(w,x["nations"]["treasury"],n), spend=Spend(w,n);
            if(cash<13*spend*Scalar.Real(NativeAi.Dials(w,n)["B"]) || cash< -1e-9) return;
            double gap=NativePublicServices.GovernmentGap(w,n);
            if(!(gap>1e-9)) return;
            var all=NativeInvestment.Candidates(w,reasons,scratch,n,n);
            var choices=all.OfType<JObject>().Where(c=>Flag(c["whole"]) && Scalar.OptionalInteger(c["leg"])==null &&
                Scalar.Real(c["place"]["room"])>=1).ToList();
            while(gap>1e-9)
            {
                JObject best=null;
                foreach(var c in choices)
                    if(NativeInvestment.InvestorHold(c)==null && (best==null || Scalar.Real(c["perUnit"]["ret"])>Scalar.Real(best["perUnit"]["ret"])))
                        best=c;
                if(best==null) break;
                int state=Scalar.Integer(best["state"]);
                string type=Scalar.Text(best["type"]);
                var place=best["place"];
                var args=new JObject { ["state"]=t["states"][state]["id"],["type"]=type,["size"]=1 };
                if(NativeConstruction.Check(w,n,args)!=null) { place["room"]=0; continue; }
                var q=new JObject { ["state"]=state,["type"]=type,["size"]=1 };
                int index=NativeConstruction.StartOrder(w,reasons,scratch,n,q,1);
                gap-=NativeServices.SitePlan(w,(JObject)x["sites"][index]);
                BuildReason(w,reasons,n,args,new JArray(Factor("expected_return",best["perUnit"]["ret"]),
                    Factor("hurdle",best["perUnit"]["hurdle"])));
                var st=place["staff"];
                double per=Scalar.Real(st["perCap"]), shared=Math.Max(0,per-(Scalar.Real(st["free"])-(Scalar.OptionalReal(st["pool"])??0)));
                foreach(var c in choices)
                {
                    if(Scalar.Integer(c["state"])!=state || Scalar.Integer(st["prof"])<0) continue;
                    var staff=c["place"]["staff"];
                    double pool=Scalar.OptionalReal(staff["pool"])??0;
                    if(Scalar.Integer(staff["prof"])==Scalar.Integer(st["prof"])) staff["free"]=Scalar.Real(staff["free"])-per;
                    else if(pool!=0) staff["free"]=Scalar.Real(staff["free"])-shared;
                    if(pool!=0) staff["pool"]=pool-shared;
                }
                NativeInvestment.Reprice(best,choices,1);
                place["room"]=Scalar.Real(place["room"])-1;
            }
        }
    }
}
