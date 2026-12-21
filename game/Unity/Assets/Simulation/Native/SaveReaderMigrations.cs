using System;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeSaveReader
    {
        static void Early(JObject state,int professions,JObject rules)
        {
            var nat=(JObject)state["nations"];
            if (nat?["lastDefault"]!=null && nat["debt"]!=null && nat["serviceYear"]!=null && nat["revenueYear"]!=null)
            {
                if (nat["serviceBreach"]==null || nat["serviceBreach"].Type==JTokenType.Null)
                {
                    var debt=Read(nat["debt"]);
                    var last=Read(nat["lastDefault"]);
                    var service=Read(nat["serviceYear"]);
                    var revenue=Read(nat["revenueYear"]);
                    var flags=new byte[debt.Length];
                    double At(Array a,int i) => i<a.Length ? Convert.ToDouble(a.GetValue(i)) : double.NaN;
                    for (int n=0;n<flags.Length;n++)
                        if (At(debt,n)>0 && At(last,n)>=0 && Bonds.MustDefault(At(service,n),At(revenue,n),true))
                            flags[n]=1;
                    nat["serviceBreach"]=SaveArrays.Encode("Uint8Array",flags);
                }
                nat.Remove("lastDefault");
            }
            var p=state["politics"];
            if (p?["rad"]==null || p["moodHistory"]!=null) return;
            var packet=(JObject)state["dims"].DeepClone();
            packet["nProfNow"]=professions;
            Assign(packet,rules);
            packet["politics"]=p;
            if (state["fiscal"]?["on"]!=null) packet["fiscal"]=state["fiscal"];
            Assign(p,TurmoilMigration.Run(packet));
        }

        static void Trade(JObject state,GameTables tables,JArray filled,JObject rules)
        {
            var nat=state["nations"];
            var trade=state["trade"];
            bool legacy=filled.Values<string>().Contains("nations.tariffImp");
            var packet=new JObject {
                ["goods"]=state["dims"]["nGoods"], ["laws"]=nat["tariffLevel"],
                ["imports"]=nat["tariffImp"], ["exports"]=nat["tariffExp"],
                ["caps"]=rules["caps"], ["never"]=rules["never"], ["legacy"]=legacy, ["reset"]=filled.Values<string>().Contains("trade.soldAvg")
            };
            if (legacy && trade?["exceptions"] is JArray exceptions)
                packet["exceptions"]=new JArray(exceptions.Select(e => new JArray(e["kind"]??JValue.CreateNull(),
                    tables["nations"].IndexOf((string)e["nation"]??""), tables["goods"].IndexOf((string)e["good"]??""))));
            if (state["ai"]?["aimed"] is JArray aimed) packet["aimed"]=new JArray(aimed.Select(a => a["n"]??JValue.CreateNull()));
            if (state["diplo"]?["warPts"] is JArray wars) packet["wars"]=new JArray(wars.Select(a => a["importer"]??JValue.CreateNull()));
            var result=TradeMigration.Run(packet);
            void Keep(JToken parent,string key,string indices)
            {
                if (result[indices] is JArray retained) parent[key]=new JArray(retained.Select(i => parent[key][(int)i]));
            }
            Keep(trade,"exceptions","exceptions");
            Keep(state["ai"],"aimed","aimed");
            Keep(state["diplo"],"warPts","wars");
            void Edit(string key,JArray edits)
            {
                if (edits.Count==0) return;
                var values=Read(nat[key]);
                var dates=Read(nat[key+"Wk"]);
                foreach (JArray row in edits)
                {
                    values.SetValue(Convert.ChangeType((int)row[1],values.GetType().GetElementType()),(int)row[0]);
                    if (row.Count>2) dates.SetValue(Convert.ChangeType((int)row[2],dates.GetType().GetElementType()),(int)row[0]);
                }
                nat[key]=SaveArrays.Encode((string)nat[key]["$ta"],values);
                nat[key+"Wk"]=SaveArrays.Encode((string)nat[key+"Wk"]["$ta"],dates);
            }
            Edit("tariffImp",(JArray)result["imports"]);
            Edit("tariffExp",(JArray)result["exports"]);
            if (result["soldAvg"]!=null) FillColumn(trade,"soldAvg",(int)result["soldAvg"]);
        }

        static void FillColumn(JToken parent,string key,int value)
        {
            if (!Typed(parent[key])) return;
            var a=Read(parent[key]);
            var item=Convert.ChangeType(value,a.GetType().GetElementType());
            for (int i=0;i<a.Length;i++) a.SetValue(item,i);
            parent[key]=SaveArrays.Encode((string)parent[key]["$ta"],a);
        }

        static bool Flag(JToken token) => token!=null && token.Type!=JTokenType.Null && (bool)token;

        static void Buildings(JObject state)
        {
            var trade=state["trade"] as JObject;
            var obsolete=new[]{"cash","startCash","boughtWeek"};
            var rows=new JArray();
            int i=0;
            foreach (var b in state["buildings"])
            {
                if (!Flag(b["plot"]) && b["levels"]?.Type!=JTokenType.Integer && b["levels"]?.Type!=JTokenType.Float)
                    rows.Add(new JArray(i,b["built"]??JValue.CreateNull(),b["capacity"]??JValue.CreateNull()));
                i++;
            }
            var packet=new JObject {["rows"]=rows,["trade"]=obsolete.Any(key=>trade?[key]!=null)};
            if (trade?["cash"]!=null)
            {
                JToken Cash(JToken token) => token is JArray list ? SaveArrays.Encode("Float64Array",list.ToObject<double[]>()) : token;
                packet["owners"]=Cash(state["nations"]["ownersCash"]);
                packet["cash"]=Cash(trade["cash"]);
            }
            var changes=BuildingMigration.Run(packet);
            if (changes["owners"]!=null) state["nations"]["ownersCash"]=state["nations"]["ownersCash"] is JArray
                ? JArray.FromObject(Read(changes["owners"])) : changes["owners"];
            foreach (var key in obsolete) trade?.Remove(key);
            foreach (var row in changes["levels"]) state["buildings"][(int)row[0]]["levels"]=row[1];
        }

        static double[] Wealth(JObject state,bool preP10,JObject rules,JObject data)
        {
            var h=state["households"];
            var l=state["labour"];
            int? p10=(int?)l?["p10"];
            if (h?["wl"]==null || !preP10 && p10!=1 && p10!=2) return null;
            var packet=new JObject {
                ["min"]=rules["min"],["max"]=rules["max"],["notes"]=h["lvlNote"]!=null,["p10"]=p10,
                ["pkg"]=data["labourParams"]["V3_PKG"]
            };
            packet["wl"]=h["wl"] is JArray list ? SaveArrays.Encode("Float64Array",list.ToObject<double[]>()) : h["wl"];
            if (preP10)
            {
                int size=Read(packet["wl"]).Length;
                double[] Padded(JToken value)
                {
                    var a=new double[size];
                    Array src=Typed(value) ? Read(value) : (value as JArray)?.ToObject<double[]>();
                    if (src!=null) for (int i=0;i<Math.Min(src.Length,size);i++) a[i]=Convert.ToDouble(src.GetValue(i));
                    return a;
                }
                packet["level"]=SaveArrays.Encode("Float64Array",Padded(h["level"]));
                packet["week"]=state["week"];
                packet["opened"]=SaveArrays.Encode("Float64Array",state["buildings"].Where(b=>!Flag(b["plot"])).Select(b=>(double?)b["opened"]??-52).ToArray());
                h["incE"]=SaveArrays.Encode("Float64Array",Padded(h["incomeLast"]));
                FillColumn(h,"rho",1);
                FillColumn(h,"onPlot",0);
                FillColumn(h,"onPlotS",0);
                FillColumn(l,"plotQuit",0);
                FillColumn(l,"crewFill",1);
                l["wk"]=new JObject {["maxStep"]=0,["coolBreaks"]=0};
                l["pins"]=new JArray();
            }
            var result=preP10 ? StaffMigration.Run(packet) : WealthMigration.Run(packet);
            h["wl"]=h["wl"] is JArray ? JArray.FromObject(Read(result["wl"])) : result["wl"];
            if (result["lvlNote"]!=null) h["lvlNote"]=result["lvlNote"];
            if (!preP10) l["p10"]=result["p10"];
            return preP10 ? (double[])Read(result["opened"]) : null;
        }

        static void Staff(NativeWorld w,double[] opened)
        {
            var rows=(JArray)w.State["buildings"];
            var active=rows.OfType<JObject>().Where(b=>!Flag(b["plot"])).ToList();
            foreach (var b in active)
            {
                b.Remove("emp");
                b.Remove("revE");
                b.Remove("costE");
            }
            foreach (var b in active)
            {
                b.Remove("wage");
                NativeLabour.EnsureStaff(w,b,-52,false);
            }
            var scratch=new JObject();
            NativeLabour.Needs(w,scratch);
            // Legacy staffing starts fully employed and bypasses hiring decisions.
            var staffing=scratch["emp"].Annotation<NativeLabour.Staffing>();
            for (int i=0;i<rows.Count;i++)
            {
                if (Flag(rows[i]["plot"])) continue;
                rows[i]["emp"]=scratch["emp"]["need"][i];
                staffing.Request[i]??=new double[staffing.Need[i].Length];
            }
            var reasons=new JArray();
            NativeAllocation.Match(w,reasons,scratch);
            NativeAllocation.Groups(w,reasons,scratch);
            for (int i=0;i<active.Count;i++)
            {
                var b=active[i];
                b["firedMonth"]=b["excessMonth"]=b["poachedMonth"]=b["quitMonth"]=0;
                b["opened"]=opened[i];
            }
            w.State["labour"]["p10"]=3;
        }

        static void Sites(JObject state,GameTables tables,NativeWorld world)
        {
            if (!(state["sites"] is JArray sites) || sites.Count==0) return;
            var rows=new JArray();
            var known=new JObject();
            var owners=world.Column(state["states"]["nation"]);
            var tech=Typed(state["nations"]["tech"]) ? world.Column(state["nations"]["tech"]) : null;
            for (int i=0;i<sites.Count;i++)
            {
                var site=sites[i];
                if (Flag(site["done"]) || Flag(site["abandoned"]) || Flag(site["retool"]) ||
                    !((double?)site["crewWeeks"]>0) || !((double?)site["size"]>0)) continue;
                int n=Convert.ToInt32(owners.GetValue((int)site["state"]));
                string nation=n.ToString(System.Globalization.CultureInfo.InvariantCulture);
                if (tech!=null && tables.Has("techs") && known[nation]==null)
                {
                    var skills=new JObject();
                    int index=n*tables["techs"].Count;
                    foreach (var row in tables.Rows("techs"))
                        if (Convert.ToInt32(tech.GetValue(index++))==1) skills[(string)row["id"]]=true;
                    known[nation]=skills;
                }
                var input=new JObject {["index"]=i,["nation"]=nation,["crewWeeks"]=site["crewWeeks"]};
                var build=tables.Find("buildings",(string)site["type"])?["build"];
                if (build is JObject && (site["rate"]==null || site["rate"].Type==JTokenType.Null))
                {
                    input["type"]=site["type"];
                    input["build"]=build["crewWeeks"];
                    input["levels"]=site["sizeAll"]??site["size"];
                    input["workDone"]=site["workDone"]??0;
                }
                rows.Add(input);
            }
            var edits=SiteMigration.Run(new JObject {["sites"]=rows,["known"]=known});
            foreach (var row in edits["changes"]) Assign(sites[(int)row[0]],row[1]);
        }
    }
}
