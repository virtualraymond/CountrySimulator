using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class MarketViews
    {
        readonly Queue<float[]> history=new Queue<float[]>();
        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            history.Enqueue(w.Column<double>(w.State["markets"]["price"]).Select(x=>(float)x).ToArray());
            if (history.Count>52) history.Dequeue();
        }

        public JArray Prices(int index,int weeks=52) =>
            new JArray(history.Skip(Math.Max(0,history.Count-weeks)).Select(row=>(double)row[index]));

        internal static JObject[] Services(GameTables tables) =>
            (tables.Has("services") ? tables.Rows("services") :
                tables.Rows("goods").Where(x=>(string)x["kind"] is "freight" or "service")).ToArray();

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            // Navigate appends a selection separator even when no item is selected.
            if (panel?.StartsWith("ui/",StringComparison.Ordinal)==true) panel=panel.Split('|')[0];
            if (!string.IsNullOrEmpty(panel) && panel is not ("markets" or "ui/olmarket" or "ui/olgoods")) return;
            var t=NativeData.Tables(w.Data);
            var s=w.State;
            var owners=w.Column<int>(s["states"]["nation"]);
            var states=Enumerable.Range(0,owners.Length).Where(i=>owners[i]==n).ToArray();
            int width=t["goods"].Count;
            var m=s["markets"];
            var stocks=s["stocks"];
            var price=w.Column<double>(m["price"]);
            var supply=w.Column<double>(m["supply"]);
            var demand=w.Column<double>(m["demand"]);
            if (panel!="markets")
            {
                var items=new JArray();
                if (string.IsNullOrEmpty(panel))
                {
                    view["outliner"] ??= new JObject();
                    view["outliner"]["goods"]=items;
                }
                else { view["commodities"]=items; view["sites"]=new JArray(); }
                if (states.Length==0) return;
                string capital=(string)t["nations"][n]["capital"];
                int cap=capital==null ? -1 : t["states"].IndexOf(capital);
                if (!states.Contains(cap)) cap=states[0];
                if (!string.IsNullOrEmpty(panel)) view["capital"]=t["states"][cap]["id"];
                var shelf=w.Column<double>(stocks["qty"]);
                var inputs=stocks["inQty"]==null?null:w.Column<double>(stocks["inQty"]);
                var store=w.Column<double>(stocks["store"]);
                var bases=w.Column<double>(m["base"]);
                for (int g=0;g<width;g++)
                {
                    var good=t["goods"][g];
                    if (!t.Has("services") && (string)good["kind"] is "service" or "freight") continue;
                    int idx=cap*width+g;
                    double sold=0,bought=0,stock=0;
                    foreach (int state in states)
                    {
                        int i=state*width+g;
                        sold+=supply[i]; bought+=demand[i]; stock+=shelf[i]+(inputs?[i]??0)+store[i];
                    }
                    items.Add(new JObject { ["id"]=good["id"], ["name"]=string.IsNullOrEmpty((string)good["name"])?good["id"]:good["name"],
                        ["price"]=price[idx], ["base"]=bases[idx], ["supply"]=sold, ["demand"]=bought, ["stock"]=stock });
                }
                return;
            }

            JArray Local(Array data,int stride)
            {
                var list=new JArray();
                foreach (int state in states)
                    for (int i=state*stride;i<(state+1)*stride && i<data.Length;i++) list.Add(new JValue(data.GetValue(i)));
                return list;
            }
            var markets=new JObject();
            view["markets"]=markets;
            markets["weekly"]=new JArray(states.SelectMany(state=>Enumerable.Range(0,width).Select(g=>Prices(state*width+g))));
            string[] keys={"price","base","supply","demand","fill","band"};
            foreach (var field in keys) markets[field]=Local(w.Column(m[field]),width);
            var inventory=new JObject();
            var flows=s["flows"];
            void Stock(string name,JToken token)
            {
                if (token!=null && token.Type!=JTokenType.Null) inventory[name]=Local(w.Column(token),width);
            }
            Stock("shelf",stocks["qty"]); Stock("inputs",stocks["inQty"]); Stock("stores",stocks["store"]);
            Stock("spoiled",flows["spoiled"]); Stock("made",flows["made"]); Stock("pipeline",s["invest"]?["pipeline"]);

            var incoming=new Dictionary<int,List<JToken>>();
            var imports=new double[price.Length];
            var exports=new double[price.Length];
            bool Blocked(JToken r) => r["blocked"]?.Type switch {
                JTokenType.String => !string.IsNullOrEmpty((string)r["blocked"]),
                JTokenType.Boolean or JTokenType.Integer or JTokenType.Float => (bool)r["blocked"],
                null or JTokenType.Null => false, _=>true };
            foreach (var r in s["trade"]?["routes"] as JArray ?? new JArray())
            {
                int src=(int)r["src"], dst=(int)r["dst"], good=(int)r["good"];
                bool from=src>=0 && src<owners.Length && owners[src]==n, to=dst>=0 && dst<owners.Length && owners[dst]==n;
                if (to)
                {
                    int i=dst*width+good;
                    if (!incoming.TryGetValue(i,out var list)) incoming[i]=list=new List<JToken>();
                    list.Add(r);
                }
                if (Blocked(r) || !((double?)r["avg"]>0) || from==to) continue;
                if (from) exports[src*width+good]+=(double)r["avg"];
                else imports[dst*width+good]+=(double)r["avg"];
            }
            inventory["imports"]=Local(imports,width); inventory["exports"]=Local(exports,width);
            var losses=new JArray();
            var fill=w.Column<double>(m["fill"]);
            for (int local=0;local<states.Length;local++)
            for (int g=0;g<width;g++)
            {
                int i=states[local]*width+g;
                double lost=demand[i]*Math.Max(0,1-fill[i]);
                if (!(lost>0) || lost<demand[i]*.005) continue;
                incoming.TryGetValue(i,out var routes);
                routes ??= new List<JToken>();
                var live=routes.Where(r=>!Blocked(r) && ((double?)r["flow"]>.01 || (double?)r["target"]>.01 || (double?)r["order"]>.01)).ToArray();
                double Sum(string field) => live.Sum(r=>(double?)r[field]??0);
                var blocked=routes.FirstOrDefault(Blocked);
                double flow=Sum("flow"), target=Sum("target"), order=Sum("order");
                string cause=blocked!=null && flow<.01 ? "Blocked" : live.Length==0 ? "No route" :
                    order>.01 && Sum("bought")<order*.95 ? "Supply short" : target>.01 && flow<target*.9 ? "Growing" : "At capacity";
                losses.Add(new JObject { ["state"]=local, ["g"]=g, ["lost"]=lost, ["worth"]=lost*price[i],
                    ["cause"]=cause, ["block"]=cause=="Blocked"?blocked["blocked"]:null });
            }
            var output=new double[owners.Length];
            foreach (var b in s["buildings"])
            {
                int state=(int)b["state"];
                if (owners[state]==n) output[state]+=((double?)b["acct"]?["revenue"]??0)-((double?)b["acct"]?["inputs"]??0);
            }
            var rows=Services(t);
            var service=new JObject();
            foreach (var key in keys)
                if (s["services"]?[key]!=null) service[key]=Local(w.Column(s["services"][key]),rows.Length);
            service["rows"]=new JArray(rows.Select(row=>new JObject { ["id"]=row["id"],
                ["name"]=row["name"]??t.Find("goods",(string)row["id"])?["name"]??row["id"] }));
            var rank=new JArray();
            var made=flows["made"]==null?supply:w.Column<double>(flows["made"]);
            for (int g=0;g<width;g++)
            {
                var totals=new Dictionary<int,double>();
                for (int state=0;state<owners.Length;state++)
                {
                    int owner=owners[state];
                    totals.TryGetValue(owner,out double before);
                    totals[owner]=before+made[state*width+g];
                }
                totals.TryGetValue(n,out double mine);
                rank.Add(mine>0 ? new JObject { ["rank"]=1+totals.Values.Count(x=>x>mine),["share"]=mine/totals.Values.Sum() } : null);
            }
            view["marketUI"]=new JObject { ["output"]=Local(output,1), ["stocks"]=inventory, ["service"]=service, ["rank"]=rank,
                ["losses"]=losses, ["food"]=Food(w,n,states,t), ["terms"]=Terms(w,n,t),
                ["makers"]=Makers(w,n,t,owners) };
        }

        static JArray Makers(NativeWorld w, int n, GameTables t, int[] owners)
        {
            var sites = ((JArray)w.State["buildings"]).Where(b => owners[(int)b["state"]] == n)
                .GroupBy(b => (string)b["type"]).ToDictionary(g => g.Key, g => g.Count());
            var goods = t["goods"];
            var rows = Enumerable.Range(0, goods.Count).Select(_ => new List<JObject>()).ToArray();
            foreach (var name in new[] { "methods", "methodsteps" })
            {
                if (!t.Has(name)) continue;
                foreach (var method in t.Rows(name))
                {
                    string type = (string)method["building"];
                    var products = name == "methods" ? method["outputs"] : (method["delta"] as JObject)?["outputs"];
                    if (string.IsNullOrEmpty(type) || !(products is JArray items)) continue;
                    foreach (var item in items)
                    {
                        int g = goods.IndexOf((string)item["good"]);
                        if (g < 0 || !((double?)item["qty"] > 0)) continue;
                        var row = rows[g].FirstOrDefault(r => (string)r["type"] == type);
                        if (row == null)
                        {
                            row = new JObject { ["type"] = type, ["open"] = false, ["sites"] = sites.GetValueOrDefault(type) };
                            rows[g].Add(row);
                        }
                        if (!(bool)row["open"]) row["open"] = !t.Has("techs") || NativeMethodGates.StepOpen(w,t,n,method);
                    }
                }
            }
            return new JArray(rows.Select(group => new JArray(group.OrderByDescending(r => (int)r["sites"]))));
        }

        static double At(NativeWorld w,JToken col,int i,double fallback=0)
        {
            if (col==null || col.Type==JTokenType.Null) return fallback;
            if (col is JArray list) return (double?)list[i]??fallback;
            return Convert.ToDouble(w.Column(col).GetValue(i));
        }

        static JArray Food(NativeWorld w,int n,int[] states,GameTables t)
        {
            var food=new JArray();
            var s=w.State;
            var h=s["households"];
            if (s["markets"]["hhFill"]==null || h?["heads"]==null) return food;
            int staple=t["goods"].IndexOf("grain");
            foreach (var item in t.Find("needs","staple_food")?["goods"] as JArray ?? new JArray())
            {
                string id=(string)item["good"];
                if (id!="service" && t.Find("services",id)!=null) break;
                int g=t["goods"].IndexOf(id);
                if (g>=0) { staple=g; break; }
            }
            var people=w.Column<double>(h["heads"]);
            int width=people.Length/(int)s["dims"]["nStates"];
            double law=Math.Max(0,Math.Min(3,At(w,s["nations"]["poorRelief"],n)));
            double size=At(w,s["socsec"]?["size"],n,2);
            double level=size<=0 ? 0 : Math.Max(1,Math.Min(5,size));
            double bonus=At(w,s["health"]?["food"],n)+(law==0 ? 0 : level*(law==3?.03:.02));
            foreach (int state in states)
            {
                double heads=0, starving=0, fed=0;
                for (int p=0;p<width;p++)
                {
                    int i=state*width+p;
                    double count=people[i];
                    if (count<=0) continue;
                    heads+=count;
                    fed+=count*At(w,h["foodFill"],i);
                    if (h["fE"]!=null && At(w,h["fE"],i)+bonus<.4) starving+=count;
                }
                double fallback=staple<0?1:At(w,s["markets"]["hhFill"],state*t["goods"].Count+staple);
                food.Add(new JObject { ["heads"]=heads, ["starving"]=starving, ["famine"]=At(w,s["pop"]?["famState"],state)!=0,
                    ["fed"]=heads>0 ? fed/heads : fallback });
            }
            return food;
        }

        static JObject Terms(NativeWorld w,int n,GameTables t)
        {
            var terms=new JObject();
            var s=w.State;
            if (s["trade"]==null) return terms;
            var nat=s["nations"];
            int law=(int)At(w,nat["tariffLevel"],n);
            int width=t["goods"].Count;
            foreach (bool import in new[]{true,false})
            {
                string field=import?"tariffImp":"tariffExp";
                double tax=law==1 ? (import?.5:.2) : law==2 ? .5 : 0;
                double subsidy=law==1 && import ? .2 : .5;
                var levels=new JArray();
                for (int g=0;g<width;g++)
                {
                    int i=n*width+g;
                    int week=(int)At(w,nat[field+"Wk"],i,-1000000), age=(int)s["week"]-week;
                    bool recent=week>-1000000 && age<13;
                    levels.Add(new JObject { ["level"]=At(w,nat[field],i,tax>0?1:0), ["locked"]=recent && age>1,
                        ["until"]=recent ? (int?)(week+13) : null, ["undoUntil"]=recent && age<=1 ? (int?)(week+1) : null });
                }
                terms[import?"import":"export"]=new JObject { ["levels"]=levels,
                    ["rates"]=new JArray(subsidy,subsidy*.5,subsidy*.25,0,tax*.25,tax*.5,tax) };
            }
            foreach (var cmd in w.Inbox)
            {
                if ((string)cmd["nation"]!=(string)t["nations"][n]["id"] || (string)cmd["kind"]!="setTariffLevel") continue;
                var a=cmd["args"];
                string dir=(string)a?["dir"], good=(string)a?["good"];
                if (dir==null || good==null) continue;
                int g=t["goods"].IndexOf(good);
                if (g>=0 && terms[dir]!=null) terms[dir]["levels"][g]["pending"]=a["level"];
            }
            return terms;
        }
    }
}
