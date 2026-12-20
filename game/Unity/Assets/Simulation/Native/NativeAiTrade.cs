using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        static readonly string[] Counters={"ceil","below","floor","loss","banWeeks","banCool"};

        // AI enqueues orders for a later opening. Host states and building
        // locations stay fixed for the duration of this schedule.
        internal sealed class HostIndex
        {
            internal readonly List<JObject>[] Firms;
            internal readonly List<int>[] States;
            internal readonly int[] Owner,Food,Services;
            internal readonly double[] Expensive;
            internal readonly List<int>[] Positions;
            internal double[] Heads;
            internal NativeWorks.Projects Projects;
            internal ILookup<string,int> Overrides;
            internal readonly TradeDesk.Totals Sales = new TradeDesk.Totals();
            TradeDesk.Inputs trade;
            internal TradeDesk.Inputs BeginTrade(int goods)
            {
                if (trade == null)
                    return trade = new TradeDesk.Inputs {
                        Sales=Sales, Expensive=Expensive, Food=Food, Services=Services,
                        Losses=new double[goods], Home=new bool[goods], Counters=new short[Counters.Length][],
                        High=new bool[goods], Low=new bool[goods], Dear=new bool[goods], Member=new bool[goods]
                    };
                Array.Clear(trade.Losses,0,goods);
                Array.Clear(trade.Home,0,goods);
                Array.Clear(trade.High,0,goods);
                Array.Clear(trade.Low,0,goods);
                Array.Clear(trade.Dear,0,goods);
                Array.Clear(trade.Member,0,goods);
                trade.Year=null;
                return trade;
            }
            double[] ports;
            internal double[] Ports(NativeWorld world) => ports??=NativeRoutes.Ports(world);
            internal HostIndex(NativeWorld w,GameTables t)
            {
                Owner=w.Column<int>(w.State["states"]["nation"]);
                int count=t["nations"].Count, goods=t["goods"].Count;
                Positions=new List<int>[count];
                Firms=new List<JObject>[count]; States=new List<int>[count];
                for(int n=0;n<count;n++) { Positions[n]=new List<int>(); Firms[n]=new List<JObject>(); States[n]=new List<int>(); }
                for(int s=0;s<Owner.Length;s++) if((uint)Owner[s]<(uint)count) States[Owner[s]].Add(s);
                int position=0;
                foreach(JObject b in w.State["buildings"])
                {
                    int n=Owner[BuildingMetrics.StateOf(b)];
                    if((uint)n<(uint)count) { Firms[n].Add(b); Positions[n].Add(position); }
                    position++;
                }
                Food=new int[goods]; Services=new int[goods]; Expensive=new double[goods];
                for(int g=0;g<goods;g++)
                {
                    var row=t["goods"][g];
                    Food[g]=Scalar.Text(row["category"])=="staple" ? 1 : 0;
                    Services[g]=MarketOrder.ServiceSlot(t,g) ? 1 : 0;
                    Expensive[g]=1.3*(Scalar.OptionalReal(row["basePrice"]) ?? 1);
                }
            }
        }

        internal static HostIndex Hosts(NativeWorld w,JObject scratch)
        {
            var index=scratch.Annotation<HostIndex>();
            if(index==null)
            {
                index=new HostIndex(w,NativeData.Tables(w.Data));
                scratch.AddAnnotation(index);
            }
            return index;
        }

        sealed class TradeExceptions
        {
            ILookup<string,JToken> entries;
            internal IEnumerable<JToken> For(NativeWorld w,string id)
            {
                entries??=(w.State["trade"]?["exceptions"] as JArray ?? new JArray())
                    .ToLookup(e=>Scalar.Text(e["nation"]),e=>e["good"]);
                return entries[id];
            }
        }

        static int ReviewCost(NativeWorld w,int n,JObject d,TradeExceptions exceptions)
        {
            var s=w.State;
            var a=s["ai"];
            var nations=s["nations"];
            var goods=(JArray)w.Data["goods"]["rows"];
            string id=Scalar.Text(w.Data["nations"]["rows"][n]["id"]);
            int count=0;
            var except=exceptions.For(w,id).Select(e=>Scalar.Text(e)).ToHashSet();
            for(int g=0;g<goods.Count;g++)
            {
                int i=n*goods.Count+g;
                var imp=Value(w,nations["tariffImp"],i);
                var exp=Value(w,nations["tariffExp"],i);
                if(imp>1 || imp<0 || exp>1 || exp<0 || except.Contains(Scalar.Text(goods[g]["id"])) ||
                    Value(w,a["tw"]["loss"],i)>=13 || Value(w,a["tw"]["floor"],i)>=8) count++;
            }
            return Math.Max(1,Math.Min(count,Scalar.Integer(d["K"])))+(s["diplo"] is JObject?Scalar.Integer(s["dims"]["nNations"]):0)+7;
        }

        static int Trade(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d,bool watch,TradeExceptions exceptions)
        {
            var tables=NativeData.Tables(w.Data);
            var s=w.State;
            var a=s["ai"];
            var nat=s["nations"];
            var dip=s["diplo"] as JObject;
            var markets=s["markets"];
            int ng=tables["goods"].Count, nn=tables["nations"].Count, ns=tables["states"].Count;
            string id=Scalar.Text(tables["nations"][n]["id"]);
            var p=new JObject { ["watch"]=watch, ["n"]=n, ["week"]=s["week"],
                ["cancels"]=scratch["aiCancels"] ?? new JArray(), ["overrides"]=new JArray(),
                ["override"]=true, ["tariff"]=true, ["truce"]=true };
            var index=Hosts(w,scratch);
            if(s["trade"]?["overrides"] is JArray overrides)
            {
                index.Overrides??=Enumerable.Range(0,overrides.Count).ToLookup(i=>Scalar.Text(overrides[i]["nation"]));
                foreach(int i in index.Overrides[id])
                {
                    var o=(JObject)overrides[i].DeepClone();
                    o["index"]=i;
                    ((JArray)p["overrides"]).Add(o);
                }
            }
            var weights=w.Data["aiTuning"]["weights"][Scalar.Text(d["arch"])];
            var input=index.BeginTrade(ng);
            p.AddAnnotation(input);
            var recipes=scratch.Annotation<Recipes>();
            if(recipes==null) { recipes=Recipes.Shared(tables); scratch.AddAnnotation(recipes); }
            foreach(var b in index.Firms[n])
            {
                string type=BuildingMetrics.KindOf(b);
                string alias=type switch { "mill"=>"garment","plantation"=>"cottonp","ironworks"=>"steelworks","wagons"=>"wagonyard",_=>type };
                double profit=WeeklyAccount.Optional(b["acct"],WeeklyAccount.Field.Profit) ?? 0;
                bool weighted=profit<0 && (Scalar.OptionalReal(weights?[type]) ?? Scalar.OptionalReal(weights?[alias]) ?? 1)>1;
                bool closed=Scalar.OptionalFlag(b["closed"]) ?? false;
                if(!weighted && (watch || closed)) continue;
                string output=Scalar.Text(tables.Find("buildings",type)?["output"]);
                int g=-1;
                if(output!=null) g=tables["goods"].IndexOf(output);
                else if(b["method"]?.Type==JTokenType.Integer)
                {
                    var outputs=tables["methods"][Scalar.Integer(b["method"])]["outputs"] as JArray;
                    if(outputs?.Count>0 && outputs[0]["good"]!=null) g=tables["goods"].IndexOf(Scalar.Text(outputs[0]["good"]));
                }
                else
                {
                    var outputs=recipes.ForBuilding(b).Outputs;
                    if(outputs.Length>0 && !outputs[0].IsService) g=outputs[0].Index;
                }
                if(g>=0)
                {
                    if(weighted) input.Losses[g]+=-profit*52;
                    if(!closed) input.Home[g]=true;
                }
            }
            if(watch)
            {
                var food=index.Food;
                int staple=Scalar.OptionalInteger(s["households"]?["staple"]) ?? -1;
                if(!food.Contains(1))
                {
                    int g=staple>=0?staple:tables["goods"].IndexOf("grain");
                    if(g>=0) food[g]=1;
                }
                if(staple<0) staple=Array.IndexOf(food,1);
                p["lag"]=d["lag"];
                p["staple"]=staple;
                int cap=tables["states"].IndexOf(Scalar.Text(tables["nations"][n]["capital"]) ?? "");
                if(cap<0 || index.Owner[cap]!=n) cap=-1;
                input.States=index.States[n];
                input.StateLow=w.Column<short>(a["gw"]["low"]);
                input.StateOk=w.Column<short>(a["gw"]["ok"]);
                input.Fill=staple<0 ? null : w.Column(markets["hhFill"]);
                input.Unrest=s["politics"]?["unrest"]==null ? null : w.Column(s["politics"]["unrest"]);
                p["capital"]=cap<0 && input.States.Count>0 ? input.States[0] : cap;
                input.Bands=w.Column(markets["band"]);
                input.Price=w.Column<double>(markets["price"]);
                for(int k=0;k<Counters.Length;k++)
                    input.Counters[k]=w.Column<short>(a["tw"][Counters[k]]);
            }
            else
            {
                p["limit"]=d["K"];
                p["reacts"]=Scalar.OptionalFlag(d["reacts"]) ?? false;
                int law=(int)Value(w,nat["tariffLevel"],n);
                p["law"]=law;
                p["imp"]=p["exp"]=law==0?0:1;
                p["exceptions"]=new JArray(exceptions.For(w,id));
                p["aimed"]=a["aimed"];
                p["embargoes"]=a["embargoes"];
                p["output"]=new JArray(Enumerable.Range(0,nn).Select(i=>Value(w,nat["outputYear"],i)));
                p["isAI"]=Values(w,a["isAI"]);
                p["player"]=s["setup"]?["player"] ?? -1;
                p["hegemon"]=dip?["hegemon"] ?? -1;
                double par=Value(w,nat["par"],n);
                p["par"]=par==0?1:par;
                p["revenue"]=Value(w,nat["revenueYear"],n);
                p["subsidy"]=Value(w,nat["subsidyWeek"],n);
                p["band"]=Value(w,a["bandS"],n);
                if(s["trade"]?["book"]?["year"] is JObject marker)
                {
                    input.Year=w.Column<double>(marker);
                }
                var levels=new JArray();
                for(int g=0;g<ng;g++)
                {
                    int i=n*ng+g;
                    double Level(string field)=>nat[field]==null?(law==0?0:1):Value(w,nat[field],i);
                    bool Locked(string field)
                    {
                        if(nat[field]==null) return false;
                        int age=Scalar.Integer(s["week"])-(int)Value(w,nat[field],i);
                        return age>1 && age<13;
                    }
                    levels.Add(new JArray(Level("tariffImp"),Level("tariffExp"),Locked("tariffImpWk"),
                        Locked("tariffExpWk"),Value(w,a["tw"]["loss"],i),Value(w,a["tw"]["floor"],i)));
                }
                p["levels"]=levels;
                if(dip!=null)
                {
                    var famine=new bool[nn];
                    if(Scalar.OptionalFlag(s["pop"]?["on"])==true) for(int i=0;i<ns;i++)
                        if(Value(w,s["pop"]["famState"],i)>0) famine[index.Owner[i]]=true;
                    p["famine"]=new JArray(famine);
                    p["relations"]=new JArray(Enumerable.Range(0,nn).Select(m=>Value(w,dip["rel"],n*nn+m)));
                    int leader=dip["union"]==null?-1:(int)Value(w,dip["union"],n);
                    var bloc=leader<0?null:dip["blocs"].FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
                    bool Blocked(int m)=>m==n || Scalar.OptionalFlag(tables["nations"][m]["playable"])==false ||
                        Scalar.Text(tables["nations"][m]["id"])=="unclaimed" ||
                        (Scalar.OptionalInteger(bloc?["principles"]?["market_unification"])>0 && bloc["members"].Values<int>().Contains(m));
                    p["blocked"]=new JArray(Enumerable.Range(0,nn).Select(Blocked));
                    p["wars"]=new JArray(dip["wars"].Where(x=>Scalar.Integer(x["a"])==n || Scalar.Integer(x["b"])==n));
                    p["points"]=new JArray(dip["warPts"].Where(x=>Scalar.Integer(x["importer"])==n || Scalar.Integer(x["exporter"])==n));
                }
            }
            var result=TradeDesk.Run(p,tables);
            if(!watch) { a["aimed"]=result["aimed"]; a["embargoes"]=result["embargoes"]; }
            if(result["cancels"].HasValues) scratch["aiCancels"]=result["cancels"];
            foreach(var cmd in result["commands"])
                if(Issue(w,n,Scalar.Text(cmd["kind"]),(JObject)cmd["args"]) && Scalar.Text(cmd["act"])!=null)
                    Reason(w,reasons,n,"trade",Scalar.Text(cmd["act"]),(JObject)cmd["reason"]);
            return Scalar.Integer(result["units"]);
        }
    }
}
