using System;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeMigration
    {
        static double At(NativeWorld w,JToken marker,int i,double fallback=0)
        {
            if(marker==null || marker.Type==JTokenType.Null) return fallback;
            if (marker is JArray values)
                return i >= 0 && i < values.Count ? Scalar.OptionalReal(values[i]) ?? fallback : fallback;
            var a=w.Column(marker);
            return i<a.Length?NativeWorld.NumberAt(a, i):fallback;
        }

        static int Reform(NativeWorld w,GameTables tables,int n)
        {
            int step=(int)At(w,w.State["nations"]["landReform"],n,-1);
            if(w.State["politics"] is JObject && step>=0) return step;
            var laws=tables["nations"][n]["laws"] as JObject;
            string id=Scalar.Text((laws?["land_reform"]??laws?["land_tenure"]));
            return id?.Split('.').Last() switch {
                "serfdom" or "bonded_tenancy"=>0,
                "tenant_farmers" or "estates_enclosure" or "common_land"=>1,
                "homesteading" or "settlers_grants"=>3,
                _=>2
            };
        }

        static int Freedom(NativeWorld w,int n,out JArray members)
        {
            var d=w.State["diplo"] as JObject;
            int leader=(int)At(w,d?["union"],n,-1);
            var bloc=leader<0?null:(d?["blocs"] as JArray)?.FirstOrDefault(b=>Scalar.Integer(b["leader"])==leader);
            members=bloc?["members"] as JArray??new JArray();
            return Scalar.OptionalInteger((bloc?["principles"] as JObject)?["freedom_of_movement"])??0;
        }

        internal sealed class Geography
        {
            internal GameTables Tables;
            internal (int a,int b,int flags)[] Edges;
            internal (int,int,int)[] Solved;
            internal byte[] Travel;
            internal int[][] Sparse;
        }

        static (int,int,int)[] Edges(GameTables t)
        {
            var edges=new List<(int,int,int)>();
            foreach(var row in t.Rows("legs"))
            {
                int a=t["states"].IndexOf(Scalar.Text(row["from"])),b=t["states"].IndexOf(Scalar.Text(row["to"]));
                if(a<0 || b<0) throw new InvalidDataException("Unknown migration route state");
                string terrain=Scalar.Text(row["terrain"])??"";
                var modes=row["modes"] as JArray;
                bool river=modes!=null?modes.Values<string>().Contains("river"):
                    Scalar.OptionalFlag(row["navigable"])??((Scalar.Text(row["river"])??"").IndexOf("(navigable)",StringComparison.OrdinalIgnoreCase)>=0);
                bool terrainAllowsRail=row["roadFactor"]?.Type is JTokenType.Integer or JTokenType.Float
                    ? row["railFactor"]?.Type is JTokenType.Float or JTokenType.Integer &&
                      !(terrain.IndexOf("mountain",StringComparison.OrdinalIgnoreCase)>=0 && Scalar.OptionalFlag(row["pass"])==false)
                    : terrain!="MountainNoPass";
                bool rail=terrainAllowsRail && (modes==null || modes.Values<string>().Contains("rail"));
                edges.Add((a,b,(rail?2:0)|(river?4:0)));
            }
            return edges.ToArray();
        }

        static Geography Resolve(NativeWorld w,GameTables tables,int count)
        {
            var cache=w.Demography?.Travel;
            if(cache==null || cache.Tables!=tables)
            {
                cache=new Geography{Tables=tables,Edges=Edges(tables)};
                if(w.Demography!=null) w.Demography.Travel=cache;
            }
            var legs=w.State["legs"] as JObject;
            var rail=w.State["infra"]?["rail"] is JObject built?w.Column<double>(built):null;
            var effective=new (int,int,int)[cache.Edges.Length];
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.TravelEdges, effective.Length);
            for(int i=0;i<effective.Length;i++)
            {
                var (a,b,flags)=cache.Edges[i];
                // A leg counts as rail when both end states have a railway.
                bool tracks=rail!=null && rail[a]>0 && rail[b]>0;
                effective[i]=(a,b,(At(w,legs?["closed"],i)!=0?1:0)|(tracks?flags&2:0)|
                    ((flags&4)!=0 || At(w,legs?["canal"],i)!=0?4:0));
            }
            if(cache.Travel!=null && effective.SequenceEqual(cache.Solved)) return cache;
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.TravelRebuilds, 1);
            var matrix=MigrationPlans.LandWeeks(count,effective);
            var sparse=new int[count][];
            for(int s=0;s<count;s++)
            {
                int size=0;
                for(int t=0;t<count;t++) if(t!=s && matrix[s*count+t]!=255) size++;
                if(size>count/4) continue;
                var row=sparse[s]=new int[size];
                int j=0;
                for(int t=0;t<count;t++) if(t!=s && matrix[s*count+t]!=255) row[j++]=t;
            }
            cache.Solved=effective;
            cache.Travel=matrix;
            cache.Sparse=sparse;
            return cache;
        }

        sealed class Departures
        {
            internal readonly List<MigrationPlans.Move> Domestic=new List<MigrationPlans.Move>();
            internal readonly List<Emigration.Departure> Overseas=new List<Emigration.Departure>();
        }

        static byte[] Plans(NativeWorld w,GameTables t,JObject inputs,double mf,Departures exits)
        {
            int count=t["states"].Count;
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MigrationStates, count);
            var geography=Resolve(w,t,count);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.TravelLookups, 1);
            var travel=geography.Travel;
            var p=w.State["pop"];
            if(!Scalar.Flag(p["switch"]["migration"]))return travel;
            var nations=new MigrationPlans.Nation[t["nations"].Count];
            var nat=w.State["nations"];
            for(int i=0;i<nations.Length;i++)
            {
                int level=Freedom(w,i,out var members);
                nations[i]=new MigrationPlans.Nation {
                    Par=At(w,nat["par"],i,1),Tenure=(int)At(w,nat["landReform"],i,-1),Reform=Reform(w,t,i),
                    Immigration=(int)At(w,nat["immigration"],i,-1),Wide=level>=3,Attract=level>=2?.5:0,
                    Members=new HashSet<int>(members.Values<int>())
                };
            }
            var meta=w.Data["populationMeta"];
            var prof=new MigrationPlans.Profession[Scalar.Integer(meta["nP"])];
            var renters=new HashSet<string>(meta["rentPayers"].Values<string>());
            for(int j=0;j<prof.Length;j++)
            {
                string id=Scalar.Text(meta["ids"][j]);
                var rule=meta["prof"][j];
                prof[j]=new MigrationPlans.Profession {
                    Pw=Scalar.Real(meta["pw"][j]),Mobility=Scalar.Real(rule["m"]),Yeoman=Scalar.Real(rule["mYeoman"]??rule["m"]),
                    Low=id is "cottagers" or "farmers" or "servants" or "hands" or "operatives",Rent=renters.Contains(id)
                };
            }
            double[] Read(JToken marker)=>marker==null || marker.Type==JTokenType.Null?null:NativeWorld.Numbers(w.Column(marker));
            MigrationPlans.Calculate(t,count,travel,nations,prof,p["pin"] as JObject,mf,Read(w.State["states"]["nation"]),
                Read(p["n"]),Read(p["freeLand"]),Read(inputs["wage"]),Read(inputs["u"]),Read(inputs["ls"]),
                Read(inputs["wfh"]),Read(inputs["plotIncome"]),Read(inputs["yeomanShare"]),Read(inputs["rent"]),
                Read(inputs["plotRoom"]),Read((w.State["politics"] as JObject)?["pullMult"]),Read(w.State["households"]["onPlot"]),
                Read((w.State["labour"] as JObject)?["plotWage"]),D(w,"pop","ties"),exits.Domestic.Add,geography.Sparse);
            global::LedgerProfiling.Counter.Add(global::LedgerProfiling.Metric.MigrationProposals, exits.Domestic.Count);
            return travel;
        }
    }
}
