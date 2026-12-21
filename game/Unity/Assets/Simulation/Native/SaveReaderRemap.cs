using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public static partial class NativeSaveReader
    {
        // Older campaigns without finance can move across changed axes. Finance
        // saves deliberately reject that move, apart from the 56 -> 64 upgrade.
        static void Remap(JObject state,JToken ids,JToken now,JObject model,GameTables tables,Action<string,JObject> note)
        {
            var fresh=model["state"];
            var maps=new Dictionary<string,int[]>();
            foreach (string axis in new[]{"goods","states","nations"})
            {
                var before=ids[axis].Values<string>().ToArray();
                var after=now[axis].Values<string>().ToArray();
                var old=new HashSet<string>(before);
                maps[axis]=before.Select(id=>tables[axis].IndexOf(id)).ToArray();
                var removed=new JArray(before.Where((id,i)=>maps[axis][i]<0));
                var added=new JArray(after.Where(id=>!old.Contains(id)));
                if (removed.Count>0) note("ids-removed",new JObject {["table"]=axis,["ids"]=removed});
                if (added.Count>0) note("ids-added",new JObject {["table"]=axis,["ids"]=added});
            }
            JObject Move(JToken source,JToken initial,string[] axes,string path)
            {
                var a=Read(source);
                int free=Array.IndexOf(axes,"*");
                int[] src=axes.Select(t=>t=="*"?1:maps[t].Length).ToArray();
                int[] dst=axes.Select(t=>t=="*"?1:tables[t].Count).ToArray();
                int oldSize=src.Aggregate(1,(x,y)=>checked(x*y));
                int newSize=dst.Aggregate(1,(x,y)=>checked(x*y));
                int size=free<0 ? newSize : checked((int)((long)a.Length*newSize/Math.Max(1,oldSize)));
                var b=Typed(initial) ? Read(initial) : Array.CreateInstance(a.GetType().GetElementType(),size);
                string type=(string)(Typed(initial)?initial:source)["$ta"];
                if (a.Length==0) return SaveArrays.Encode(type,b);
                if (oldSize==0 || a.Length%oldSize!=0 || free<0 && a.Length!=oldSize)
                    throw new InvalidDataException("The save is damaged: "+path+" has the wrong length.");
                if (free>=0)
                {
                    if ((long)(a.Length/oldSize)*newSize!=b.Length) return SaveArrays.Encode(type,b);
                    src[free]=dst[free]=a.Length/oldSize;
                }
                int[] cursor=new int[axes.Length];
                for (int i=0;i<a.Length;i++)
                {
                    int index=0;
                    for (int d=0;d<axes.Length;d++)
                    {
                        int k=d==free ? cursor[d] : maps[axes[d]][cursor[d]];
                        if (k<0) { index=-1; break; }
                        index=index*dst[d]+k;
                    }
                    if (index>=0 && index<b.Length) b.SetValue(a.GetValue(i),index);
                    for (int d=axes.Length-1;d>=0;d--)
                    {
                        if (++cursor[d]<src[d]) break;
                        cursor[d]=0;
                    }
                }
                return SaveArrays.Encode(type,b);
            }
            foreach (var section in state.Properties().ToArray())
            {
                string name=section.Name;
                if (name=="dims" || name=="trade" || name=="legs" || name=="continent") continue;
                if (section.Value is JArray list)
                {
                    if (list.Count==0 || name=="alerts") continue;
                    if (name!="buildings") throw new InvalidDataException("The tables changed and \""+name+"\" cannot be moved to the new tables yet.");
                    var recipes=new HashSet<string>(model["recipes"].Values<string>());
                    var moved=new JArray();
                    foreach (var row in list)
                    {
                        int s=maps["states"][(int)row["state"]];
                        if (s<0) continue;
                        row["state"]=s;
                        foreach (var field in new[]{"held","inStock","outAvg","soldAvg"})
                        {
                            var stock=new JObject();
                            if (row[field] is JObject original)
                                foreach (var p in original.Properties().OrderBy(p=>p.Name,StringComparer.Ordinal))
                                    if (tables["goods"].IndexOf(p.Name)>=0) stock[p.Name]=p.Value;
                            row[field]=stock;
                        }
                        if ((string)row["method"]!=null && !recipes.Contains((string)row["method"]))
                        {
                            row["method"]=model["methods"][(string)row["type"]];
                            row["inFill"]=new JArray();
                        }
                        if (!(row["inFill"] is JArray)) row["inFill"]=new JArray();
                        if (!(row["acct"] is JObject)) row["acct"]=new JObject();
                        moved.Add(row);
                    }
                    section.Value=moved;
                    continue;
                }
                if (!(section.Value is JObject obj)) continue;
                if (name=="services") { section.Value=fresh[name]; continue; }
                foreach (var field in obj.Properties().Where(p=>Typed(p.Value)).ToList())
                {
                    var axes=model["axes"][name] as JArray;
                    if (axes==null) throw new InvalidDataException("The tables changed and \""+name+"\" has no known axes.");
                    var baseline=fresh[name]?[field.Name];
                    string path=name+"."+field.Name;
                    if (path=="states.nation" && baseline!=null) { field.Value=baseline; continue; }
                    // Browser uses nullish coalescing: a null key uses the section axes.
                    string[] dims=(model["keys"][path] as JArray ?? axes).Values<string>().ToArray();
                    if (dims.Length==0) continue;
                    if (dims.Length==1) dims=new[]{dims[0],"*"};
                    field.Value=Move(field.Value,baseline,dims,path);
                }
            }
            state["dims"]=fresh["dims"];
            if (state["services"] is JObject services)
            {
                var wages=Read(state["labour"]["wage"]);
                int stride=Math.Max(1,tables.Rows("professions").Count());
                int prof=(int)model["servants"];
                var flags=model["services"].Values<bool>().ToArray();
                foreach (string field in new[]{"base","price","lastPrice","band"})
                {
                    if (field!="base" && Flag(services["frozen"])) continue;
                    var column=Read(services[field]);
                    for (int i=0;i<column.Length;i++)
                        if (flags[i%flags.Length])
                            column.SetValue(Convert.ChangeType(field=="band"?0:Convert.ToDouble(wages.GetValue(i/flags.Length*stride+prof)),column.GetType().GetElementType()),i);
                    services[field]=SaveArrays.Encode((string)services[field]["$ta"],column);
                }
            }
            RemapTrade(state,fresh,maps,tables);
        }

        static void RepriceConstruction(NativeWorld w,GameTables tables)
        {
            int k=NativeServices.ServiceOf(w);
            if (k<0 || !(w.State["services"] is JObject sv) || tables.Find("services","construction")?["basePrice"]?.Type is JTokenType.Float or JTokenType.Integer) return;
            var price=w.Column<double>(sv["price"]);
            var last=w.Column<double>(sv["lastPrice"]);
            var basis=w.Column<double>(sv["base"]);
            var local=w.State["markets"]["base"] is JObject m ? w.Column<double>(m) : null;
            int ns=tables["states"].Count, ng=tables["goods"].Count;
            for (int s=0;s<ns;s++)
            {
                int i=s*(basis.Length/ns)+k;
                double cost=0;
                foreach (var (g,q) in NativeServices.PointQty(w,s))
                    cost+=q*(local!=null ? local[s*ng+g] : (double?)tables["goods"][g]["basePrice"]??1);
                basis[i]=cost;
                if (price[i]!=1 || last[i]!=1) continue;
                price[i]=last[i]=cost;
                var band=w.Column(sv["band"]);
                band.SetValue(Convert.ChangeType(0,band.GetType().GetElementType()),i);
                if (sv["pe"] is JObject pe) w.Column<double>(pe)[i]=cost;
            }
        }

        static void RemapTrade(JObject state,JToken fresh,Dictionary<string,int[]> maps,GameTables tables)
        {
            int[] mn=maps["nations"],ms=maps["states"],mg=maps["goods"];
            int ns=tables["states"].Count,ng=tables["goods"].Count,nn=tables["nations"].Count;
            if (state["trade"] is JObject trade)
            {
                var next=(JObject)fresh["trade"].DeepClone();
                // Older packaged templates counted the start flow as an arrival.
                // Only real lots contribute receipts on the remapped axis.
                if(next["routes"] is JArray routes)
                    foreach(var route in routes)
                        if(route["seed"]!=null)
                        {
                            route["arrived"]=0;
                            route["seedWeeks"]=0;
                        }
                foreach (string key in new[]{"cash","noCash"})
                {
                    if (!Typed(trade[key])) continue;
                    var old=Read(trade[key]);
                    var dest=Typed(next[key]) ? Read(next[key]) : Array.CreateInstance(old.GetType().GetElementType(),nn);
                    for (int n=0;n<mn.Length;n++) if (mn[n]>=0) dest.SetValue(old.GetValue(n),mn[n]);
                    next[key]=SaveArrays.Encode((string)(next[key]??trade[key])["$ta"],dest);
                }
                var held=new double[checked(nn*ns*ng)];
                var saved=(double[])Read(trade["held"]);
                void Add(int n,int s,int g,double q)
                {
                    if (n>=0 && s>=0 && g>=0 && q>0) held[(n*ns+s)*ng+g]+=q;
                }
                for (int n=0;n<mn.Length;n++)
                    for (int s=0;s<ms.Length;s++)
                        for (int g=0;g<mg.Length;g++)
                            Add(mn[n],ms[s],mg[g],saved[(n*ms.Length+s)*mg.Length+g]);
                foreach (var r in trade["routes"] as JArray ?? new JArray())
                    if ((double?)r["waiting"]>0 && (int?)r["src"]>=0)
                        Add(mn[(int)r["nation"]],ms[(int)r["src"]],mg[(int)r["good"]],(double)r["waiting"]);
                if(trade["deliveryVersion"]!=null) next["deliveryVersion"]=trade["deliveryVersion"];
                var pending=new JArray();
                next["lots"]=pending;
                foreach (var lot in trade["lots"] as JArray ?? new JArray())
                {
                    if (!((double?)lot["qty"]>0)) continue;
                    int n=mn[(int)lot["nation"]],dst=(int)lot["dst"],g=mg[(int)lot["good"]];
                    if (g<0 || (dst>=0 && ms[dst]<0)) continue;
                    if(n<0) throw new InvalidOperationException("Outstanding cargo has no remapped owner");
                    var copy=(JObject)lot.DeepClone();
                    copy["nation"]=n; copy["good"]=g;
                    if(dst>=0) copy["dst"]=ms[dst];
                    if((int?)lot["src"]>=0) copy["src"]=ms[(int)lot["src"]];
                    pending.Add(copy);
                }
                next["held"]=SaveArrays.Encode("Float64Array",held);
                if(Typed(trade["heldBasis"]))
                {
                    var costs=(double[])Read(trade["heldBasis"]);
                    var remapped=new double[held.Length];
                    for(int n=0;n<mn.Length;n++)if(mn[n]>=0)
                        for(int s=0;s<ms.Length;s++)if(ms[s]>=0)
                            for(int g=0;g<mg.Length;g++)if(mg[g]>=0)
                            {
                                int i=(n*ms.Length+s)*mg.Length+g,j=(mn[n]*ns+ms[s])*ng+mg[g];
                                remapped[j]=held[j]>saved[i] ? -1 : costs[i];
                            }
                    next["heldBasis"]=SaveArrays.Encode("Float64Array",remapped);
                }
                bool Exists(string table,JToken id) => (string)id==null || tables.Find(table,(string)id)!=null;
                bool Valid(JToken o) => Exists("goods",o["good"]) && Exists("nations",o["nation"]);
                next["exceptions"]=new JArray((trade["exceptions"] as JArray ?? new JArray()).Where(Valid));
                next["overrides"]=new JArray((trade["overrides"] as JArray ?? new JArray()).Where(o=>Valid(o) &&
                    Exists("nations",o["target"]) && Exists("states",o["state"]) && Exists("legs",o["leg"])));
                state["trade"]=next;
            }
            if (state["legs"] is JObject legs)
            {
                var next=(JObject)fresh["legs"].DeepClone();
                foreach (string key in new[]{"railOwn","want"})
                    if (Typed(legs[key]) && Typed(next[key]) && Read(legs[key]).Length==Read(next[key]).Length)
                        next[key]=SaveArrays.Encode("Float64Array",Read(legs[key]).Cast<object>().Select(Convert.ToDouble).ToArray());
                if (legs["railOwn"]!=null) next["railVer"]=((int?)next["railVer"]??0)+1;
                var closed=Read(next["closed"]);
                foreach (var o in state["trade"]?["overrides"] as JArray ?? new JArray())
                    if ((string)o["kind"]=="close_leg" && tables.Has("legs"))
                    {
                        int i=tables["legs"].IndexOf((string)o["leg"]??"");
                        if (i>=0) closed.SetValue(Convert.ChangeType(1,closed.GetType().GetElementType()),i);
                    }
                next["closed"]=SaveArrays.Encode((string)next["closed"]["$ta"],closed);
                state["legs"]=next;
            }
            if (state["continent"]?["overseas"] is JObject overseas)
            {
                int regions=Read(overseas["purse"]).Length;
                foreach (var p in overseas.Properties().Where(p=>Typed(p.Value)).ToArray())
                {
                    var a=Read(p.Value);
                    int size=regions*mg.Length;
                    int per=a.Length==size ? 1 : a.Length==size*52 ? 52 : 0;
                    if (per==0) continue;
                    var b=Array.CreateInstance(a.GetType().GetElementType(),checked(regions*ng*per));
                    for (int r=0;r<regions;r++)
                        for (int g=0;g<mg.Length;g++)
                            if (mg[g]>=0) Array.Copy(a,(r*mg.Length+g)*per,b,(r*ng+mg[g])*per,per);
                    p.Value=SaveArrays.Encode((string)p.Value["$ta"],b);
                }
            }
        }
    }
}
