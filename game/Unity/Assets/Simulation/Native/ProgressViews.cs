using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One instance per campaign. History belongs to the display and must never enter a save.
    public sealed partial class ProgressViews
    {
        readonly List<JObject> journal=new List<JObject>(), notices=new List<JObject>();
        readonly List<float?[]> history=new List<float?[]>();
        readonly SortedDictionary<int,double[]> years=new SortedDictionary<int,double[]>();
        static readonly string[] Series={"treasury","debt","ownersCash","conGov","conPriv"};
        static readonly string[] Scores={"weight","pros","welfare","knowledge","stability","destiny"};
        static readonly double[] Weights={.20,.20,.20,.15,.10,.15};
        NativeWorld world;
        JObject state, data;
        int n,week,start,year;
        string nation;
        void Bind(NativeWorld w,int player)
        {
            world=w; state=w.State; data=w.Data; n=player;
            week=(int)state["week"]; start=(int)state["startYear"]; year=start+week/52;
            nation=(string)data["nations"]["rows"][n]["id"];
        }
        static JObject Obj(JToken token) => token as JObject;
        static IEnumerable<JObject> Rows(JToken token) => (token as JArray)?.OfType<JObject>() ?? Enumerable.Empty<JObject>();
        static bool Exists(JToken value) => value!=null && value.Type!=JTokenType.Null;
        double At(JToken a,int i,double fallback=0)
        {
            if (a is JArray list) return (double?)list[i] ?? fallback;
            if (!(a is JObject)) return fallback;
            var array=world.Column(a);
            return i<0 || i>=array.Length ? fallback : Convert.ToDouble(array.GetValue(i));
        }
        JObject Lookup(string table,string id)
        {
            int? index=id==null?null:(int?)data[table]?["index"]?[id];
            return index.HasValue ? (JObject)data[table]["rows"][index.Value] : null;
        }
        bool Mine(JToken id) => id?.Type==JTokenType.Integer ? (int)id==n : (string)id==nation;
        static void Trim<T>(List<T> list,int limit)
        {
            if (list.Count>limit) list.RemoveRange(0,list.Count-limit);
        }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            Bind(w,n);
            var sample=new float?[5];
            for (int i=0;i<3;i++)
            {
                var column=state["nations"][Series[i]];
                if (Exists(column)) sample[i]=(float)At(column,n);
            }
            sample[3]=sample[4]=0;
            foreach (var site in Rows(Obj(state["invest"])?["constructionReceipts"] as JArray ?? state["sites"]))
            {
                if (At(state["states"]["nation"],(int)site["state"])!=n || (bool?)site["done"]==true ||
                    (bool?)site["abandoned"]==true || !((double?)site["payLast"]>0)) continue;
                int i=(int?)site["ownerType"]==4 && (string)site["purpose"]=="state" ? 3 : 4;
                sample[i]=(float)(sample[i].Value+(double)site["payLast"]);
            }
            var v=Obj(state["verdict"]);
            if ((history.Count==0 || new GameDate(week-1,start).MonthEnd) && week>=52 && v?["weight"]!=null)
            {
                years[year]=new[]{"total"}.Concat(Scores).Select(k=>At(v[k],n)).ToArray();
                if (years.Count>64) years.Remove(years.Keys.First());
            }
            history.Add(sample); Trim(history,52);
            // These two kinds have no independent notice or trade history.
            // Skip copies that both retention windows would immediately discard.
            var positions=reasons.Annotation<ReportEvent.Positions>();
            int ration=0,needs=0,index=0;
            if (positions==null && reasons.Count>4000)
                foreach (var row in Rows(reasons))
                {
                    string name=(string)row["kind"];
                    if (name=="ration") ration++;
                    if (name=="needs") needs++;
                }
            foreach (var r in Rows(reasons))
            {
                string kind=(string)r["kind"];
                if (positions==null && index<reasons.Count-4000 && ((kind=="ration" && ration-- > 1000) || (kind=="needs" && needs-- > 1000)))
                {
                    index++;
                    continue;
                }
                // The campaign releases this batch after publication. Public
                // callers and complete observers retain their own immutable copy.
                var copy=positions==null ? (JObject)r.DeepClone() : r;
                Remember(copy,positions==null ? index : positions[index]);
                index++;

                if (kind=="event" && Mine(Obj(r["actor"])?["id"]) && new[]{"choose","default","auto"}.Contains((string)r["act"]))
                {
                    string id=(string)r["target"]["id"], choice=(string)Rows(r["because"]).FirstOrDefault(b=>(string)b["factor"]=="choice")?["value"];
                    var opt=Options(id,null).FirstOrDefault(o=>(string)o["id"]==choice);
                    var notice=new JObject { ["nation"]=nation,["event"]=Title(id),["week"]=r["week"],["act"]=r["act"] };
                    if (choice!=null) notice["choice"]=(string)opt?["label"]??choice;
                    notice["ref"]=Reference(copy);
                    notices.Add(notice);
                }
            }
            Trim(journal,4000); foreach (var list in kept.Values) Trim(list,1000); Trim(notices,3);
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            Bind(w,n);
            if (panel?.StartsWith("ui/",StringComparison.Ordinal)==true)
            {
                string[] parts=panel.Substring(3).Split(new[]{'|'},2);
                string id=parts.Length==2?parts[1]:"";
                if (parts[0]=="log") Log(view,id);
                if (parts[0]=="gazette") { view["paper"]=Gazette(id); view["startYear"]=start; view["currentYear"]=year; }
                return;
            }
            var cards=OwnCards();
            var status=Status(cards);
            view["eventStatus"]=status;
            if (panel=="events") view["events"]=Cards(cards,status);
            if (panel=="verdict") view["verdict"]=Verdict();
            if (panel=="history")
            {
                var fields=new JObject();
                for (int i=0;i<Series.Length;i++) fields[Series[i]]=new JArray(history.Select(row=>(double?)row[i]));
                view["history"]=fields;
            }
        }
    }
}
