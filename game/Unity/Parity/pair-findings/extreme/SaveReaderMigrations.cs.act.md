# SaveReaderMigrations.cs (act)

- C# file: `Unity/Assets/Simulation/Native/SaveReaderMigrations.cs`
- JavaScript reference: `saves/migrations.js`
- Model: claude-opus-5-5 (high effort); 14905 tokens in, 19767 out, about $0.46
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedups are estimates and have not been measured. These are migrations that run once per load, so the absolute savings are small. The largest per-element costs were boxing through `Array.GetValue`/`SetValue` and repeated LINQ scans.

1. **FillColumn typed fill** (allocations / hot path). Each column of up to N households or states was filled with boxed `SetValue`. It now does one exact-type dispatch and then a plain typed loop. Unknown element types fall back to the original loop. Estimated 5–20x per column.
2. **Wealth `Padded` typed copy** (allocations / data layout). The per-element `GetValue` plus `Convert.ToDouble` is replaced by a single conversion of the source array. A `double[]` source becomes a direct `Array.Copy`. Estimated 5–15x per padded array.
3. **Wealth: no decode of `wl` just to get its length** (redundant work). When `h["wl"]` is a `JArray`, the length of the `double[]` that was just encoded is reused. Previously that array was decoded again only to read `.Length`. This saves one full decode of the households array.
4. **Early: debt, lastDefault, service and revenue converted to `double[]` once** (allocations / boxing). This removes four boxings and four `Convert` calls per nation. Unknown element types keep the original lazy path. Estimated 3–5x on the loop.
5. **Trade: one shared enumerator for the two `filled` searches** (algorithmic). It finds `nations.tariffImp` and remembers whether `trade.soldAvg` was already seen. The second search only continues past that point, at the same place in the code as before. This is up to 2x fewer conversions, and the exception behaviour is unchanged.
6. **Sites: `byte[]` fast path for the tech matrix** (boxing). For a `Uint8Array`, the test `Convert.ToInt32(GetValue(i))==1` becomes `bytes[i]==1`. Estimated 3–10x on the per-nation skills scan.
7. **LINQ, closures and repeated lookups removed** (allocations / hoisting). This covers:
   - `Select`/`Where`/`OfType`/`ToList`/`ToArray`/`Any` replaced by loops.
   - `parent[key]` read once per `Keep`.
   - `nat[key]`, `key+"Wk"` and element types read once per `Edit`.
   - `state["buildings"]` and `scratch["emp"]["need"]` hoisted, lazily so that the first access happens at the original first access.

   Estimated 1.2–2x on those small loops.

**Left out:**
- `tables["nations"].IndexOf` → dictionary. The type returned by `GameTables` is not visible here.
- Fusing the two `active` loops in `Staff`. `EnsureStaff` may read sibling buildings' fields.

## Risks

- Change 3 assumes `Read(SaveArrays.Encode("Float64Array", arr)).Length == arr.Length`, i.e. that the save format round-trips. If `SaveArrays` could change the length, revert this one line.
- Every other change keeps values, evaluation order and exception conditions. The typed fast paths use exact `GetType()` checks, so CLR array covariance (`sbyte[]` passing an `is byte[]` test) cannot change results. Anything unrecognised uses the original code.

