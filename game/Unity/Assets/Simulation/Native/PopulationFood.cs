using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static class PopulationFood
    {
        static double At(NativeWorld w,JToken col,int i,double fallback=0)
        {
            if (!(col is JObject) || i<0) return fallback;
            var a=w.Column(col);
            return i<a.Length ? Convert.ToDouble(a.GetValue(i)) : fallback;
        }

        public static JObject Read(NativeWorld w,int n,string panel,Dictionary<string,double[]> purchases)
        {
            var t=NativeData.Tables(w.Data);
            var s=w.State; var h=s["households"]; var m=s["markets"];
            int G=t["goods"].Count, P=t.Has("professions") ? t["professions"].Count : 0;
            string Name(string table,int i) => i>=0 && i<t[table].Count ?
                (string)t[table][i]["name"]??(string)t[table][i]["id"] : i.ToString();
            var states=new List<JObject>();
            for (int i=0;i<t["states"].Count;i++)
            {
                int owner=(int)At(w,s["states"]["nation"],i);
                double step=Math.Max(0,Math.Min(3,At(w,s["nations"]["poorRelief"],owner)));
                double size=At(w,s["socsec"]?["size"],owner,2);
                double bonus=At(w,s["health"]?["food"],owner)+(step<=0 || size<=0 ? 0 : Math.Max(1,Math.Min(5,size))*(step==3?.03:.02));
                double pop=0,starve=0,severe=0,fed=0;
                for (int p=0;p<P;p++)
                {
                    int k=i*P+p;
                    double heads=At(w,h["heads"],k);
                    if (heads<=0) continue;
                    pop+=heads;
                    fed+=heads*At(w,h["foodFill"],k);
                    double fill=At(w,h["fE"],k,1)+bonus;
                    if (s["pop"] is JObject && fill<.4) starve+=heads;
                    if (s["pop"] is JObject && fill<.2) severe+=heads;
                }
                if (pop<=0) continue;
                var row=new JObject { ["s"]=i,["id"]=t["states"][i]["id"],["name"]=Name("states",i),
                    ["nation"]=owner,["people"]=pop,["starve"]=starve/pop,["severe"]=severe/pop,
                    ["famine"]=At(w,s["pop"]?["famState"],i)>0?1:0 };
                if (m["hhFill"] is JObject) row["fed"]=fed/pop;
                states.Add(row);
            }
            var parts=(panel??"").Split('|');
            string scope=parts.ElementAtOrDefault(1), state=parts.ElementAtOrDefault(2);
            bool all=scope=="all";
            int country=int.TryParse(scope,out int selected)?selected:n;
            var pool=states.Where(x=>all || (int)x["nation"]==country).ToList();
            if (!pool.Any(x=>(string)x["id"]==state)) state=null;
            var sel=pool.Where(x=>state==null || (string)x["id"]==state).ToList();
            var nations=states.Select(x=>(int)x["nation"]).Distinct().OrderBy(i=>i==n?0:1)
                .ThenBy(i=>Name("nations",i),StringComparer.CurrentCulture)
                .Select(i=>new JObject { ["n"]=i,["name"]=Name("nations",i) });
            var rows=new JArray(); var contribution=new JArray();
            var goods=t.Rows("needs").FirstOrDefault(r=>(string)r["id"]=="staple_food")?["goods"] as JArray;
            double[] qty=null;
            purchases?.TryGetValue("qtyS",out qty);
            double total=0;
            foreach (var item in goods??new JArray())
            {
                string id=(string)item["good"];
                int g=t["goods"].IndexOf(id);
                string name=g>=0 ? Name("goods",g) : id;
                double sell=0,buy=0,pw=0,pn=0,px=0,bought=0;
                int pu=0;
                bool ration=false;
                if (g>=0) foreach (var row in sel)
                {
                    int i=(int)row["s"]*G+g;
                    double d=At(w,m["demand"],i), price=At(w,m["price"],i);
                    sell+=At(w,m["supply"],i); buy+=d;
                    ration|=At(w,m["band"],i)>0;
                    if (!double.IsNaN(price) && !double.IsInfinity(price)) { pw+=d; pn+=d*price; pu++; px+=price; }
                    if (qty?[i]>0) bought+=qty[i];
                }
                rows.Add(new JObject { ["id"]=id,["name"]=name,["price"]=pw>0 ? pn/pw : pu>0 ? px/pu : (double?)null,
                    ["sell"]=sell,["buy"]=buy,["balance"]=sell-buy,["short"]=ration,["priced"]=buy>0 && sell<buy*.98 && !ration });
                contribution.Add(new JObject { ["id"]=id,["name"]=name,["qty"]=bought });
                total+=bought;
            }
            foreach (var row in contribution)
            {
                row["share"]=total>0 ? (double)row["qty"]/total : 0;
                if (total<=0) row["qty"]=null;
            }
            double people=sel.Sum(x=>(double)x["people"]), hungry=sel.Sum(x=>(double)x["starve"]*(double)x["people"]);
            double worst=sel.Sum(x=>(double)x["severe"]*(double)x["people"]);
            var starving=sel.Where(x=>(double)x["starve"]>0).OrderByDescending(x=>(int)x["famine"])
                .ThenByDescending(x=>(double)x["people"]*(double)x["starve"]).ToList();
            string target=state??(string)starving.FirstOrDefault()?["id"];
            var triage=PopulationTriage.Read(w,n,purchases);
            return new JObject {
                ["me"]=n,["filter"]=new JObject { ["country"]=all ? "all" : int.TryParse(scope,out _) ? new JValue(country) : "own",["state"]=state },
                ["nations"]=new JArray(nations),["pool"]=new JArray(pool),
                ["ownFamine"]=states.Count(x=>(int)x["nation"]==n && (int)x["famine"]>0),
                ["famineNames"]=new JArray(sel.Where(x=>(int)x["famine"]>0).Select(x=>x["name"])),
                ["rows"]=rows,["contribution"]=contribution,["haveBought"]=total>0,
                ["donut"]=new JObject { ["people"]=people,["none"]=Math.Max(0,people-hungry),["mild"]=Math.Max(0,hungry-worst),["severe"]=worst },
                ["starving"]=new JArray(starving),["harvest"]=Harvest(w,sel),["triage"]=triage,["target"]=target,
                ["targetTriage"]=triage.FirstOrDefault(x=>(string)x["state"]==target),
                ["scopeName"]=state!=null ? (string)sel[0]["name"] : all ? "all countries" : Name("nations",country) };
        }

        static JArray Harvest(NativeWorld w,List<JObject> sel)
        {
            var result=new JArray();
            if (!(w.State["harvest"] is JObject hv) || (bool?)hv["on"]!=true || sel.Count==0) return result;
            void Add(string key,string name,string icon,int count,double amount)
            {
                var r=result.FirstOrDefault(x=>(string)x["key"]==key);
                if (r==null)
                {
                    r=new JObject { ["key"]=key,["name"]=name,["icon"]=icon,["states"]=0,["intensity"]=0 };
                    result.Add(r);
                }
                r["states"]=(int)r["states"]+count;
                r["intensity"]=(double)r["intensity"]+amount*count;
            }
            string[] disasters={"","Flood","Drought","Frost"};
            foreach (var row in sel)
            {
                int i=(int)row["s"], d=(int)At(w,hv["disaster"],i);
                if (d>0 && d<disasters.Length)
                    Add(disasters[d].ToLowerInvariant(),disasters[d],"warning",1,(At(w,hv["dMult"],i)-1)*100);
                double q=At(w,hv["q"],i,1);
                if (q<=.95) Add("poor","Poor harvest","grain",1,(q-1)*100);
            }
            int regime=(int?)hv["regime"]??0;
            if (regime==1 || regime==2) Add(regime==1?"wet":"dry",regime==1?"Wet run of years":"Dry run of years","weather",sel.Count,-10);
            if ((int?)hv["blightGood"]>=0)
            {
                var good=NativeData.Tables(w.Data)["goods"][(int)hv["blightGood"]];
                Add("blight","Blight ("+((string)good["name"]??(string)good["id"])+")","warning",sel.Count,(.65-1)*100);
            }
            foreach (var r in result) r["intensity"]=(double)r["intensity"]/(int)r["states"];
            return result;
        }
    }
}
