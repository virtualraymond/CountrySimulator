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
        static double Scale(NativeWorld w,JToken b) => Scale(w,b,Scalar.OptionalReal(b["levels"])??0);
        static double Scale(NativeWorld w,JToken b,double levels,int[] limits=null)
        {
            if(levels<=1 || BuildingMetrics.Plot(b)) return 1;
            string type=BuildingMetrics.KindOf(b);
            if(!Scales(type,Scalar.Text(NativeData.Tables(w.Data).Find("buildings",type)?["group"]))) return 1;
            int n=Nation(w,BuildingMetrics.StateOf(b));
            // Diplomacy and technologies cannot change inside one pipeline
            // refresh or one private funding plan. Each has a separate cache.
            if(limits==null && w.State.Annotation<BuildingIndex>() is BuildingIndex index && index.AllOwners)
                limits=index.ScaleLimits??=new int[NativeData.Tables(w.Data)["nations"].Count];
            if(limits==null || (uint)n>=(uint)limits.Length)return ScaleFactor(levels,ScaleLimit(w,n));
            if(limits[n]==0)limits[n]=ScaleLimit(w,n);
            return ScaleFactor(levels,limits[n]);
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
            if(union>=0 && Scalar.OptionalInteger(d["blocs"].FirstOrDefault(z=>Scalar.Integer(z["leader"])==union)?["principles"]?["transport"])>=3) cap+=10;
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
            if(p<0 && t["states"][s]["wageWeek"]!=null) return Scalar.Real(t["states"][s]["wageWeek"]);
            double par=Scalar.OptionalReal(t["nations"][Nation(w,s)]["par0"])??1;
            double mult=p>=0 && t.Has("professions") ? Scalar.OptionalReal(t["professions"][p]["wageMultiplier"])??1 : 1;
            return 2.4*(12.0/52)*mult/(par>0?par:1);
        }
        static double Output(NativeWorld w,int s,Recipe r,Recipe.Flow o)
        {
            var t=NativeData.Tables(w.Data);
            double q=o.PerCapacity;
            if(!o.IsService) q*=Col(w,w.State["mods"]?["output"])?[s*t["goods"].Count+o.Index]??1;
            if(r.YieldApplies) q*=Scalar.OptionalReal(t["states"][s]["farmYield"])??Scalar.OptionalReal(t["states"][s]["fertility"])??1;
            return q;
        }
        static double Margin(NativeWorld w,Recipes recipes,int s,Recipe r,double scale)
        {
            var x=w.State; int G=Scalar.Integer(x["dims"]["nGoods"]);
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
        static string[] Mixes(GameTables t,string type)
        {
            var catalog=Combinations.GetOrCreateValue(t);
            return catalog.TryGetValue(type,out var found) ? found :
                catalog.GetOrAdd(type,EnumerateMixes(t,type).ToArray());
        }

        static IEnumerable<string> EnumerateMixes(GameTables t,string type)
        {
            foreach(var m in t.Rows("methods").Where(a=>Scalar.Text(a["building"])==type))
            {
                string id=Scalar.Text(m["id"]);
                var groups=NativeMethodGates.ReadParts(t,id).Properties().Skip(2).Select(p=>p.Name).ToArray();
                // Step order is independent of the prefix. Resolve each
                // group once before traversing its Cartesian product.
                var options=new JObject[groups.Length][];
                IEnumerable<string> Enumerate(int i,string prefix)
                {
                    if(i==groups.Length) { yield return prefix; yield break; }
                    var steps=options[i]??=t.Rows("methodsteps").Where(a=>Scalar.Text(a["building"])==type &&
                        Scalar.Text(a["group"])==groups[i]).OrderBy(a=>Scalar.Integer(a["step"])).ToArray();
                    foreach(var step in steps)
                        foreach(var mix in Enumerate(i+1,Scalar.Integer(step["step"])==0 ? prefix : prefix+"+"+Scalar.Text(step["id"]))) yield return mix;
                }
                foreach(var mix in Enumerate(0,id)) yield return mix;
            }
        }
        // NativeMethodGates.Inspect depends on the immutable recipe tables,
        // the state's river flag, technology, laws and effective bloc rules.
        // Retain option lists only, never prices, margins or world columns.
        sealed class Eligibility
        {
            readonly byte[] tech;
            readonly int[] laws;
            readonly JObject rules;
            internal readonly (string Id,Recipe Method)[][] Options;
            internal readonly Dictionary<string,string[]> Switches=new();

            internal Eligibility(int types,ReadOnlySpan<byte> known,Array law,int offset,JObject principles)
            {
                tech=known.ToArray();
                laws=new int[21];
                for(int i=0;i<laws.Length;i++)laws[i]=NativeWorld.IntegerAt(law,offset+i);
                rules=(JObject)principles?.DeepClone();
                Options=new (string,Recipe)[2*types][];
            }

            internal bool Matches(ReadOnlySpan<byte> known,Array law,int offset,JObject principles)
            {
                if(!known.SequenceEqual(tech) || !JToken.DeepEquals(rules,principles))return false;
                for(int i=0;i<laws.Length;i++)
                    if(laws[i]!=NativeWorld.IntegerAt(law,offset+i))return false;
                return true;
            }
        }

        // A campaign has one exclusive investment workspace. Other worlds
        // using the same recipes must never mutate its eligibility cache.
        sealed class GateCache
        {
            internal readonly System.Runtime.CompilerServices.ConditionalWeakTable<DemandPool,
                Dictionary<int,Eligibility>> Campaigns=new();
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Recipes,GateCache> Gates=new();

        static Eligibility CurrentEligibility(NativeWorld w,GameTables t,Recipes recipes,int host,int types)
        {
            if(!w.LiveAccounts || w.InvestmentBuffers==null || host<0 || !t.Has("techs") ||
                !(w.State["nations"]?["tech"] is JObject tm) ||
                !(w.State["politics"] is JObject politics) || !(politics["law"] is JObject lm))return null;
            int width=t["techs"].Count,offset=host*21;
            var known=w.Column<byte>(tm);
            var laws=w.Column(lm);
            if(known.Length<(host+1)*width || laws.Length<offset+21)return null;
            JObject principles=null;
            if(w.State["diplo"] is JObject diplo && diplo["union"] is JObject union)
            {
                int leader=w.Column<sbyte>(union)[host];
                if(leader>=0)
                {
                    if(!(diplo["blocs"] is JArray blocs))return null;
                    var bloc=blocs.FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
                    principles=bloc?["principles"] as JObject;
                    if(principles==null)return null;
                    foreach(var p in principles.Properties())if(p.Value.Type!=JTokenType.Integer)return null;
                }
            }
            var rows=Gates.GetOrCreateValue(recipes).Campaigns.GetOrCreateValue(w.InvestmentBuffers);
            var tech=known.AsSpan(host*width,width);
            if(!rows.TryGetValue(host,out var cached) || !cached.Matches(tech,laws,offset,principles))
                rows[host]=cached=new Eligibility(types,tech,laws,offset,principles);
            return cached;
        }

        // Host laws and technologies are fixed during the funding pass.
        // Hold column references, never margins, across repeat scans of a host.
        internal sealed class OpeningPrices
        {
            readonly NativeWorld world;
            readonly GameTables tables;
            readonly double[] goods,services,output,wages;
            readonly int ng,nk,np,hands;
            internal readonly (string Id,Recipe Method)[][] Options;
            internal readonly int Host;

            internal OpeningPrices(NativeWorld w,Recipes recipes,int types,int host)
            {
                world=w;tables=NativeData.Tables(w.Data);
                Host=host;
                Options=CurrentEligibility(w,tables,recipes,host,types)?.Options??new (string,Recipe)[2*types][];
                var state=w.State;
                ng=Scalar.Integer(state["dims"]["nGoods"]);nk=recipes.ServiceCount;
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
                    if(r.YieldApplies)q*=Scalar.OptionalReal(tables["states"][s]["farmYield"])??Scalar.OptionalReal(tables["states"][s]["fertility"])??1;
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
            Opening(w,Recipes.Shared(NativeData.Tables(w.Data)),n,type,s);
        static string Opening(NativeWorld w,Recipes recipes,int n,string type,int s,OpeningPrices allowed=null,int typeIndex=-1)
        {
            var t=NativeData.Tables(w.Data);
            string best=null; double margin=double.NegativeInfinity;

            // Some scenarios store a river name. Leave those rows to the original gate.
            var river=t["states"][s]["river"];
            if(river!=null && river.Type!=JTokenType.Boolean) allowed=null;
            if(allowed!=null)
            {
                int slot=2*typeIndex+(Scalar.OptionalFlag(river)==true?1:0);
                var options=allowed.Options[slot];
                if(options==null)
                {
                    var mixes=Mixes(t,type);
                    options=new (string Id,Recipe Method)[mixes.Length];
                    int count=0;
                    foreach(var id in mixes)
                    {
                        if(NativeMethodGates.MixLock(w,t,n,id,s)!=null)continue;
                        var recipe=recipes.Find(id);
                        if(recipe!=null)options[count++]=(id,recipe);
                    }
                    if(count!=options.Length)Array.Resize(ref options,count);
                    allowed.Options[slot]=options;
                }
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
            bool Ok(JToken b)=>BuildingMetrics.StateOf(b)==s && BuildingMetrics.KindOf(b)==type &&
                !Yes(b["closed"]) && !BuildingMetrics.Plot(b) && Scalar.OptionalInteger(b["into"])==null;
            if(pref>=0 && pref<buildings.Count && Ok(buildings[pref]))
                return RecipeForLevel(w,recipes,s,type,(JObject)buildings[pref]);
            foreach(var b in LocalBuildings(w,s))
                if(Ok(b))return RecipeForLevel(w,recipes,s,type,(JObject)b);
            return RecipeForLevel(w,recipes,s,type,null);
        }

        static Recipe RecipeForLevel(NativeWorld w,Recipes recipes,int s,string type,JObject b,OpeningPrices allowed=null,int typeIndex=-1)
        {
            if(b!=null) return recipes.ForBuilding(b);
            // Site staffing and queue additions can ask for the same
            // opening method as the main scan. Re-evaluate local margins.
            if(allowed==null && w.LiveAccounts && w.State.Annotation<BuildingIndex>() is BuildingIndex index &&
                index.Planning && index.OpeningByHost!=null)
            {
                typeIndex=NativeData.Tables(w.Data)["buildings"].IndexOf(type);
                if(typeIndex>=0)index.OpeningByHost.TryGetValue(Nation(w,s),out allowed);
            }
            return recipes.Find(Opening(w,recipes,allowed?.Host??Nation(w,s),type,s,allowed,typeIndex)) ?? recipes.ForType(type);
        }

        public static void UpdatePipeline(NativeWorld w)
        {
            var x=w.State; var a=x["invest"]; var t=NativeData.Tables(w.Data); var recipes=Recipes.Shared(t);
            int G=t["goods"].Count;
            var pipeline=Col(w,a["pipeline"]); var coming=Col(w,a["coming"]); var owed=Col(w,a["owed"]);
            Array.Clear(pipeline,0,pipeline.Length);
            Array.Clear(owed,0,owed.Length);
            Array.Clear(coming,0,coming.Length);
            // Only states with a non-retool site can have a positive pipeline.
            // Material commitments below still include every live site.
            var active=new bool[t["states"].Count];
            bool any=false;
            foreach(var site in x["sites"])
                if(Live(site) && !(site["retool"] is JObject))
                {
                    active[Scalar.Integer(site["state"])]=true;
                    any=true;
                }
            // The coming column is output-only during this pass. Accumulate
            // current supply there before converting each cell into a ratio.
            var current=coming;
            var output=Col(w,x["mods"]?["output"]);
            var yields=FactsFor(t).Yield;
            double Produced(int s,Recipe r,Recipe.Flow o)
            {
                double q=o.PerCapacity*(output?[s*G+o.Index]??1);
                return r.YieldApplies?q*yields[s]:q;
            }
            var limits=new int[t["nations"].Count];
            var live=new Dictionary<(int State,string Type),JObject>();
            Dictionary<int,OpeningPrices> opening=null;
            var buildings=(JArray)x["buildings"];
            // Save active building indices in source order. Live columns
            // are independent, so value only goods actually in the pipeline.
            // Standalone packets keep the original order for aliased columns.
            var pool=w.InvestmentBuffers;
            int[] pending=any && w.LiveAccounts && pool!=null
                ? DemandBuffers.Rent(ref pool.PipelineBuildings,buildings.Count,false) : null;
            int count=0;
            void Supply(JObject b,int s)
            {
                var r=recipes.ForBuilding(b);
                if(r.Outputs.Length==0)return;
                var o=r.Outputs[0];
                if(o==null || o.IsService)return;
                int cell=s*G+o.Index;
                if(pending!=null && !(pipeline[cell]>0))return;
                current[cell]+=Open(b)*Scale(w,b,Scalar.OptionalReal(b["levels"])??0,limits)*Produced(s,r,o);
            }
            if(any)for(int i=0;i<buildings.Count;i++)
            {
                var b=(JObject)buildings[i];
                int s=BuildingMetrics.StateOf(b);
                if((uint)s>=(uint)active.Length || !active[s] || Yes(b["closed"]))continue;
                if(!BuildingMetrics.Plot(b) && Scalar.OptionalInteger(b["into"])==null)
                    live.TryAdd((s,BuildingMetrics.KindOf(b)),b);
                if(!(Scalar.OptionalReal(b["capacity"])>0)) continue;
                if(pending==null)Supply(b,s);
                else pending[count++]=i;
            }
            foreach(var site in x["sites"])
            {
                if(!Live(site)) continue;
                if(!(site["retool"] is JObject))
                {
                    int s=Scalar.Integer(site["state"]);
                    string type=Scalar.Text(site["type"]);
                    int pref=Scalar.OptionalInteger(site["bOpen"])??-1;
                    live.TryGetValue((s,type),out var building);
                    if(pref>=0 && pref<buildings.Count && buildings[pref] is JObject target &&
                        !Yes(target["closed"]) && !Yes(target["plot"]) && Scalar.OptionalInteger(target["into"])==null &&
                        Scalar.Text(target["type"])==type && Scalar.Integer(target["state"])==s) building=target;
                    OpeningPrices prices=null;
                    int typeIndex=-1;
                    if(building==null && w.LiveAccounts && (typeIndex=t["buildings"].IndexOf(type))>=0)
                    {
                        int nation=Nation(w,s);
                        opening??=new Dictionary<int,OpeningPrices>();
                        if(!opening.TryGetValue(nation,out prices))
                            opening.Add(nation,prices=new OpeningPrices(w,recipes,t["buildings"].Count,nation));
                    }
                    var r=RecipeForLevel(w,recipes,s,type,building,prices,typeIndex);
                    var o=r.Outputs.FirstOrDefault();
                    if(o!=null && !o.IsService) pipeline[s*G+o.Index]+=Scalar.Real(site["size"])*Produced(s,r,o);
                }
                foreach(var m in ((JObject)site["mat"]).Properties())
                    owed[Scalar.Integer(site["owner"])*G+t["goods"].IndexOf(m.Name)]+=Math.Max(0,Scalar.Real(m.Value)-
                        Scalar.Real(site["got"][m.Name])-(Scalar.OptionalReal((site["skip"] as JObject)?[m.Name])??0));
            }
            for(int i=0;i<count;i++)
            {
                var b=(JObject)buildings[pending[i]];
                Supply(b,BuildingMetrics.StateOf(b));
            }
            for(int s=0;s<active.Length;s++)if(active[s])
                for(int i=s*G,end=i+G;i<end;i++)
                    coming[i]=pipeline[i]>0 ? current[i]>0 ? pipeline[i]/current[i] : 1 : 0;
        }

        // Only policy is fixed during PlanOwners. Loan balances, available
        // credit and rates are still read as each new quote requires them.
        internal sealed class LenderRules
        {
            readonly NativeWorld world;
            readonly bool[] open,unrestricted,international;
            readonly sbyte[] eligibility;
            internal LenderRules(NativeWorld w)
            {
                world=w;
                var x=w.State;
                int count=Scalar.Integer(x["dims"]["nNations"]);
                eligibility=new sbyte[count*count];
                open=new bool[count];
                unrestricted=new bool[count];
                international=new bool[count];
                for(int m=0;m<count;m++)
                {
                    open[m]=At(w,x["nations"]["banking"],m,2)!=0;
                    unrestricted[m]=At(w,x["credit"]?["controls"],m)==0;
                    international[m]=open[m] && unrestricted[m] && Knows(w,m,"T-43");
                }
            }
            internal bool Open(int m)=>open[m];
            internal bool Foreign(int m,int n)
            {
                if(!international[m] || !unrestricted[n])return false;
                int i=m*open.Length+n;
                if(eligibility[i]==0)eligibility[i]=DiplomacyAllows(world,m,n)?(sbyte)1:(sbyte)-1;
                return eligibility[i]>0;
            }
        }
        static LenderRules LendingFor(NativeWorld w)
        {
            var plan=w.State.Annotation<BuildingIndex>();
            return plan?.AllOwners==true ? (plan.Lending??=new LenderRules(w)) : null;
        }
        static bool ForeignPolicy(NativeWorld w,int m,int n)
        {
            var x=w.State; var control=x["credit"]?["controls"];
            if(At(w,x["nations"]["banking"],m,2)==0 || At(w,control,m)!=0 || At(w,control,n)!=0 || !Knows(w,m,"T-43")) return false;
            return DiplomacyAllows(w,m,n);
        }
        static bool DiplomacyAllows(NativeWorld w,int m,int n)
        {
            var x=w.State;
            if(!(x["diplo"] is JObject d)) return true;
            if(NativeWorld.NumberAt(w.Column(d["rel"]), m*Scalar.Integer(x["dims"]["nNations"])+n) < -25) return false;
            string a=Scalar.Text(d["ids"][m]), b=Scalar.Text(d["ids"][n]);
            if(x["trade"]?["overrides"] is JArray overrides)
                for(int i=0;i<overrides.Count;i++)
                {
                    var o=overrides[i];
                    if(Scalar.Text(o["kind"])=="embargo" && Scalar.Integer(o["until"])>Scalar.Integer(x["week"]) &&
                        (Scalar.Text(o["nation"])==a && Scalar.Text(o["target"])==b ||
                         Scalar.Text(o["nation"])==b && Scalar.Text(o["target"])==a))return false;
                }
            return true;
        }
        static double Rate(NativeWorld w,int n,bool foreign)
        {
            var x=w.State;
            double r=At(w,x["central"]?["on"],n)!=0 ? Col(w,x["central"]["rate"])[n] : Scalar.OptionalReal(x["continent"]?["rate"])??.05;
            double conf=Col(w,x["banks"]?["conf"])?[n]??60;
            return r+.02+.04*(1-Math.Min(100,Math.Max(0,conf))/100)+(foreign?.005:0);
        }
        static double Cheapest(NativeWorld w,int n)
        {
            double r=Rate(w,n,false);
            var rules=LendingFor(w);
            for(int m=0,count=Scalar.Integer(w.State["dims"]["nNations"]);m<count;m++)
                if(m!=n && (rules?.Foreign(m,n)??ForeignPolicy(w,m,n))) r=Math.Min(r,Rate(w,m,true));
            return r;
        }
        public static JObject HeldReturn(NativeWorld w,JArray reasons,JObject scratch,int b,double price,double frac=1)
        {
            var bd=(JObject)w.State["buildings"][b]; int s=Scalar.Integer(bd["state"]);
            var recipes=Recipes.Shared(NativeData.Tables(w.Data));
            double year=52*Margin(w,recipes,s,recipes.ForBuilding(bd),Scale(w,bd))*Open(bd)*frac;
            return new JObject { ["ret"]=price>0 ? year/price : 0, ["need"]=Cheapest(w,Nation(w,s)) };
        }
    }
}
