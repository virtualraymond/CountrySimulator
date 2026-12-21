using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class NativeProgress
    {
        Array Values(JToken token) => token is JObject ? w.Column(token) : null;
        double At(JToken token, int i, double fallback=0) => Values(token) is Array a ? NativeWorld.NumberAt(a, i) : fallback;
        (int Nation, bool Public, double Value, double Wage)[] accountRows;
        HashSet<string> governmentTypes;
        WeeklyProgress.Workspace progressScratch;
        int accountCount;
        double[] rawIncome;
        JArray accountBuildings;
        void Accounts(double[] income,double[] wages)
        {
            if(governmentTypes==null)
            {
                governmentTypes=new HashSet<string>(StringComparer.Ordinal);
                var buildings=w.Data["buildings"];
                var types=buildings["rows"];
                foreach(var pair in ((JObject)buildings["index"]).Properties())
                    if(Scalar.OptionalInteger(pair.Value) is int type && Scalar.OptionalFlag(types[type]["public"])==true)
                        governmentTypes.Add(pair.Name);
            }
            var rows=(JArray)state["buildings"];
            // Feed pinning only changes displayed columns. Week invalidates on scrap or event actions.
            if(wages==null && rawIncome!=null && ReferenceEquals(rows,accountBuildings) && rows.Count==accountCount)
            {
                Array.Copy(rawIncome,income,income.Length);
                return;
            }
            accountRows=progressScratch.Rows;
            if(accountRows==null || accountRows.Length<rows.Count)
                progressScratch.Rows=accountRows=new (int,bool,double,double)[Math.Max(rows.Count,accountRows?.Length*2??0)];
            accountCount=rows.Count;
            int blocks=rows.Count>=512 ? Math.Min(6,Math.Max(1,Environment.ProcessorCount/2)) : 1;
            void ReadRows(int block)
            {
                int end=rows.Count*(block+1)/blocks;
                for(int i=rows.Count*block/blocks;i<end;i++)
                {
                    var b=rows[i];
                    int n=owners[BuildingMetrics.StateOf(b)];
                    if(n<0 || !(b["acct"] is JObject a)) { accountRows[i]=(-1,false,0,0); continue; }
                    bool government=governmentTypes.Contains(BuildingMetrics.KindOf(b));
                    double wage=WeeklyAccount.Optional(a,WeeklyAccount.Field.Wages)??double.NaN;
                    double value=government ? wage :
                        (WeeklyAccount.Optional(a,WeeklyAccount.Field.Revenue)??double.NaN)-
                        (WeeklyAccount.Optional(a,WeeklyAccount.Field.Inputs)??double.NaN);
                    accountRows[i]=(n,government,value,wage);
                }
            }
            if(blocks==1)ReadRows(0);
            else System.Threading.Tasks.Parallel.For(0,blocks,ReadRows);
            for(int i=0;i<rows.Count;i++)
            {
                ref readonly var row=ref accountRows[i];
                if(row.Nation<0)continue;
                if(wages!=null && !row.Public)wages[row.Nation]+=row.Wage;
                income[row.Nation]+=row.Value;
            }
            if(wages!=null)
            {
                rawIncome=income;
                accountBuildings=rows;
            }
        }

        void Install(WeeklyProgress.Columns data,IEnumerable<JToken> targets)
        {
            int i=0;
            foreach(var target in targets)
            {
                var column=w.Column<double>(target);
                var source=data.Output[i++];
                if(!ReferenceEquals(source,column))source.CopyTo(column,0);
            }
        }

        void UpdateFeeds()
        {
            var h = state["households"];
            var pop = state["pop"] as JObject;
            bool enabled = On(pop?["on"]);
            var lit = enabled ? Values(pop["lit"]) : null;
            var famine = enabled ? Values(pop["famState"]) : null;
            var unrest = Values((state["politics"] as JObject)?["unrest"]);
            var spending = Values(state["flows"]["treasuryOut"]);
            var works = Values((state["fiscal"] as JObject)?["greatWorks"]);
            var defaults = (state["credit"] as JObject)?["defaults"] as JArray;
            var setup = state["setup"] as JObject;
            var f = p["feed"];
            progressScratch=w.ProgressBuffers??new WeeklyProgress.Workspace();
            var data = new WeeklyProgress.Columns(Accounts,progressScratch);
            data.Owners=owners;
            data.Previous=w.Column<int>(p["lastOwner"]);
            data.Add(heads);
            data.Add(Values(h["labour"]));
            data.Add(Values(h["jobless"]));
            data.Famine=famine;
            bool hasLit = lit?.Length == heads.Length;
            if (hasLit) data.Add(lit);
            else
            {
                var initial=new double[S];
                for(int s=0;s<S;s++)initial[s]=At(h["lit0"],s,.30);
                data.Add(initial);
            }
            if (unrest?.Length != N && unrest?.Length != S) unrest = null;
            data.Add(unrest);
            data.Add(spending);
            data.Add(works);
            data.Add(Values(p["spendRing"]));
            data.Add(Values(state["nations"]["treasury"]));
            foreach (var field in new[]{"feed","pin"})
                foreach (var k in Feeds) data.Add(Values(p[field][k]));
            if(defaults?.Count>Scalar.Integer(p["defSeen"]))data.History=defaults;
            var result = WeeklyProgress.Run(new JObject {
                ["N"]=N, ["S"]=S, ["P"]=P, ["U"]=unrest?.Length ?? 0, ["week"]=date.Week,
                ["weeks"]=p["spendWeeks"], ["hasLit"]=hasLit, ["out"]=spending!=null, ["works"]=works!=null,
                ["seen"]=p["defSeen"],
                ["player"]=Scalar.OptionalInteger(setup?["player"]) ?? -1, ["difficulty"]=Scalar.OptionalInteger(setup?["difficulty"]) ?? 0
            },data);
            Install(data,Feeds.Select(k => f[k]).Concat(new[]{p["spendRing"],p["spend13"]}));
            p["spendWeeks"]=result["weeks"];
            foreach (var d in result["defaults"])
            {
                int n=Scalar.Integer(d["n"]);
                Mark(n,Scalar.Text(d["kind"]));
                if (d["count"] == null) continue;
                int count=Scalar.Integer(d["count"]);
                if (count == 1)
                {
                    w.Column<int>(p["restlessUntil"])[n]=Scalar.Integer(d["until"]);
                    Alert(n,"creditors-restless","weeksLeft",520);
                    continue;
                }
                Loss(n,"receivership",count,Factor("defaults_10y",count));
                if (Scalar.Flag(d["end"])) End(n,"receivership");
                else
                {
                    StartCommission(w,n,Scalar.Integer(d["until"]));
                    Alert(n,"receivership","until",w.Column<int>(p["commissionUntil"])[n]);
                }
            }
            if (defaults != null) p["defSeen"]=defaults.Count;
            var danger=w.Column<byte>(p["danger"]);
            var fallen=w.Column<byte>(f["regimeFell"]);
            for (int n=0; n<N; n++)
            {
                if (fallen[n] != 0)
                {
                    fallen[n]=0;
                    Fall(n,At(f["regimeHow"],n));
                }
                byte current=(byte)result["danger"][n];
                if (current!=0 && danger[n]==0) Alert(n,"regime-danger","unrest",At(f["unrest"],n));
                danger[n]=current;
            }
            var previous=w.Column<int>(p["lastOwner"]);
            foreach (int s in result["changed"].Values<int>())
            {
                Mark(previous[s],"state_lost");
                previous[s]=owners[s];
            }
        }

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JToken,double[]> GoodsMasks=
            new System.Runtime.CompilerServices.ConditionalWeakTable<JToken,double[]>();
        static double[] GoodsMask(JToken rows)
        {
            var goods=new double[rows.Count()];
            int next=0;
            foreach(var row in rows)
            {
                string kind=Scalar.Text(row["kind"]);
                goods[next++]=kind=="freight" || kind=="service" ? 0 : 1;
            }
            return goods;
        }
        void Accumulate()
        {
            var v=state["verdict"];
            var acc=v["acc"];
            var year=p["yearAcc"];
            var data=new WeeklyProgress.Columns(Accounts,progressScratch);
            data.Owners=owners;
            data.Add(Values(state["nations"]["par"]) ?? Enumerable.Repeat(1.0,N).ToArray());
            data.Add(GoodsMasks.GetValue(w.Data["goods"]["rows"],GoodsMask));
            data.Add(Values(state["markets"]["price"]));
            data.Add(Values(state["flows"]["made"]));
            data.Add(Values(state["services"]["sold"]));
            foreach (string k in new[]{"inc","wkInc","workers","pop","unemp","unrest","famineShare"})
                data.Add(Values(p["feed"][k]));
            var columns=Financial.Select(k=>acc[k]).Concat(Annual.Select(k=>year[k])).ToArray();
            foreach (var column in columns) data.Add(Values(column));
            var result=WeeklyProgress.Run(new JObject {
                ["score"]=true, ["N"]=N, ["S"]=S, ["G"]=state["dims"]["nGoods"], ["K"]=v["nSv"],
                ["weeks"]=acc["weeks"], ["yearWeeks"]=year["weeks"], ["close"]=date.WeekOfYear==51
            },data);
            Install(data,columns);
            acc["weeks"]=result["weeks"];
            year["weeks"]=result["yearWeeks"];
            foreach (var mark in result["marks"]) Mark(Scalar.Integer(mark[0]),Scalar.Text(mark[1]));
        }
    }
}
