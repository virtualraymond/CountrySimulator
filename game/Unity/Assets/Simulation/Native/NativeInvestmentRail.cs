using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        // Owner planning only appends sites. Accumulate new contributions
        // in site order, recalculating if the conversion changes.
        internal sealed class RailPipeline
        {
            sealed class Line
            {
                internal readonly List<double> Sizes=new();
                internal double Length,Capacity,Value;
                internal int Applied;
            }
            readonly Dictionary<int,Line> lines=new();
            internal void Add(int leg,double size)
            {
                if(!lines.TryGetValue(leg,out var line))lines.Add(leg,line=new Line());
                line.Sizes.Add(size);
            }
            internal double Project(int leg,double length,double capacity)
            {
                if(!lines.TryGetValue(leg,out var line))return 0;
                if(line.Length!=length || line.Capacity!=capacity)
                {
                    line.Length=length;
                    line.Capacity=capacity;
                    line.Value=0;
                    line.Applied=0;
                }
                while(line.Applied<line.Sizes.Count)
                    line.Value+=line.Sizes[line.Applied++]/length*capacity;
                return line.Value;
            }
        }

        static bool RailCandidates(NativeWorld w,GameTables t,Recipes recipes,int s,int? host,JObject row,Recipe r,
            double conf,double need,double cost,double signal,double duration,List<Bid> output,ForecastBook book,bool report,bool deferred,ref double[] railCapacity)
        {
            int service=recipes.ServiceIndex("railfreight");
            var basic=recipes.ForType("railway");
            double capacity=(basic.Outputs.FirstOrDefault(a=>a.IsService && a.Index==service)?.PerCapacity??0)/.0125;
            if(!(capacity>0)) return false;
            var legs=w.State["legs"]; var graph=Markets(w).Units;
            var current=railCapacity??=NativeRoutes.Book(w).RailCapacity;
            double margin=Margin(w,recipes,s,r,1),revenue=0;
            foreach(var a in r.Outputs) revenue+=Output(w,s,r,a)*ItemPrice(w,s,a);
            var rail=CurrentSites(w)?.Rail;
            foreach(int l in graph.Connected(s))
            {
                var edge=graph.GetLeg(l);
                if(At(w,legs["closed"],l)!=0) continue;
                double terrain=At(w,legs["passBuilt"],l)>0 && Yes(t["legs"][l]["needsPass"])?3.5:edge.Rail;
                double size=edge.Length*terrain;
                if(!(size>0)) continue;
                double pipeline=rail?.Project(l,size,capacity)??0;
                if(rail==null)foreach(var site in w.State["sites"] as JArray??new JArray())
                    if(Live(site) && Scalar.Text(site["type"])=="railway" && Scalar.OptionalInteger(site["leg"])==l)
                        pipeline+=Scalar.Real(site["size"])/size*capacity;
                double gap=Col(w,legs["want"])[l]-current[l]-pipeline;
                if(!(gap>0)) continue;
                double f=Math.Min(1,gap/capacity);
                double exp=52*f*margin*conf;
                var bid=new Bid { ScanOrder=output.Count,
                    Display=deferred?new NativeInvestmentAudit.Entry():null,
                    State=s,Host=host,Type="railway",Signal=signal,Leg=l,End=edge.From==s?0:1,
                    Staff=(-1,0,double.PositiveInfinity,0),Hurdle=need,Return=exp/(cost*(1+need*duration)),
                    Project=new PrivateQuotes.Project { Cost=cost,Exp=exp,Time=duration,Employment=1,
                        Max=size*gap/capacity,Scale=size*Math.Max(1,gap/capacity) }
                };
                if(report) bid.Report=new JObject { ["state"]=s, ["type"]="railway", ["leg"]=l, ["end"]=edge.From==s?0:1,
                    ["maxSize"]=size*gap/capacity, ["perUnit"]=new JObject { ["exp"]=exp, ["cost"]=cost,
                    ["ret"]=exp/(cost*(1+need*duration)), ["raw"]=exp/cost, ["rev"]=f*revenue, ["bal"]=f*margin, ["signal"]=signal,
                    ["T"]=duration, ["coming"]=0, ["trend"]=0, ["hurdle"]=need }, ["scale"]=size*Math.Max(1,gap/capacity),
                    ["place"]=new JObject { ["newLine"]=false, ["imports"]=true, ["buys"]=0, ["makes"]=0,
                    ["staff"]=new JObject { ["prof"]=-1, ["perCap"]=0, ["free"]=double.PositiveInfinity } } };
                if(report && host.HasValue) bid.Report["host"]=host.Value;
                if(book!=null) bid.Priority=Priority(book,s,Crew(row),r,exp,f,bid.Report,bid.Display);
                output.Add(bid);
            }
            return true;
        }
    }
}
