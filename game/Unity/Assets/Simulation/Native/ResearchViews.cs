using System;
using System.Collections.Generic;
using System.Linq;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class ResearchViews
    {
        static readonly string[] Colours = { "#c9a27a", "#8fb0cc", "#b994e0", "#8fae5a", "#e09a55", "#6fb6de", "#d8b45a", "#c8735a" };

        readonly string directory;
        readonly Dictionary<int,HashSet<string>> seen = new Dictionary<int,HashSet<string>>();
        readonly Dictionary<int,List<string>> history = new Dictionary<int,List<string>>();
        public ResearchViews(string directory) { this.directory=directory; }

        JObject Catalog(NativeWorld w)
        {
            string path=Path.Combine(directory,"aurelith.trees.json");
            if (!File.Exists(path)) return null;
            var source=GameTables.ReadJson(File.ReadAllText(Path.Combine(directory,"aurelith.runtime.json")));
            var catalog=new JObject();
            var rows=new JArray();
            foreach (var row in source["techs"]["rows"])
            {
                string id=(string)row["id"];
                catalog[id]=row;
                if ((string)row["tier"]=="retired") continue;
                var needs=row["needs"] as JArray ?? new JArray();
                var entry=new JObject { ["id"]=id, ["known"]=false, ["open"]=false, ["needs"]=needs, ["missing"]=needs,
                    ["items"]=w.Data["techUnlocks"][id], ["holders"]=new JArray(), ["rivals"]=new JArray() };
                int basis=Basis(row);
                if (basis!=0) entry["base"]=basis;
                rows.Add(entry);
            }
            return new JObject { ["catalog"]=catalog, ["trees"]=GameTables.ReadJson(File.ReadAllText(path)),
                ["techs"]=rows, ["queue"]=new JArray(), ["recent"]=new JArray(), ["limit"]=4, ["auto"]=false, ["methods"]=false };
        }
        static int Basis(JToken row) => (string)row["tier"] switch { "I" or "II" or "III"=>10000, "IV" or "V"=>12500, "VI"=>15000, _=>0 };

        // Price the same technique cards as the building desk, at full capacity and today's local wages.
        static Dictionary<string,JArray> Economy(NativeWorld w,int n,GameTables tables,byte[] known)
        {
            var result=new Dictionary<string,JArray>();
            if (!tables.Has("methods")) return result;
            var recipes=new Recipes(tables);
            var methods=new ProductionMethods(tables);
            var state=w.State;
            var owners=w.Column(state["states"]["nation"]);
            var prices=w.Column<double>(state["markets"]["price"]);
            var wages=w.Column<double>(state["labour"]["wage"]);
            var services=state["services"] is JObject svc && svc["price"] is JObject sp ? w.Column<double>(sp) : Array.Empty<double>();
            int ng=(int)state["dims"]["nGoods"], np=(int)w.Data["labourParams"]["nP"], generic=(int)w.Data["labourParams"]["generic"];
            int count=tables["techs"].Count;
            var local=state["buildings"].Where(b=>(bool?)b["closed"]!=true && (bool?)b["plot"]!=true &&
                Convert.ToInt32(owners.GetValue((int)b["state"]))==n).ToLookup(b=>(string)b["type"]);
            double Profit(JToken bd,JObject initial,string id)
            {
                int s=(int)bd["state"];
                var parts=(JObject)initial.DeepClone();
                parts["technique"]=id;
                for (int pass=0; pass<6; pass++)
                {
                    var bad=new List<JToken>();
                    foreach (var prop in parts.Properties().Skip(1))
                    {
                        var row=tables.Find(prop.Name=="technique"?"methods":"methodsteps",(string)prop.Value);
                        foreach (var gate in row?["gates"] as JArray ?? new JArray())
                        {
                            string g=(string)gate["group"];
                            var choice=tables.Find(g=="technique"?"methods":"methodsteps",(string)parts[g]);
                            if (((int?)choice?[g=="technique"?"order":"step"] ?? 0)<(int)gate["min"]) bad.Add(gate);
                        }
                    }
                    if (bad.Count==0) break;
                    foreach (var gate in bad)
                    {
                        string g=(string)gate["group"];
                        var up=tables.Rows("methodsteps").Where(x=>(string)x["building"]==(string)bd["type"] && (string)x["group"]==g &&
                            (int)x["step"]>=(int)gate["min"]).OrderBy(x=>(int)x["step"]).FirstOrDefault();
                        if (up!=null) parts[g]=up["id"];
                    }
                }
                string mix=id;
                foreach (var p in parts.Properties().Skip(2))
                    if ((int?)tables.Find("methodsteps",(string)p.Value)?["step"]>0) mix+="+"+(string)p.Value;
                var recipe=recipes.Find(mix) ?? recipes.Find(id);
                var location=tables["states"][s];
                double factor=!recipe.YieldApplies ? 1 : state["states"]["fertility"] is JObject f ? w.Column<double>(f)[s]
                    : (double?)location["farmYield"] ?? (double?)location["fertility"] ?? 1;
                double Price(Recipe.Flow flow)
                {
                    if (!flow.IsService) return prices[s*ng+flow.Index];
                    int i=s*(services.Length/owners.Length)+flow.Index;
                    return i>=0 && i<services.Length ? services[i] : 0;
                }
                double capacity=(double)bd["capacity"], revenue=0, cost=0, pay=0;
                foreach (var x in recipe.Outputs) revenue+=x.PerCapacity*capacity*factor*Price(x);
                foreach (var x in recipe.Inputs) cost+=x.PerCapacity*capacity*Price(x);
                foreach (var x in recipe.Staff) pay+=x.PerCapacity*capacity*wages[s*np+(x.Profession<0?generic:x.Profession)];
                return revenue-cost-pay;
            }
            foreach (var row in tables.Rows("methods"))
            {
                if (!(row["needs"] is JArray needs) || needs.Count==0) continue;
                string id=(string)row["id"];
                int sites=0,better=0;
                double gain=0;
                foreach (var bd in local[(string)row["building"]])
                {
                    var p=methods.Parts((string)bd["method"]);
                    if (p==null || (string)p["technique"]==id) continue;
                    sites++;
                    double delta=Profit(bd,p,id)-Profit(bd,p,(string)p["technique"]);
                    if (delta>0) { better++; gain+=delta; }
                }
                if (sites==0) continue;
                foreach (string tech in needs)
                {
                    if (!result.TryGetValue(tech,out var items)) result[tech]=items=new JArray();
                    var missing=needs.Values<string>().Where(t=>t!=tech && (tables["techs"].IndexOf(t)<0 || known[n*count+tables["techs"].IndexOf(t)]==0));
                    items.Add(new JObject { ["method"]=id, ["name"]=row["name"], ["building"]=row["building"], ["sites"]=sites,
                        ["better"]=better, ["gain"]=gain, ["canSwitch"]=better, ["alsoNeeds"]=new JArray(missing) });
                }
            }
            return result;
        }

        // Track discoveries only on visits to this desk. Queue edits come from the live inbox.
        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons) { }

        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            if (panel != "research") return;
            var tables = NativeData.Tables(w.Data);
            var state = w.State;
            if (!(state["research"] is JObject r) || !tables.Has("techs"))
            {
                view["research"] = Catalog(w);
                return;
            }
            var techs = tables["techs"];
            var nations = tables["nations"];
            var known = w.Column<byte>(state["nations"]["tech"]);
            var q = w.Column<short>(r["queue"]);
            var cost = w.Column<double>(r["cost"]);
            var prog = w.Column<double>(r["prog"]);
            bool Knows(int nation, int tech) => known[nation*techs.Count+tech] == 1;
            string Id(int tech) => (string)techs[tech]["id"];
            string Nation(int i) => (string)nations[i]["id"];
            double Number(JToken column, int index, double fallback=0) => column is JObject
                ? Convert.ToDouble(w.Column(column).GetValue(index)) : column is JArray list && index<list.Count ? (double?)list[index] ?? fallback : fallback;
            var pending = new HashSet<string>();
            foreach (var order in r["orders"] as JArray ?? new JArray())
                if ((int)order["nation"] == n) pending.Add(Id((int)order["tech"]));
            var queue = new JArray();
            for (int i=0; i<4; i++) if (q[4*n+i]>=0) queue.Add(Id(q[4*n+i]));
            string studying = q[4*n] >= 0 ? Id(q[4*n]) : null;
            bool auto = Number(r["auto"],n)!=0, methods = Number(r["autoPM"],n)!=0, submitted = false;
            foreach (var cmd in w.Inbox)
            {
                if ((string)cmd["nation"] != Nation(n) || (string)cmd["src"] == "ai") continue;
                var args = cmd["args"];
                switch ((string)cmd["kind"])
                {
                    case "researchQueue":
                        if (!(args?["ids"] is JArray ids)) continue;
                        queue = (JArray)ids.DeepClone();
                        break;
                    case "setResearchAuto": auto = (bool?)args?["on"] == true; break;
                    case "setAutoMethods": methods = (bool?)args?["on"] == true; break;
                    case "buyLicence": pending.Add((string)args?["tech"]); break;
                    default: continue;
                }
                submitted = true;
            }

            int year = new GameDate((int)state["week"],(int?)state["startYear"] ?? 1836).Year;
            var colours = new JArray(nations.Rows.Select((row,i)=>(string)row["colour"] ?? Colours[i%Colours.Length]));
            var par = Number(state["nations"]["par"],n,1);
            var rows = new JArray();
            var economy=Economy(w,n,tables,known);
            var now=new HashSet<string>();
            seen.TryGetValue(n,out var last);
            if (!history.TryGetValue(n,out var recent)) history[n]=recent=new List<string>();
            for (int i=0; i<techs.Count; i++)
            {
                var row = techs[i];
                int basis = Basis(row);
                if (basis == 0) continue;
                if (Knows(n,i))
                {
                    now.Add(Id(i));
                    if (last!=null && !last.Contains(Id(i))) recent.Insert(0,Id(i));
                }
                var holders = new JArray();
                var rivals = new JArray();
                var sellers = new JArray();
                for (int m=0; m<nations.Count; m++)
                {
                    if (!Knows(m,i)) continue;
                    holders.Add(Nation(m));
                    if (m==n) continue;
                    rivals.Add(Nation(m));
                    if (!Knows(n,i) && Number(state["nations"]["patents"],m,1)!=0 && Number(r["sells"],m,1)!=0)
                        sellers.Add(Nation(m));
                }
                var needs = (row["needs"] as JArray ?? new JArray()).Select(id=>techs.IndexOf((string)id)).Where(j=>j>=0).ToArray();
                int k = n*techs.Count+i;
                rows.Add(new JObject {
                    ["holders"]=holders, ["items"]=w.Data["techUnlocks"][Id(i)], ["economy"]=economy.TryGetValue(Id(i),out var estimates)?estimates:new JArray(),
                    ["id"]=Id(i), ["rivals"]=rivals, ["ahead"]=studying==Id(i) && year<(int?)row["decade"],
                    ["known"]=Knows(n,i), ["open"]=Innovation.Researchable(techs,known,n,i),
                    ["needs"]=new JArray(needs.Select(Id)), ["missing"]=new JArray(needs.Where(j=>!Knows(n,j)).Select(Id)),
                    ["base"]=basis, ["cost"]=cost[k], ["progress"]=prog[k], ["price"]=.4*basis*3/(par==0?1:par),
                    ["pending"]=pending.Contains(Id(i)), ["sellers"]=sellers
                });
            }
            var owners = w.Column(state["states"]["nation"]);
            var pop = w.Column<double>(state["households"]["pop"]);
            var lit = w.Column<double>(r["lit"]);
            double people=0, literate=0;
            for (int s=0; s<owners.Length; s++) if (Convert.ToInt32(owners.GetValue(s))==n)
            {
                people += pop[s]*1000;
                literate += pop[s]*1000*lit[s];
            }
            double cap = Innovation.InnovationCap(people>0 ? 100*literate/people : 0);
            if (state["diplo"] is JObject diplomacy && diplomacy["blocs"] is JArray blocs)
            {
                var leader = Number(diplomacy["union"],n,-1);
                var bloc = leader>=0 ? blocs.FirstOrDefault(b=>(int)b["leader"]==leader) : null;
                if ((int?)bloc?["principles"]?["advanced_research"] == 3 && state["schools"] is JObject schools)
                {
                    double size = Number(schools["size"],n);
                    if (size>0) cap += 5*Math.Max(1,Math.Min(5,size));
                }
            }
            seen[n]=now;
            if (recent.Count>6) recent.RemoveRange(6,recent.Count-6);
            view["research"] = new JObject {
                ["recent"]=new JArray(recent),
                ["techs"]=rows, ["queue"]=queue, ["studying"]=studying, ["colours"]=colours,
                ["auto"]=auto, ["methods"]=methods, ["submitted"]=submitted, ["limit"]=4,
                ["rate"]=Number(r["rate"],n), ["cap"]=cap, ["pool"]=Number(r["pool"],n),
                ["royalty"]=.01, ["years"]=10, ["treasury"]=Number(state["nations"]["treasury"],n)
            };
        }
    }
}
