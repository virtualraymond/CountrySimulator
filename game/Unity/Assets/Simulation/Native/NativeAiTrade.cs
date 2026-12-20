using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeAi
    {
        static readonly string[] Counters={"ceil","below","floor","loss","banWeeks","banCool"};

        static int ReviewCost(NativeWorld w,int n,JObject d)
        {
            var s=w.State;
            var a=s["ai"];
            var nations=s["nations"];
            var goods=(JArray)w.Data["goods"]["rows"];
            string id=(string)w.Data["nations"]["rows"][n]["id"];
            int count=0;
            var except=(s["trade"]?["exceptions"] as JArray ?? new JArray())
                .Where(e=>(string)e["nation"]==id).Select(e=>(string)e["good"]).ToHashSet();
            for(int g=0;g<goods.Count;g++)
            {
                int i=n*goods.Count+g;
                var imp=Value(w,nations["tariffImp"],i);
                var exp=Value(w,nations["tariffExp"],i);
                if(imp>1 || imp<0 || exp>1 || exp<0 || except.Contains((string)goods[g]["id"]) ||
                    Value(w,a["tw"]["loss"],i)>=13 || Value(w,a["tw"]["floor"],i)>=8) count++;
            }
            return Math.Max(1,Math.Min(count,(int)d["K"]))+(s["diplo"] is JObject?(int)s["dims"]["nNations"]:0)+7;
        }

        static int Trade(NativeWorld w,JArray reasons,JObject scratch,int n,JObject d,bool watch)
        {
            var tables=NativeData.Tables(w.Data);
            var s=w.State;
            var a=s["ai"];
            var nat=s["nations"];
            var dip=s["diplo"] as JObject;
            var markets=s["markets"];
            int ng=tables["goods"].Count, nn=tables["nations"].Count, ns=tables["states"].Count;
            string id=(string)tables["nations"][n]["id"];
            var p=new JObject { ["watch"]=watch, ["n"]=n, ["week"]=s["week"],
                ["cancels"]=scratch["aiCancels"] ?? new JArray(), ["overrides"]=new JArray(),
                ["firms"]=new JArray(), ["override"]=true, ["tariff"]=true, ["truce"]=true };
            if(s["trade"]?["overrides"] is JArray overrides)
                for(int i=0;i<overrides.Count;i++) if((string)overrides[i]["nation"]==id)
                {
                    var o=(JObject)overrides[i].DeepClone();
                    o["index"]=i;
                    ((JArray)p["overrides"]).Add(o);
                }
            var weights=w.Data["aiTuning"]["weights"][(string)d["arch"]];
            int Owner(int i)=>(int)Value(w,s["states"]["nation"],i);
            var recipes=scratch.Annotation<Recipes>();
            if(recipes==null) { recipes=new Recipes(tables); scratch.AddAnnotation(recipes); }
            foreach(JObject b in s["buildings"])
            {
                if(Owner((int)b["state"])!=n) continue;
                string type=(string)b["type"];
                string alias=type switch { "mill"=>"garment","plantation"=>"cottonp","ironworks"=>"steelworks","wagons"=>"wagonyard",_=>type };
                double profit=(double?)(b["acct"] as JObject)?["profit"] ?? 0;
                bool weighted=profit<0 && ((double?)weights?[type] ?? (double?)weights?[alias] ?? 1)>1;
                bool closed=(bool?)b["closed"] ?? false;
                if(!weighted && (watch || closed)) continue;
                string output=(string)tables.Find("buildings",type)?["output"];
                int g=-1;
                if(output!=null) g=tables["goods"].IndexOf(output);
                else if(b["method"]?.Type==JTokenType.Integer)
                {
                    var outputs=tables["methods"][(int)b["method"]]["outputs"] as JArray;
                    if(outputs?.Count>0 && outputs[0]["good"]!=null) g=tables["goods"].IndexOf((string)outputs[0]["good"]);
                }
                else
                {
                    var outputs=recipes.ForBuilding(b).Outputs;
                    if(outputs.Length>0 && !outputs[0].IsService) g=outputs[0].Index;
                }
                if(g>=0) ((JArray)p["firms"]).Add(new JArray(g,weighted?profit:0,!closed));
            }
            using var bytes=new MemoryStream();
            using var writer=new BinaryWriter(bytes);
            if(watch)
            {
                var food=Enumerable.Range(0,ng).Select(g=>(string)tables["goods"][g]["category"]=="staple"?1:0).ToArray();
                int staple=(int?)s["households"]?["staple"] ?? -1;
                if(!food.Contains(1))
                {
                    int g=staple>=0?staple:tables["goods"].IndexOf("grain");
                    if(g>=0) food[g]=1;
                }
                if(staple<0) staple=Array.IndexOf(food,1);
                p["food"]=new JArray(food);
                p["services"]=new JArray(Enumerable.Range(0,ng).Select(g=>MarketOrder.ServiceSlot(tables,g)?1:0));
                p["lag"]=d["lag"];
                p["staple"]=staple;
                int cap=tables["states"].IndexOf((string)tables["nations"][n]["capital"] ?? "");
                if(cap<0 || Owner(cap)!=n) cap=-1;
                var states=new JArray();
                for(int i=0;i<ns;i++) if(Owner(i)==n)
                {
                    if(cap<0) cap=i;
                    states.Add(new JArray(i,Value(w,a["gw"]["low"],i),Value(w,a["gw"]["ok"],i),
                        staple<0?0:Value(w,markets["hhFill"],i*ng+staple),
                        s["politics"]?["unrest"]==null ? (double?)null : Value(w,s["politics"]["unrest"],i)));
                    for(int g=0;g<ng;g++)
                    {
                        writer.Write((sbyte)Value(w,markets["band"],i*ng+g));
                        writer.Write(Value(w,markets["price"],i*ng+g));
                    }
                }
                p["capital"]=cap;
                p["states"]=states;
                p["cells"]=Convert.ToBase64String(bytes.ToArray());
                p["counters"]=new JArray(Counters.Select(k=>new JArray(w.Column<short>(a["tw"][k]).Skip(n*ng).Take(ng))));
            }
            else
            {
                p["limit"]=d["K"];
                p["reacts"]=(bool?)d["reacts"] ?? false;
                int law=(int)Value(w,nat["tariffLevel"],n);
                p["law"]=law;
                p["imp"]=p["exp"]=law==0?0:1;
                p["exceptions"]=new JArray((s["trade"]?["exceptions"] as JArray ?? new JArray())
                    .Where(e=>(string)e["nation"]==id).Select(e=>e["good"]));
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
                    var year=w.Column<double>(marker);
                    for(int i=0;i<year.Length;i++) if(year[i]!=0) { writer.Write(i); writer.Write(year[i]); }
                }
                p["year"]=Convert.ToBase64String(bytes.ToArray());
                var levels=new JArray();
                for(int g=0;g<ng;g++)
                {
                    int i=n*ng+g;
                    double Level(string field)=>nat[field]==null?(law==0?0:1):Value(w,nat[field],i);
                    bool Locked(string field)
                    {
                        if(nat[field]==null) return false;
                        int age=(int)s["week"]-(int)Value(w,nat[field],i);
                        return age>1 && age<13;
                    }
                    levels.Add(new JArray(Level("tariffImp"),Level("tariffExp"),Locked("tariffImpWk"),
                        Locked("tariffExpWk"),Value(w,a["tw"]["loss"],i),Value(w,a["tw"]["floor"],i)));
                }
                p["levels"]=levels;
                if(dip!=null)
                {
                    var famine=new bool[nn];
                    if((bool?)s["pop"]?["on"]==true) for(int i=0;i<ns;i++)
                        if(Value(w,s["pop"]["famState"],i)>0) famine[Owner(i)]=true;
                    p["famine"]=new JArray(famine);
                    p["relations"]=new JArray(Enumerable.Range(0,nn).Select(m=>Value(w,dip["rel"],n*nn+m)));
                    int leader=dip["union"]==null?-1:(int)Value(w,dip["union"],n);
                    var bloc=leader<0?null:dip["blocs"].FirstOrDefault(b=>(int)b["leader"]==leader);
                    bool Blocked(int m)=>m==n || (bool?)tables["nations"][m]["playable"]==false ||
                        (string)tables["nations"][m]["id"]=="unclaimed" ||
                        ((int?)bloc?["principles"]?["market_unification"]>0 && bloc["members"].Values<int>().Contains(m));
                    p["blocked"]=new JArray(Enumerable.Range(0,nn).Select(Blocked));
                    p["wars"]=new JArray(dip["wars"].Where(x=>(int)x["a"]==n || (int)x["b"]==n));
                    p["points"]=new JArray(dip["warPts"].Where(x=>(int)x["importer"]==n || (int)x["exporter"]==n));
                }
            }
            var result=TradeDesk.Run(p,tables);
            if(watch)
            {
                for(int i=0;i<Counters.Length;i++)
                {
                    var column=w.Column<short>(a["tw"][Counters[i]]);
                    for(int g=0;g<ng;g++) column[n*ng+g]=(short)result["counters"][i][g];
                }
                foreach(var row in result["states"])
                {
                    w.Column<short>(a["gw"]["low"])[(int)row[0]]=(short)row[1];
                    w.Column<short>(a["gw"]["ok"])[(int)row[0]]=(short)row[2];
                }
            }
            else { a["aimed"]=result["aimed"]; a["embargoes"]=result["embargoes"]; }
            if(result["cancels"].HasValues) scratch["aiCancels"]=result["cancels"];
            foreach(var cmd in result["commands"])
                if(Issue(w,n,(string)cmd["kind"],(JObject)cmd["args"]) && (string)cmd["act"]!=null)
                    Reason(w,reasons,n,"trade",(string)cmd["act"],(JObject)cmd["reason"]);
            return (int)result["units"];
        }
    }
}
