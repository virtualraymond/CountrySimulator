using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeWorks
    {
        static void Build(NativeWorld w,JArray reasons,JObject scratch,int n,NativeInvestment.Bid c,JObject result)
        {
            if(w.State["fiscal"] is not JObject f) return;
            var t=NativeData.Tables(w.Data);
            var project=c.Project;
            var staff=c.Staff;
            int? rail=c.Leg;
            double size=1;
            if(rail is int l)
            {
                var leg=RouteUnits.For(t).GetLeg(l);
                bool built=Scalar.OptionalFlag(t["legs"][l]["needsPass"])==true && At(w,w.State["legs"]["passBuilt"],l)>0;
                double factor=built?3.5:leg.Rail;
                if(factor>0 && leg.Length>0) size=leg.Length*factor;
            }
            var projects=NativeAi.Hosts(w,scratch).Projects??=new Projects(w);
            projects.Observe(w);
            var order=WorksOrders.Build(Band(w,n),projects.Count(n)>0,projects.Started(n),
                NativeInvestment.CapacityFor(w,n).Points,rail.HasValue,project.Whole,
                project.Max.HasValue,staff.Profession>=0,
                Scalar.Real(result["score"]),Scalar.Real(result["bar"]),project.Scale,
                c.Return,c.Hurdle,project.Max??double.PositiveInfinity,project.Room??double.PositiveInfinity,
                staff.Profession>=0?staff.PerCap:0,staff.Free,size);
            if(!order.Size.HasValue) return;
            var args=new JObject { ["state"]=t["states"][c.State]["id"],["type"]=c.Type,["size"]=order.Size.Value };
            if(rail.HasValue) args["leg"]=t["legs"][rail.Value]["id"];
            if(NativeConstruction.Check(w,n,args)!=null || !NativeAi.Issue(w,n,"state_build",args)) return;
            BuildReason(w,reasons,n,args,new JArray(Factor("benefit_ratio",result["score"]),Factor("bar",result["bar"]),
                Factor("cost_unit",project.Cost)));
        }

        static void Nudge(NativeWorld w,JArray reasons,int n,JObject d,List<NativeInvestment.Bid> all,JObject scratch)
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
                candidates[next++]=new WorksOrders.Candidate { Type=Id(c.Type),Hurdle=c.Hurdle,
                    Return=c.Return,Signal=c.Signal };
            }
            foreach(var b in NativeAi.Hosts(w,scratch).Firms[n])
            {
                if(!ids.TryGetValue(BuildingMetrics.KindOf(b),out int id) || Flag(b["closed"]) ||
                    Owner(w,BuildingMetrics.StateOf(b))!=n || (Scalar.OptionalInteger(b["ownerType"])??3)!=3) continue;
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
            var all=NativeInvestment.WorksBids(w,reasons,scratch,n);
            var result=Score(w,n,d,all,NativeAi.Hosts(w,scratch).States[n].ToArray());
            Project(w,reasons,scratch,n,"construction");
            int index=Scalar.Integer(result["index"]);
            if(index>=0) Build(w,reasons,scratch,n,all[index],result);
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
                At(w,x["ai"]?["autoBuild"],n)!=1 || Scalar.OptionalFlag(t["nations"][n]["playable"])==false || Paused(w,n)) return;
            double cash=At(w,x["nations"]["treasury"],n), spend=Spend(w,n);
            if(cash<13*spend*Scalar.Real(NativeAi.Dials(w,n)["B"]) || cash< -1e-9) return;
            double gap=NativePublicServices.GovernmentGap(w,n);
            if(!(gap>1e-9)) return;
            var choices=NativeInvestment.WorksBids(w,reasons,scratch,n,true);
            choices.RemoveAll(b=>!b.Project.Whole || b.Leg.HasValue || !(b.Project.Room>=1));
            NativeInvestment.Repricing dependencies=null;
            if(choices.Count>=128)
            {
                dependencies=new NativeInvestment.Repricing();
                for(int i=0;i<choices.Count;i++)dependencies.Add(choices[i],i);
            }
            var local=choices.ToLookup(c=>c.State);
            while(gap>1e-9)
            {
                NativeInvestment.Bid best=null;
                foreach(var c in choices)
                    if(NativeInvestment.Eligible(c) && (best==null || c.Return>best.Return))best=c;
                if(best==null)break;
                int state=best.State;
                string type=best.Type;
                var args=new JObject { ["state"]=t["states"][state]["id"],["type"]=type,["size"]=1 };
                if(NativeConstruction.Check(w,n,args)!=null) { best.Project.Room=0; continue; }
                var q=new JObject { ["state"]=state,["type"]=type,["size"]=1 };
                int index=NativeConstruction.StartOrder(w,reasons,scratch,n,q,1);
                gap-=NativeServices.SitePlan(w,(JObject)x["sites"][index]);
                BuildReason(w,reasons,n,args,new JArray(Factor("expected_return",best.Return),
                    Factor("hurdle",best.Hurdle)));
                var st=best.Staff;
                double shared=Math.Max(0,st.PerCap-(st.Free-st.Pool));
                if(st.Profession>=0)
                    foreach(var c in local[state])
                    {
                        if(c.Staff.Profession==st.Profession)c.Staff.Free-=st.PerCap;
                        else if(c.Staff.Pool!=0)c.Staff.Free-=shared;
                        if(c.Staff.Pool!=0)c.Staff.Pool-=shared;
                    }
                if(best.Book!=null)
                {
                    best.Book.Add(state,type,1);
                    var positions=dependencies?.Positions(best,0,choices.Count);
                    if(positions!=null)foreach(int i in positions)choices[i].Update(choices[i].Report);
                    else foreach(var c in choices)
                    {
                        if(c.Book==best.Book && c.Keys.Overlaps(best.Keys))c.Update(c.Report);
                    }
                }
                best.Project.Room-=1;
            }
        }
    }
}
