using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed class ResearchViews
    {
        static readonly string[] Colours = { "#c9a27a", "#8fb0cc", "#b994e0", "#8fae5a", "#e09a55", "#6fb6de", "#d8b45a", "#c8735a" };

        // Research has no view history. Queue edits are read from the live inbox on every inspection.
        public void Record(NativeWorld w, int n, JObject scratch, JArray reasons) { }

        public void Read(NativeWorld w, int n, string panel, JObject view)
        {
            if (panel != "research") return;
            var tables = NativeData.Tables(w.Data);
            var state = w.State;
            if (!(state["research"] is JObject r) || !tables.Has("techs"))
            {
                view["research"] = JValue.CreateNull();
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
            for (int i=0; i<techs.Count; i++)
            {
                var row = techs[i];
                int basis = (string)row["tier"] switch { "I" or "II" or "III"=>10000, "IV" or "V"=>12500, "VI"=>15000, _=>0 };
                if (basis == 0) continue;
                var rivals = new JArray();
                var sellers = new JArray();
                for (int m=0; m<nations.Count; m++)
                {
                    if (m==n || !Knows(m,i)) continue;
                    rivals.Add(Nation(m));
                    if (!Knows(n,i) && Number(state["nations"]["patents"],m,1)!=0 && Number(r["sells"],m,1)!=0)
                        sellers.Add(Nation(m));
                }
                var needs = (row["needs"] as JArray ?? new JArray()).Select(id=>techs.IndexOf((string)id)).Where(j=>j>=0).ToArray();
                int k = n*techs.Count+i;
                rows.Add(new JObject {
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
            view["research"] = new JObject {
                ["techs"]=rows, ["queue"]=queue, ["studying"]=studying, ["colours"]=colours,
                ["auto"]=auto, ["methods"]=methods, ["submitted"]=submitted, ["limit"]=4,
                ["rate"]=Number(r["rate"],n), ["cap"]=cap, ["pool"]=Number(r["pool"],n),
                ["royalty"]=.01, ["years"]=10, ["treasury"]=Number(state["nations"]["treasury"],n)
            };
        }
    }
}
