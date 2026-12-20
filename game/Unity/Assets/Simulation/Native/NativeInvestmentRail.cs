using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static bool RailCandidates(NativeWorld w,GameTables t,Recipes recipes,int s,JObject row,Recipe r,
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
            for(int l=0;l<t["legs"].Count;l++)
            {
                var edge=graph.GetLeg(l);
                if((edge.From!=s && edge.To!=s) || At(w,legs["closed"],l)!=0) continue;
                double terrain=At(w,legs["passBuilt"],l)>0 && Yes(t["legs"][l]["needsPass"])?3.5:edge.Rail;
                double size=edge.Length*terrain;
                if(!(size>0)) continue;
                double pipeline=0;
                foreach(var site in w.State["sites"] as JArray??new JArray())
                    if(Live(site) && Scalar.Text(site["type"])=="railway" && Scalar.OptionalInteger(site["leg"])==l)
                        pipeline+=Scalar.Real(site["size"])/size*capacity;
                double gap=Col(w,legs["want"])[l]-current[l]-pipeline;
                if(!(gap>0)) continue;
                double f=Math.Min(1,gap/capacity);
                double exp=52*f*margin*conf;
                var bid=new Bid {
                    Display=deferred?new NativeInvestmentAudit.Entry():null,
                    State=s,Type="railway",Signal=signal,Leg=l,End=edge.From==s?0:1,
                    Staff=(-1,0,double.PositiveInfinity,0),Hurdle=need,Return=exp/(cost*(1+need*duration)),
                    Project=new PrivateQuotes.Project { Cost=cost,Exp=exp,Time=duration,Employment=1,
                        Max=size*gap/capacity,Scale=size*Math.Max(1,gap/capacity) }
                };
                if(report) bid.Report=JObject.FromObject(new {
                    state=s,type="railway",leg=l,end=edge.From==s?0:1,maxSize=size*gap/capacity,
                    perUnit=new {exp,cost,ret=exp/(cost*(1+need*duration)),raw=exp/cost,rev=f*revenue,
                        bal=f*margin,signal,T=duration,coming=0,trend=0,hurdle=need},
                    scale=size*Math.Max(1,gap/capacity),
                    place=new {newLine=false,imports=true,buys=0,makes=0,staff=new {prof=-1,perCap=0,free=double.PositiveInfinity}}
                });
                if(book!=null) bid.Priority=Priority(w,book,s,row,r,exp,f,bid.Report,bid.Display);
                output.Add(bid);
            }
            return true;
        }
    }
}
