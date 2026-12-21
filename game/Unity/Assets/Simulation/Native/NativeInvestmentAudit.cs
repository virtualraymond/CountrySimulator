using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class NativeInvestmentAudit
    {
        // Retain only the values shown in Returns. Never retain the bid
        // itself, whose repricing delegate closes over the planning world.
        internal sealed class Entry
        {
            internal string State,Type,Reason;
            internal string[] Goods;
            internal int? Leg;
            internal double Exp,Cost,Time,Variation,Score;
            internal double? Prior;
            internal bool Selected,Ranked;
            internal double Earnings,Output,Price,Industry,Shortage,Divisor;
            internal PrivateQuotes.Quote Quote;
            internal JObject View()
            {
                var row=new JObject { ["state"]=State,["type"]=Type,["goods"]=new JArray(Goods??Array.Empty<string>()),
                    ["why"]=Reason,["selected"]=Selected };
                row["funding"]=new JObject { ["available"]=Quote.Available,["equity"]=Quote.Equity,["loan"]=Quote.Debt,
                    ["rate"]=Quote.Lender?.Rate,["missing"]=Quote.Missing,["size"]=Quote.Size };
                if(Ranked)row["priority"]=new JObject { ["score"]=Score,["earnings"]=Earnings,["output"]=Output,
                    ["price"]=Price,["industry"]=Industry,["shortage"]=Shortage,["divisor"]=Divisor,["variation"]=Variation };
                if(Leg.HasValue)row["leg"]=Leg.Value;
                row["exp"]=Exp;row["cost"]=Cost;row["ret"]=Quote.Return;row["T"]=Time;row["hurdle"]=Quote.Hurdle;
                if(Prior.HasValue)row["prior"]=Prior.Value;
                return row;
            }
        }

        internal sealed class Summary
        {
            internal int Nation,Week;
            internal string Why;
            internal readonly List<Entry> Ranking=new List<Entry>();
            internal readonly List<(string State,string Type,string Good,string Why)> Excluded=new();
            internal JObject View()
            {
                var result=new JObject { ["week"]=Week,["ranking"]=new JArray(Ranking.Select(x=>x.View())),
                    ["excluded"]=new JArray(Excluded.Select(x=>new JObject { ["state"]=x.State,["type"]=x.Type,
                        ["good"]=x.Good,["why"]=x.Why })) };
                if(Why!=null)result["why"]=Why;
                result["nation"]=Nation;
                return result;
            }
        }
        readonly Summary summary;
        internal bool Deferred=>summary!=null;
        readonly NativeWorld w;
        readonly JObject scratch;
        readonly int n;
        readonly bool preview;
        readonly Recipes recipes;
        readonly GameTables t;
        readonly JArray ranking=new JArray(), excluded=new JArray();
        readonly Dictionary<int,Dictionary<int,string>> caps=new Dictionary<int,Dictionary<int,string>>();
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<GameTables,System.Collections.Concurrent.ConcurrentDictionary<string,int[]>> Possible=new();
        readonly System.Collections.Concurrent.ConcurrentDictionary<string,int[]> possible;
        sealed class Match { public JArray Goods; public double? Prior; }

        NativeInvestmentAudit(NativeWorld world,JObject buffer,int nation,bool isPreview)
        {
            w=world; scratch=buffer; n=nation; preview=isPreview;
            t=NativeData.Tables(w.Data); recipes=Recipes.Shared(t);
            possible=Possible.GetOrCreateValue(t);
#if !LEDGER_PARITY
            if(!preview && world.LiveAccounts)summary=new Summary { Nation=n,Week=Scalar.Integer(w.State["week"]) };
#endif
            Scan(n);
        }
        public static NativeInvestmentAudit Begin(NativeWorld w,JObject scratch,int n,string source)
        {
            if (source!="preview" && (source!="owners" || Scalar.OptionalInteger(w.State["setup"]?["player"])!=n)) return null;
            var audit=new NativeInvestmentAudit(w,scratch,n,source=="preview");
            scratch.RemoveAnnotations<NativeInvestmentAudit>();
            scratch.AddAnnotation(audit);
            return audit;
        }
        public void Scan(int h)
        {
            var markets=w.State["markets"];
            double[] bases=markets["base"] is JObject?w.Column<double>(markets["base"]):null;
            var prices=w.Column<double>(markets["price"]);
            for (int s=0;s<t["states"].Count;s++)
            {
                if (w.Column<int>(w.State["states"]["nation"])[s]!=h) continue;
                for (int g=0;g<t["goods"].Count;g++)
                {
                    int i=s*t["goods"].Count+g;
                    double b=bases?[i]??Scalar.OptionalReal(t["goods"][g]["basePrice"])??1;
                    if (!(b>0 && prices[i]>=1.75*b*(1-1e-9))) continue;
                    if (!caps.TryGetValue(s,out var ids)) caps[s]=ids=new Dictionary<int,string>();
                    ids[g]=Scalar.Text(t["goods"][g]["id"]);
                }
            }
        }
        static IEnumerable<int> Outputs(Recipe r) => (r?.Outputs??Array.Empty<Recipe.Flow>())
            .Where(o=>!o.IsService && o.PerCapacity>0).Select(o=>o.Index);
        public void Inspect(int s,string type,Recipe recipe,JObject c,string why)=>Inspect(s,type,recipe,c,why,null);

        internal void Inspect(int s,string type,Recipe recipe,JObject c,string why,Entry entry)
        {
            if (!caps.TryGetValue(s,out var local)) return;
            if (!possible.TryGetValue(type,out var list))
            {
                var outputs=Outputs(recipes.ForType(type));
                foreach (var row in t.Rows("methods").Where(m=>Scalar.Text(m["building"])==type))
                    outputs=outputs.Concat(Outputs(recipes.Find(Scalar.Text(row["id"]))));
                possible[type]=list=outputs.Distinct().ToArray();
            }
            var active=Outputs(recipe).Distinct().ToArray();
            if(entry!=null)entry.Goods=active.Where(local.ContainsKey).Select(g=>local[g]).ToArray();
            else if(c!=null)
            {
                var hits=new JArray(active.Where(local.ContainsKey).Select(g=>local[g]));
                if(hits.Count>0)c.AddAnnotation(new Match {Goods=hits});
            }
            foreach (int g in list)
            {
                if (!local.ContainsKey(g) || (c!=null || entry!=null) && active.Contains(g)) continue;
                if(summary!=null)
                {
                    summary.Excluded.Add((Scalar.Text(t["states"][s]["id"]),type,local[g],why??"different_output_method"));
                    continue;
                }
                excluded.Add(new JObject {["state"]=t["states"][s]["id"],["type"]=type,["good"]=local[g],
                    ["why"]=why??"different_output_method"});
            }
        }
        public void Changed(JObject c,double ret)
        {
            var hit=c.Annotation<Match>();
            if (hit!=null && !hit.Prior.HasValue && ret!=Scalar.Real(c["perUnit"]["ret"])) hit.Prior=ret;
        }
        // Method switches affect the optional disk diagnostic, never the campaign's ranking.
        public void Switch(JObject it,string outcome) { }
        public void Record(JObject c,string reason,JObject details=null,bool started=false)
        {
            var hit=c.Annotation<Match>();
            var row=new JObject {["state"]=t["states"][Scalar.Integer(c["state"])]["id"],["type"]=c["type"],
                ["goods"]=hit?.Goods??new JArray(),["why"]=reason,["selected"]=started};
            foreach (string key in new[]{"funding","priority","leg"}) if (c[key]!=null) row[key]=c[key];
            foreach (string key in new[]{"exp","cost","ret","T","hurdle"}) if (c["perUnit"][key]!=null) row[key]=c["perUnit"][key];
            if (hit?.Prior!=null) row["prior"]=hit.Prior.Value;
            ranking.Add(row);
        }
        internal void Record(NativeInvestment.Bid bid,PrivateQuotes.Quote quote,double variation,double score,string why,bool selected=false)
        {
            if(summary==null){Record(bid.Report,why,null,selected);return;}
            var item=bid.Display;
            item.State=Scalar.Text(t["states"][bid.State]["id"]);
            item.Type=bid.Type;item.Reason=why;item.Selected=selected;item.Leg=bid.Leg;
            item.Quote=quote;item.Variation=variation;item.Score=score;
            item.Exp=bid.Project.Exp;item.Cost=bid.Project.Cost;item.Time=bid.Project.Time;
            summary.Ranking.Add(item);
        }
        public void Finish(string why=null)
        {
            if(summary!=null)
            {
                summary.Why=why;
                w.FreightAudit?.Investment(summary.View());
                scratch.RemoveAnnotations<Summary>();
                scratch.AddAnnotation(summary);
                scratch.RemoveAnnotations<NativeInvestmentAudit>();
                return;
            }
            var result=new JObject {["week"]=w.State["week"],["ranking"]=ranking,["excluded"]=excluded};
            if (why!=null) result["why"]=why;
            if (preview) result["preview"]=true; else result["nation"]=n;
            if(!preview)w.FreightAudit?.Investment(result);
            scratch["ownerPlan"]=result;
            scratch.RemoveAnnotations<NativeInvestmentAudit>();
        }
    }
}
