using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeInvestment
    {
        static int Nation(NativeWorld w,int s) => w.Column<int>(w.State["states"]["nation"])[s];
        static int At(NativeWorld w,JToken token,int i,int fallback=0) =>
            token is JObject ? w.Column(token) switch {
                int[] a=>a[i], byte[] a=>a[i], sbyte[] a=>a[i], short[] a=>a[i],
                ushort[] a=>a[i], double[] a=>Convert.ToInt32(a[i]),
                var other=>NativeWorld.IntegerAt(other, i)
            } : fallback;
        static bool Knows(NativeWorld w,int n,string id)
        {
            var t=NativeData.Tables(w.Data);
            if(!t.Has("techs")) return false;
            int i=t["techs"].IndexOf(id);
            return i>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+i)==1;
        }
        static double Scale(NativeWorld w,JToken b) => Scale(w,b,(double?)b["levels"]??0);
        static double Scale(NativeWorld w,JToken b,double levels)
        {
            if(levels<=1 || Yes(b["plot"])) return 1;
            string type=(string)b["type"];
            if(!Scales(type,(string)NativeData.Tables(w.Data).Find("buildings",type)?["group"])) return 1;
            return ScaleFactor(levels,ScaleLimit(w,Nation(w,(int)b["state"])));
        }

        static bool Scales(string type,string group) => type!="construction" &&
            (type=="tenements" || type=="university" || type=="government_offices" ||
            group?.StartsWith("Land",StringComparison.Ordinal)==true || group?.StartsWith("Mines",StringComparison.Ordinal)==true ||
            group?.StartsWith("Works",StringComparison.Ordinal)==true);

        static double ScaleFactor(double levels,int limit) => levels<=1 ? 1 : 1+.01*(Math.Min(levels,limit)-1);

        static int ScaleLimit(NativeWorld w,int n)
        {
            int cap=20+(Knows(w,n,"P-45")?10:0)+(Knows(w,n,"P-51")?20:0);
            var d=w.State["diplo"] as JObject;
            int union=At(w,d?["union"],n,-1);
            if(union>=0 && (int?)d["blocs"].FirstOrDefault(z=>(int)z["leader"]==union)?["principles"]?["transport"]>=3) cap+=10;
            return cap;
        }
        static double Wage(NativeWorld w,int s,int p)
        {
            var t=NativeData.Tables(w.Data);
            if(w.State["labour"]?["wage"] is JObject a)
            {
                int count=t.Has("professions") ? t["professions"].Count : 1;
                if(p<0) p=t.Has("professions") ? Math.Max(0,t["professions"].IndexOf("hands")) : 0;
                return w.Column<double>(a)[s*count+p];
            }
            if(p<0 && t["states"][s]["wageWeek"]!=null) return (double)t["states"][s]["wageWeek"];
            double par=(double?)t["nations"][Nation(w,s)]["par0"]??1;
            double mult=p>=0 && t.Has("professions") ? (double?)t["professions"][p]["wageMultiplier"]??1 : 1;
            return 2.4*(12.0/52)*mult/(par>0?par:1);
        }
        static double Output(NativeWorld w,int s,Recipe r,Recipe.Flow o)
        {
            var t=NativeData.Tables(w.Data);
            double q=o.PerCapacity;
            if(!o.IsService) q*=Col(w,w.State["mods"]?["output"])?[s*t["goods"].Count+o.Index]??1;
            if(r.YieldApplies) q*=(double?)t["states"][s]["farmYield"]??(double?)t["states"][s]["fertility"]??1;
            return q;
        }
        static double Margin(NativeWorld w,Recipes recipes,int s,Recipe r,double scale)
        {
            var x=w.State; int G=(int)x["dims"]["nGoods"];
            double Price(Recipe.Flow f)=>f.IsService ? Col(w,x["services"]?["pe"])?[s*recipes.ServiceCount+f.Index]??1 :
                Col(w,x["markets"]["pe"])[s*G+f.Index];
            double m=0;
            foreach(var o in r.Outputs) m+=scale*Output(w,s,r,o)*Price(o);
            foreach(var i in r.Inputs.Concat(r.Running)) m-=scale*i.PerCapacity*Price(i);
            foreach(var j in r.Staff) m-=j.PerCapacity*Wage(w,s,j.Profession);
            return m;
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,
            System.Collections.Concurrent.ConcurrentDictionary<string,string[]>> Combinations = new();
        static string[] Mixes(GameTables t,string type) =>
            Combinations.GetOrCreateValue(t).GetOrAdd(type,id=>EnumerateMixes(t,id).ToArray());

        static IEnumerable<string> EnumerateMixes(GameTables t,string type)
        {
            foreach(var m in t.Rows("methods").Where(a=>(string)a["building"]==type))
            {
                string id=(string)m["id"];
                var groups=NativeMethodGates.ReadParts(t,id).Properties().Skip(2).Select(p=>p.Name).ToArray();
                IEnumerable<string> Enumerate(int i,string prefix)
                {
                    if(i==groups.Length) { yield return prefix; yield break; }
                    foreach(var step in t.Rows("methodsteps").Where(a=>(string)a["building"]==type &&
                        (string)a["group"]==groups[i]).OrderBy(a=>(int)a["step"]))
                        foreach(var mix in Enumerate(i+1,(int)step["step"]==0 ? prefix : prefix+"+"+(string)step["id"])) yield return mix;
                }
                foreach(var mix in Enumerate(0,id)) yield return mix;
            }
        }
        // One candidate scan covers one host. Resolve its columns once and
        // keep eligible methods in the original order for ties.
        sealed class OpeningPrices
        {
            readonly NativeWorld world;
            readonly GameTables tables;
            readonly double[] goods,services,output,wages;
            readonly int ng,nk,np,hands;
            internal readonly (string Id,Recipe Method)[][] Options;

            internal OpeningPrices(NativeWorld w,Recipes recipes,int types)
            {
                world=w;tables=NativeData.Tables(w.Data);
                Options=new (string,Recipe)[2*types][];
                var state=w.State;
                ng=(int)state["dims"]["nGoods"];nk=recipes.ServiceCount;
                np=tables.Has("professions") ? tables["professions"].Count : 1;
                hands=tables.Has("professions") ? Math.Max(0,tables["professions"].IndexOf("hands")) : 0;
                goods=Col(w,state["markets"]?["pe"]);
                services=Col(w,state["services"]?["pe"]);
                output=Col(w,state["mods"]?["output"]);
                wages=Col(w,state["labour"]?["wage"]);
            }

            internal double Score(int s,Recipe r)
            {
                double Price(Recipe.Flow f)=>f.IsService ? services?[s*nk+f.Index]??1 : goods[s*ng+f.Index];
                double m=0;
                foreach(var o in r.Outputs)
                {
                    double q=o.PerCapacity;
                    if(!o.IsService)q*=output?[s*ng+o.Index]??1;
                    if(r.YieldApplies)q*=(double?)tables["states"][s]["farmYield"]??(double?)tables["states"][s]["fertility"]??1;
                    m+=q*Price(o);
                }
                foreach(var i in r.Inputs)m-=i.PerCapacity*Price(i);
                foreach(var i in r.Running)m-=i.PerCapacity*Price(i);
                foreach(var j in r.Staff)
                    m-=j.PerCapacity*(wages==null?Wage(world,s,j.Profession):wages[s*np+(j.Profession<0?hands:j.Profession)]);
                return m;
            }
        }

        public static string OpeningMethod(NativeWorld w,int n,string type,int s) =>
            Opening(w,new Recipes(NativeData.Tables(w.Data)),n,type,s);
        static string Opening(NativeWorld w,Recipes recipes,int n,string type,int s,OpeningPrices allowed=null,int typeIndex=-1)
        {
            var t=NativeData.Tables(w.Data);
            string best=null; double margin=double.NegativeInfinity;

            // Some scenarios store a river name. Leave those rows to the original gate.
            var river=t["states"][s]["river"];
            if(river!=null && river.Type!=JTokenType.Boolean) allowed=null;
            if(allowed!=null)
            {
                int slot=2*typeIndex+((bool?)river==true?1:0);
                var options=allowed.Options[slot]??=Mixes(t,type)
                    .Where(id=>NativeMethodGates.MixLock(w,t,n,id,s)==null)
                    .Select(id=>(Id:id,Method:recipes.Find(id))).Where(pair=>pair.Method!=null).ToArray();
                foreach(var option in options)
                {
                    double value=allowed.Score(s,option.Method);
                    if(value>margin){best=option.Id;margin=value;}
                }
                return best;
            }
            foreach(string id in Mixes(t,type))
            {
                if(NativeMethodGates.MixLock(w,t,n,id,s)!=null) continue;
                var r=recipes.Find(id);
                if(r==null) continue;
                double value=Margin(w,recipes,s,r,1);
                if(value>margin) { best=id; margin=value; }
            }
            return best;
        }
        static Recipe LevelRecipe(NativeWorld w,Recipes recipes,int s,string type,int pref=-1)
        {
            var buildings=(JArray)w.State["buildings"];
            bool Ok(JToken b)=>!Yes(b["closed"]) && !Yes(b["plot"]) && (int?)b["into"]==null &&
                (string)b["type"]==type && (int)b["state"]==s;
            var b=pref>=0 && pref<buildings.Count && Ok(buildings[pref]) ? buildings[pref] : LocalBuildings(w,s).FirstOrDefault(Ok);
            return RecipeForLevel(w,recipes,s,type,(JObject)b);
        }

        static Recipe RecipeForLevel(NativeWorld w,Recipes recipes,int s,string type,JObject b,OpeningPrices allowed=null,int typeIndex=-1)
        {
            if(b!=null) return recipes.ForBuilding(b);
            return recipes.Find(Opening(w,recipes,Nation(w,s),type,s,allowed,typeIndex)) ?? recipes.ForType(type);
        }

        public static void UpdatePipeline(NativeWorld w)
        {
            var x=w.State; var a=x["invest"]; var t=NativeData.Tables(w.Data); var recipes=new Recipes(t);
            int G=t["goods"].Count;
            var pipeline=Col(w,a["pipeline"]); var coming=Col(w,a["coming"]); var owed=Col(w,a["owed"]);
            var current=new double[pipeline.Length];
            var live=new Dictionary<(int State,string Type),JObject>();
            var buildings=(JArray)x["buildings"];
            Array.Clear(pipeline,0,pipeline.Length); Array.Clear(owed,0,owed.Length);
            foreach(JObject b in buildings)
            {
                if(Yes(b["closed"])) continue;
                int s=(int)b["state"];
                if(!Yes(b["plot"]) && (int?)b["into"]==null)
                    live.TryAdd((s,(string)b["type"]),b);
                if(!((double?)b["capacity"]>0)) continue;
                var r=recipes.ForBuilding(b); var o=r.Outputs.FirstOrDefault();
                if(o!=null && !o.IsService) current[s*G+o.Index]+=Open(b)*Scale(w,b)*Output(w,s,r,o);
            }
            foreach(var site in x["sites"])
            {
                if(!Live(site)) continue;
                if(!(site["retool"] is JObject))
                {
                    int s=(int)site["state"];
                    string type=(string)site["type"];
                    int pref=(int?)site["bOpen"]??-1;
                    live.TryGetValue((s,type),out var building);
                    if(pref>=0 && pref<buildings.Count && buildings[pref] is JObject target &&
                        !Yes(target["closed"]) && !Yes(target["plot"]) && (int?)target["into"]==null &&
                        (string)target["type"]==type && (int)target["state"]==s) building=target;
                    var r=RecipeForLevel(w,recipes,s,type,building);
                    var o=r.Outputs.FirstOrDefault();
                    if(o!=null && !o.IsService) pipeline[s*G+o.Index]+=(double)site["size"]*Output(w,s,r,o);
                }
                foreach(var m in ((JObject)site["mat"]).Properties())
                    owed[(int)site["owner"]*G+t["goods"].IndexOf(m.Name)]+=Math.Max(0,(double)m.Value-
                        (double)site["got"][m.Name]-((double?)(site["skip"] as JObject)?[m.Name]??0));
            }
            for(int i=0;i<coming.Length;i++) coming[i]=pipeline[i]>0 ? current[i]>0 ? pipeline[i]/current[i] : 1 : 0;
        }

        static bool ForeignOk(NativeWorld w,int m,int n)
        {
            var x=w.State; var control=x["credit"]?["controls"];
            if(At(w,x["nations"]["banking"],m,2)==0 || At(w,control,m)!=0 || At(w,control,n)!=0 || !Knows(w,m,"T-43")) return false;
            if(!(x["diplo"] is JObject d)) return true;
            if(NativeWorld.NumberAt(w.Column(d["rel"]), m*(int)x["dims"]["nNations"]+n) < -25) return false;
            string a=(string)d["ids"][m], b=(string)d["ids"][n];
            return !(x["trade"]?["overrides"] as JArray ?? new JArray()).Any(o=>(string)o["kind"]=="embargo" &&
                (int)o["until"]>(int)x["week"] && ((string)o["nation"]==a && (string)o["target"]==b ||
                (string)o["nation"]==b && (string)o["target"]==a));
        }
        static double Rate(NativeWorld w,int n,bool foreign)
        {
            var x=w.State;
            double r=At(w,x["central"]?["on"],n)!=0 ? Col(w,x["central"]["rate"])[n] : (double?)x["continent"]?["rate"]??.05;
            double conf=Col(w,x["banks"]?["conf"])?[n]??60;
            return r+.02+.04*(1-Math.Min(100,Math.Max(0,conf))/100)+(foreign?.005:0);
        }
        static double Cheapest(NativeWorld w,int n)
        {
            double r=Rate(w,n,false);
            for(int m=0;m<(int)w.State["dims"]["nNations"];m++)
                if(m!=n && ForeignOk(w,m,n)) r=Math.Min(r,Rate(w,m,true));
            return r;
        }
        public static JObject HeldReturn(NativeWorld w,JArray reasons,JObject scratch,int b,double price,double frac=1)
        {
            var bd=(JObject)w.State["buildings"][b]; int s=(int)bd["state"];
            var recipes=new Recipes(NativeData.Tables(w.Data));
            double year=52*Margin(w,recipes,s,recipes.ForBuilding(bd),Scale(w,bd))*Open(bd)*frac;
            return new JObject { ["ret"]=price>0 ? year/price : 0, ["need"]=Cheapest(w,Nation(w,s)) };
        }
    }
}
