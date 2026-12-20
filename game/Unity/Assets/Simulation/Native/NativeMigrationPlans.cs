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

        static (int,int,int)[] Edges(NativeWorld w,GameTables t)
        {
            var edges=new List<(int,int,int)>();
            var l=w.State["legs"] as JObject;
            int i=0;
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
                bool tracks=At(w,l?["railOwn"],2*i)+At(w,l?["railOwn"],2*i+1)>0 || At(w,l?["railLevels"],i)>0;
                bool rail=terrainAllowsRail && tracks && (modes==null || modes.Values<string>().Contains("rail"));
                edges.Add((a,b,(At(w,l?["closed"],i)!=0?1:0)|(rail?2:0)|(river||At(w,l?["canal"],i)!=0?4:0)));
                i++;
            }
            return edges.ToArray();
        }

        sealed class Departures
        {
            internal readonly List<MigrationPlans.Move> Domestic=new List<MigrationPlans.Move>();
            internal readonly List<Emigration.Departure> Overseas=new List<Emigration.Departure>();
        }

        static byte[] Plans(NativeWorld w,GameTables t,JObject inputs,double mf,Departures exits)
        {
            int count=t["states"].Count;
            var travel=MigrationPlans.LandWeeks(count,Edges(w,t));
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
                Read((w.State["labour"] as JObject)?["plotWage"]),D(w,"pop","ties"),exits.Domestic.Add);
            return travel;
        }
    }
}