```csharp
using System;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeSaveReader
    {
        // Converts a primitive numeric typed array to double[] exactly as Convert.ToDouble would per element.
        // Returns null for any type not handled (callers then use the original boxed path).
        static double[] AsDoubles(Array a)
        {
            var t=a.GetType();
            if (t==typeof(double[])) return (double[])a;
            int len=a.Length;
            if (t==typeof(float[])) { var s=(float[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(int[])) { var s=(int[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(uint[])) { var s=(uint[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(short[])) { var s=(short[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(ushort[])) { var s=(ushort[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(byte[])) { var s=(byte[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(sbyte[])) { var s=(sbyte[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(long[])) { var s=(long[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            if (t==typeof(ulong[])) { var s=(ulong[])a; var r=new double[len]; for (int i=0;i<len;i++) r[i]=s[i]; return r; }
            return null;
        }

        static double AtD(Array a,double[] f,int i)
        {
            if (f!=null) return i<f.Length ? f[i] : double.NaN;
            return i<a.Length ? Convert.ToDouble(a.GetValue(i)) : double.NaN;
        }

        static void Early(JObject state,int professions,JObject rules)
        {
            var nat=(JObject)state["nations"];
            if (nat?["lastDefault"]!=null && nat["debt"]!=null && nat["serviceYear"]!=null && nat["revenueYear"]!=null)
            {
                var breach=nat["serviceBreach"];
                if (breach==null || breach.Type==JTokenType.Null)
                {
                    var debt=Read(nat["debt"]);
                    var last=Read(nat["lastDefault"]);
                    var service=Read(nat["serviceYear"]);
                    var revenue=Read(nat["revenueYear"]);
                    var flags=new byte[debt.Length];
                    var debtD=AsDoubles(debt);
                    var lastD=AsDoubles(last);
                    var serviceD=AsDoubles(service);
                    var revenueD=AsDoubles(revenue);
                    for (int n=0;n<flags.Length;n++)
                        if (AtD(debt,debtD,n)>0 && AtD(last,lastD,n)>=0 && Bonds.MustDefault(AtD(service,serviceD,n),AtD(revenue,revenueD,n),true))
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
            // One enumerator shared by both searches: same conversions, same stop points, same exceptions.
            var en=filled.Values<string>().GetEnumerator();
            bool legacy=false, resetSeen=false;
            while (en.MoveNext())
            {
                var s=en.Current;
                if (s=="nations.tariffImp") { legacy=true; break; }
                if (s=="trade.soldAvg") resetSeen=true;
            }
            bool ContinueReset()
            {
                if (resetSeen) return true;
                while (en.MoveNext())
                    if (en.Current=="trade.soldAvg") return true;
                return false;
            }
            var packet=new JObject {
                ["goods"]=state["dims"]["nGoods"], ["laws"]=nat["tariffLevel"],
                ["imports"]=nat["tariffImp"], ["exports"]=nat["tariffExp"],
                ["caps"]=rules["caps"], ["never"]=rules["never"], ["legacy"]=legacy, ["reset"]=ContinueReset()
            };
            if (legacy && trade?["exceptions"] is JArray exceptions)
            {
                var list=new JArray();
                foreach (var e in exceptions)
                    list.Add(new JArray(e["kind"]??JValue.CreateNull(),
                        tables["nations"].IndexOf((string)e["nation"]??""), tables["goods"].IndexOf((string)e["good"]??"")));
                packet["exceptions"]=list;
            }
            if (state["ai"]?["aimed"] is JArray aimed)
            {
                var list=new JArray();
                foreach (var a in aimed) list.Add(a["n"]??JValue.CreateNull());
                packet["aimed"]=list;
            }
            if (state["diplo"]?["warPts"] is JArray wars)
            {
                var list=new JArray();
                foreach (var a in wars) list.Add(a["importer"]??JValue.CreateNull());
                packet["wars"]=list;
            }
            var result=TradeMigration.Run(packet);
            void Keep(JToken parent,string key,string indices)
            {
                if (result[indices] is JArray retained)
                {
                    var kept=new JArray();
                    JToken source=null;
                    foreach (var i in retained)
                    {
                        if (source==null) source=parent[key];
                        kept.Add(source[(int)i]);
                    }
                    parent[key]=kept;
                }
            }
            Keep(trade,"exceptions","exceptions");
            Keep(state["ai"],"aimed","aimed");
            Keep(state["diplo"],"warPts","wars");
            void Edit(string key,JArray edits)
            {
                if (edits.Count==0) return;
                string wkKey=key+"Wk";
                var valuesToken=nat[key];
                var values=Read(valuesToken);
                var datesToken=nat[wkKey];
                var dates=Read(datesToken);
                Type valueType=null, dateType=null;
                foreach (JArray row in edits)
                {
                    int v=(int)row[1];
                    if (valueType==null) valueType=values.GetType().GetElementType();
                    values.SetValue(Convert.ChangeType(v,valueType),(int)row[0]);
                    if (row.Count>2)
                    {
                        int d=(int)row[2];
                        if (dateType==null) dateType=dates.GetType().GetElementType();
                        dates.SetValue(Convert.ChangeType(d,dateType),(int)row[0]);
                    }
                }
                nat[key]=SaveArrays.Encode((string)valuesToken["$ta"],values);
                nat[wkKey]=SaveArrays.Encode((string)datesToken["$ta"],dates);
            }
            Edit("tariffImp",(JArray)result["imports"]);
            Edit("tariffExp",(JArray)result["exports"]);
            if (result["soldAvg"]!=null) FillColumn(trade,"soldAvg",(int)result["soldAvg"]);
        }

        static void FillArray(Array a,object item)
        {
            var t=a.GetType();
            if (t==typeof(double[])) { var d=(double[])a; var v=(double)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(float[])) { var d=(float[])a; var v=(float)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(int[])) { var d=(int[])a; var v=(int)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(uint[])) { var d=(uint[])a; var v=(uint)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(short[])) { var d=(short[])a; var v=(short)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(ushort[])) { var d=(ushort[])a; var v=(ushort)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(byte[])) { var d=(byte[])a; var v=(byte)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(sbyte[])) { var d=(sbyte[])a; var v=(sbyte)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(long[])) { var d=(long[])a; var v=(long)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            if (t==typeof(ulong[])) { var d=(ulong[])a; var v=(ulong)item; for (int i=0;i<d.Length;i++) d[i]=v; return; }
            for (int i=0;i<a.Length;i++) a.SetValue(item,i);
        }

        static void FillColumn(JToken parent,string key,int value)
        {
            var token=parent[key];
            if (!Typed(token)) return;
            var a=Read(token);
            var item=Convert.ChangeType(value,a.GetType().GetElementType());
            FillArray(a,item);
            parent[key]=SaveArrays.Encode((string)token["$ta"],a);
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
                if (!Flag(b["plot"]))
                {
                    var levels=b["levels"];
                    if (levels?.Type!=JTokenType.Integer && levels?.Type!=JTokenType.Float)
                        rows.Add(new JArray(i,b["built"]??JValue.CreateNull(),b["capacity"]??JValue.CreateNull()));
                }
                i++;
            }
            bool anyObsolete=false;
            if (trade!=null)
                for (int k=0;k<obsolete.Length;k++)
                    if (trade[obsolete[k]]!=null) { anyObsolete=true; break; }
            var packet=new JObject {["rows"]=rows,["trade"]=anyObsolete};
            if (trade?["cash"]!=null)
            {
                JToken Cash(JToken token) => token is JArray list ? SaveArrays.Encode("Float64Array",list.ToObject<double[]>()) : token;
                packet["owners"]=Cash(state["nations"]["ownersCash"]);
                packet["cash"]=Cash(trade["cash"]);
            }
            var changes=BuildingMigration.Run(packet);
            if (changes["owners"]!=null) state["nations"]["ownersCash"]=state["nations"]["ownersCash"] is JArray
                ? JArray.FromObject(Read(changes["owners"])) : changes["owners"];
            if (trade!=null) foreach (var key in obsolete) trade.Remove(key);
            var buildings=state["buildings"];
            foreach (var row in changes["levels"]) buildings[(int)row[0]]["levels"]=row[1];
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
            var wlToken=h["wl"];
            double[] wlList=null;
            if (wlToken is JArray wlArray)
            {
                wlList=wlArray.ToObject<double[]>();
                packet["wl"]=SaveArrays.Encode("Float64Array",wlList);
            }
            else packet["wl"]=wlToken;
            if (preP10)
            {
                int size=wlList!=null ? wlList.Length : Read(packet["wl"]).Length;
                double[] Padded(JToken value)
                {
                    var a=new double[size];
                    Array src=Typed(value) ? Read(value) : (value as JArray)?.ToObject<double[]>();
                    if (src!=null)
                    {
                        int m=Math.Min(src.Length,size);
                        var f=AsDoubles(src);
                        if (f!=null) Array.Copy(f,0,a,0,m);
                        else for (int i=0;i<m;i++) a[i]=Convert.ToDouble(src.GetValue(i));
                    }
                    return a;
                }
                packet["level"]=SaveArrays.Encode("Float64Array",Padded(h["level"]));
                packet["week"]=state["week"];
                var openedList=new List<double>();
                foreach (var b in state["buildings"])
                    if (!Flag(b["plot"])) openedList.Add((double?)b["opened"]??-52);
                packet["opened"]=SaveArrays.Encode("Float64Array",openedList.ToArray());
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
            var active=new List<JObject>();
            foreach (var t in rows)
                if (t is JObject o && !Flag(o["plot"])) active.Add(o);
            for (int k=0;k<active.Count;k++)
            {
                var b=active[k];
                b.Remove("emp");
                b.Remove("revE");
                b.Remove("costE");
            }
            for (int k=0;k<active.Count;k++)
            {
                var b=active[k];
                b.Remove("wage");
                NativeLabour.EnsureStaff(w,b,-52,false);
            }
            var scratch=new JObject();
            NativeLabour.Needs(w,scratch);
            JToken need=null;
            for (int i=0;i<rows.Count;i++)
            {
                var row=rows[i];
                if (!Flag(row["plot"]))
                {
                    if (need==null) need=scratch["emp"]["need"];
                    row["emp"]=need[i];
                }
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

        static void Sites(JObject state,GameTables tables)
        {
            if (!(state["sites"] is JArray sites) || sites.Count==0) return;
            var rows=new JArray();
            var known=new JObject();
            var owners=Read(state["states"]["nation"]);
            var tech=Typed(state["nations"]["tech"]) ? Read(state["nations"]["tech"]) : null;
            byte[] techBytes=tech!=null && tech.GetType()==typeof(byte[]) ? (byte[])tech : null;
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
                    if (techBytes!=null)
                    {
                        foreach (var row in tables.Rows("techs"))
                            if (techBytes[index++]==1) skills[(string)row["id"]]=true;
                    }
                    else
                    {
                        foreach (var row in tables.Rows("techs"))
                            if (Convert.ToInt32(tech.GetValue(index++))==1) skills[(string)row["id"]]=true;
                    }
                    known[nation]=skills;
                }
                var input=new JObject {["index"]=i,["nation"]=nation,["crewWeeks"]=site["crewWeeks"]};
                var build=tables.Find("buildings",(string)site["type"])?["build"];
                if (build is JObject)
                {
                    var rate=site["rate"];
                    if (rate==null || rate.Type==JTokenType.Null)
                    {
                        input["type"]=site["type"];
                        input["build"]=build["crewWeeks"];
                        input["levels"]=site["sizeAll"]??site["size"];
                        input["workDone"]=site["workDone"]??0;
                    }
                }
                rows.Add(input);
            }
            var edits=SiteMigration.Run(new JObject {["sites"]=rows,["known"]=known});
            foreach (var row in edits["changes"]) Assign(sites[(int)row[0]],row[1]);
        }
    }
}
```