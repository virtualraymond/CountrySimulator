using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class NativeInvestmentAudit
    {
        readonly NativeWorld w;
        readonly JObject scratch;
        readonly int n;
        readonly bool preview;
        readonly Recipes recipes;
        readonly GameTables t;
        readonly JArray ranking=new JArray(), excluded=new JArray();
        readonly Dictionary<int,Dictionary<int,string>> caps=new Dictionary<int,Dictionary<int,string>>();
        readonly Dictionary<string,int[]> possible=new Dictionary<string,int[]>();
        sealed class Match { public JArray Goods; public double? Prior; }

        NativeInvestmentAudit(NativeWorld world,JObject buffer,int nation,bool isPreview)
        {
            w=world; scratch=buffer; n=nation; preview=isPreview;
            t=NativeData.Tables(w.Data); recipes=new Recipes(t);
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
        public void Inspect(int s,string type,Recipe recipe,JObject c,string why)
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
            var hits=new JArray(active.Where(local.ContainsKey).Select(g=>local[g]));
            if (c!=null && hits.Count>0) c.AddAnnotation(new Match {Goods=hits});
            foreach (int g in list)
            {
                if (!local.ContainsKey(g) || c!=null && active.Contains(g)) continue;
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
        public void Finish(string why=null)
        {
            var result=new JObject {["week"]=w.State["week"],["ranking"]=ranking,["excluded"]=excluded};
            if (why!=null) result["why"]=why;
            if (preview) result["preview"]=true; else result["nation"]=n;
            scratch["ownerPlan"]=result;
            scratch.RemoveAnnotations<NativeInvestmentAudit>();
        }
    }
}
