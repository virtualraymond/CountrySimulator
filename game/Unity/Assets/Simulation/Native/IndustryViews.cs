using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public readonly struct GoodsRequest
    {
        public readonly string Good,State;
        public readonly int Tab;
        public readonly bool Partners;
        public GoodsRequest(string good,string state,int tab,bool partners)
        {
            Good=good??""; State=state??""; Tab=tab; Partners=partners;
        }
    }

    public sealed partial class IndustryViews
    {
        readonly Queue<(int week,double[] output,float[] sites)> history=new Queue<(int,double[],float[])>();
        readonly MarketViews prices;
        readonly bool shared;
        public IndustryViews() { prices=new MarketViews(); }
        public IndustryViews(MarketViews market) { prices=market; shared=true; }
        public double[] LatestOutput { get; private set; }
        public PopulationViews Population { get; set; }

        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons)
        {
            int week=(int)w.State["week"];
            if (history.Count>0 && history.Last().week==week) return;
            if(!shared)prices.Record(w,n,scratch,reasons);

            var output=new double[(int)w.State["dims"]["nStates"]];
            var buildings=(JArray)w.State["buildings"];
            var sites=new float[buildings.Count*3];
            for (int i=0;i<buildings.Count;i++)
            {
                var b=buildings[i]; var a=b["acct"] as JObject;
                output[BuildingMetrics.StateOf(b)]+=WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(a,WeeklyAccount.Field.Inputs);
                sites[i*3]=(float)WeeklyAccount.Read(a,WeeklyAccount.Field.Profit); sites[i*3+1]=(float)WeeklyAccount.Read(a,WeeklyAccount.Field.Made);
                var staff=b["emp"];
                // Preserve the historical single-precision rounding per job.
                float total=0;
                if(Employment.Data(staff) is double[] counts)
                    for(int j=0;j<counts.Length;j++)total=(float)(total+counts[j]);
                else
                    for(int j=0,slots=Employment.Count(staff);j<slots;j++)total=(float)(total+Employment.At(staff,j));
                sites[i*3+2]=total;
            }
            LatestOutput=output;
            history.Enqueue((week,output,sites));
            if (history.Count>52) history.Dequeue();
        }

        public void Read(NativeWorld w,int n,string panel,JObject view,bool selectedGoodOnly=false,GoodsRequest? goodsRequest=null)
        {
            if (panel==null || !panel.StartsWith("ui/",StringComparison.Ordinal)) return;
            var parts=panel.Substring(3).Split(new[]{'|'},2);
            string route=parts[0], id=parts.Length==2?parts[1]:"";
            if (route=="registry") { IndustryDirectory.Read(w,n,view); return; }
            if (route is not ("state" or "good" or "site")) return;
            var projection=new Projection(this,w,n);
            if (route=="good" && goodsRequest is GoodsRequest request)
            {
                selectedGoodOnly=true;
                var selection=id.Split('|');
                if ((uint)request.Tab>3) view["goodsFallback"]="tab";
                else if (selection.Length>2 || request.Good!=selection[0] || request.State!=(selection.Length>1?selection[1]:""))
                    view["goodsFallback"]="selection";
                else projection.Request=request;
            }
            projection.Fill(view,route,id,selectedGoodOnly);
        }

        static double D(JToken row,string key,double fallback=0) => (double?)row?[key]??fallback;
        static bool Flag(JToken row,string key) => (bool?)row?[key]==true;
        static void Copy(JObject dest,JToken source,params string[] fields)
        {
            foreach (var name in fields) if (source?[name]!=null) dest[name]=source[name];
        }

        sealed partial class Projection
        {
            readonly IndustryViews owner;
            readonly NativeWorld w;
            readonly int n,G,P;
            readonly GameTables t;
            readonly JObject s;
            readonly JToken h,m,flows,labour;
            readonly JArray buildings;
            readonly ProductionMethods methods;
            readonly List<int> states;
            readonly HashSet<int> own;
            readonly int[] nations;
            readonly Dictionary<string,JObject> defaults=new Dictionary<string,JObject>();
            readonly Dictionary<string,JObject> recipes=new Dictionary<string,JObject>();

            public Projection(IndustryViews owner,NativeWorld w,int n)
            {
                this.owner=owner; this.w=w; this.n=n;
                t=NativeData.Tables(w.Data); methods=ProductionMethods.Shared(t);
                s=w.State; h=s["households"]; m=s["markets"]; flows=s["flows"]; labour=s["labour"];
                G=t["goods"].Count; P=t.Has("professions")?t["professions"].Count:0;
                buildings=(JArray)s["buildings"];
                nations=w.Column<int>(s["states"]["nation"]);
                states=Enumerable.Range(0,nations.Length).Where(i=>nations[i]==n).ToList();
                own=new HashSet<int>(states);
                foreach (var row in t.Rows("methods").OrderBy(x=>D(x,"order")))
                    if (!defaults.ContainsKey((string)row["building"])) defaults.Add((string)row["building"],row);
            }

            double At(JToken col,int i,double fallback=0)
            {
                if (col is JArray list) return (uint)i<list.Count ? (double?)list[i]??fallback : fallback;
                if (!(col is JObject)) return fallback;
                var a=w.Column(col);
                return (uint)i<a.Length ? NativeWorld.NumberAt(a, i) : fallback;
            }
            string State(int i) => (string)t["states"][i]["id"];
            JObject Method(JToken b)
            {
                string id=(string)b["method"];
                if (id!=null)
                {
                    if (!recipes.TryGetValue(id,out var row)) recipes[id]=row=methods.Compose(id)??t.Find("methods",id);
                    if (row!=null) return row;
                }
                return defaults.TryGetValue((string)b["type"],out var def)?def:null;
            }

            internal GoodsRequest? Request;
            public void Fill(JObject view,string route,string id,bool selectedGoodOnly)
            {
                if (route=="site")
                {
                    int i=0;
                    while (i<buildings.Count && ((string)buildings[i]["id"]!=id || !own.Contains((int)buildings[i]["state"]))) i++;
                    if (i==buildings.Count) { view["record"]=null; return; }
                    var record=IndustrySite.Read(w,n,id,owner.Population?.Purchases?["val"]);
                    view["record"]=record;
                    if (record==null) return;
                    record["history"]=new JArray(owner.history.Where(x=>x.sites.Length>3*i).Select(x=>new JObject {
                        ["week"]=x.week,["profit"]=(double)x.sites[3*i],["made"]=(double)x.sites[3*i+1],["staff"]=(double)x.sites[3*i+2] }));
                    record["process"]=Process(buildings[i]);
                    return;
                }
                int target=route=="state"?t["states"].IndexOf(id):-1;
                if (target>=0 && !own.Contains(target))
                {
                    states.Add(target);
                    int foreign=nations[target];
                    view["foreign"]=(uint)foreign<t["nations"].Count ? (string)t["nations"][foreign]["id"] : "unclaimed";
                    view["states"]=new JArray(states.Select(State));
                    view["population"]=new JArray(states.Select(i=>At(h["pop"],i)));
                }
                var sites=new JArray();
                view["sites"]=sites; view["commodities"]=new JArray();
                if (states.Count==0) return;
                int cap=t["states"].IndexOf((string)t["nations"][n]["capital"]??"");
                if (!own.Contains(cap)) cap=states[0];
                view["capital"]=State(cap);
                if (route=="state")
                {
                    int selected=target<0?cap:target;
                    void Sector(JObject entry,string type,string group)
                    {
                        entry["town"]=group.StartsWith("Town",StringComparison.Ordinal);
                        entry["category"]=Farms.Contains(type)?"Agriculture":group.StartsWith("Land")||group.StartsWith("Mines")?"Resource":
                            group.StartsWith("Transport")||group.StartsWith("Public")?"Development":"Urban Buildings";
                    }
                    var options=new JObject();
                    view["stateConstruction"]=options;
                    bool owned=own.Contains(selected);
                    foreach(var row in t.Rows("buildings"))
                    {
                        string type=(string)row["id"];
                        var entry=new JObject {["type"]=type,["levels"]=0};
                        Sector(entry,type,(string)row["group"]??"");
                        if(owned && type!="school" && type!="trade_centre" && ConstructionViews.Crew(row)>0)
                        {
                            // Only legacy rail quotes can initialize columns. Never write them to the published world.
                            var source=type=="railway" && !NativeConstruction.RailReady(w) ? w.Fork() : w;
                            var quote=ConstructionViews.Choice(source,n,selected,row);
                            entry["reason"]=(string)quote["reason"]??((double?)quote["cost"]==null?"no_quote":null);
                            if((string)entry["reason"]==null)
                            {
                                entry["cost"]=quote["cost"];
                                entry["weeks"]=quote["weeks"];
                                if(type!="railway" && quote["materials"] is JArray materials && materials.Count>0)
                                {
                                    // Transfer the local quote's rows without cloning each material.
                                    quote["materials"]=null;
                                    entry["materials"]=materials;
                                }
                            }
                            entry["room"]=quote["room"];
                            if((string)quote["reason"]=="locked" && !Flag(row,"start") && row["unlockTechs"] is JArray unlock && unlock.Count>0)
                            {
                                int tech=unlock[0].Type==JTokenType.String?t["techs"].IndexOf((string)unlock[0]):(int)unlock[0];
                                if(tech>=0 && tech<t["techs"].Count && At(s["nations"]["tech"],n*t["techs"].Count+tech)!=1)
                                    entry["requiredTech"]=t["techs"][tech]["id"];
                            }
                        }
                        else entry["reason"]=owned?"fixed":"not_own";
                        options[type]=entry;
                    }
                    var directory=new IndustryDirectory(w,n);
                    var totals=new (double output,double transport,double used)[nations.Length];
                    for(int index=0; index<buildings.Count; index++)
                    {
                        var b=(JObject)buildings[index];
                        int i=(int)b["state"];
                        if(!own.Contains(i) && i!=target)continue;
                        // Books include plots and conversions too. Sum each state in original building order.
                        var acct=b["acct"] as JObject;
                        totals[i].output+=(WeeklyAccount.Read(acct,WeeklyAccount.Field.Revenue)-WeeklyAccount.Read(acct,WeeklyAccount.Field.Inputs))*52;
                        if((string)t.Find("buildings",(string)b["type"])?["group"]=="Transport" && !(D(b,"levels")<=0))
                        {
                            double levels=D(b,"levels");
                            totals[i].transport+=levels;
                            totals[i].used+=levels*Math.Max(0,Math.Min(1,BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1));
                        }
                        if (Flag(b,"plot") || b["into"]?.Type is not (null or JTokenType.Null)) continue;
                        var site=new JObject { ["state"]=State(i),["closed"]=Flag(b,"closed"),["short"]=Flag(b,"short") };
                        Copy(site,b,"id","type","method","levels","capacity");
                        BuildingMetrics.Project(b,site,BuildingMetrics.Field.StaffFill);
                        BuildingMetrics.Project(b,site,BuildingMetrics.Field.Run);
                        Copy(site,WeeklyAccount.View(b["acct"]),"revenue");
                        if(i==selected)
                        {
                            string type=(string)b["type"],group=(string)t.Find("buildings",type)?["group"]??"";
                            var (staff,need)=directory.Staff(b);
                            bool staffed=Flag(labour,"p10") && b["emp"] is JArray;
                            double profit=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Profit);
                            site["staff"]=staffed?staff:(double?)null;
                            site["need"]=staffed?need:(double?)null;
                            site["profit"]=profit;
                            site["perWorker"]=staffed && staff>0 ? profit/(staff*1000) : (double?)null;
                            site["costs"]=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Wages)+WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Inputs);
                            site["idle"]=Flag(b,"mothballed");
                            site["strike"]=(s["politics"]?["strikes"] as JArray)?.Any(x=>(int)x["state"]==i&&(int)x["until"]>(int)s["week"])==true && NativeWages.Stopped(w,index);
                            Sector(site,type,group);
                        }
                        sites.Add(site);
                    }
                    StateDetails(view,selected);
                    view["books"]=Books(totals,selectedGoodOnly ? selected : -1);
                    view["land"]=Land(target<0?cap:target);
                    view["mood"]=Mood(target<0?cap:target);
                }
                view["commodities"]=Commodities(cap,route=="good",target<0?cap:target,
                    selectedGoodOnly && route=="good" ? id.Split('|')[0] : null,selectedGoodOnly && route=="state");
                if (Request is GoodsRequest request && view["commodities"].FirstOrDefault(x=>x["hasOrders"]!=null) is JToken focused)
                    view["goodsReport"]=new JObject {
                        ["good"]=focused["id"],["requested"]=request.Good,["state"]=request.State,
                        ["tab"]=request.Tab,["partners"]=request.Partners,["complete"]=true };
            }

            JObject Process(JToken b)
            {
                var method=Method(b);
                if (method==null) return null;
                double throughput=(BuildingMetrics.Read(b,BuildingMetrics.Field.Run)??1)*(BuildingMetrics.Read(b,BuildingMetrics.Field.InputFactor)??1);
                JArray Lines(string side,double total,double? made=null)
                {
                    var rows=new JArray();
                    foreach (var part in method[side] as JArray??new JArray())
                    {
                        if (D(part,"qty")<=0) continue;
                        int g=t["goods"].IndexOf((string)part["good"]);
                        rows.Add(new JObject { ["good"]=part["good"],["price"]=g<0?0:At(m["price"],(int)b["state"]*G+g),
                            ["qty"]=D(part,"qty")*D(b,"capacity")*throughput });
                    }
                    double units=rows.Sum(x=>D(x,"qty")), scale=made.HasValue && units>0 ? made.Value/units : 1;
                    double worth=rows.Sum(x=>D(x,"qty")*scale*D(x,"price"));
                    foreach (var row in rows)
                    {
                        row["value"]=worth>0 ? total*D(row,"qty")*scale*D(row,"price")/worth : total/rows.Count;
                        NativeWorld.Put(row,"qty",D(row,"qty")*scale);
                    }
                    return rows;
                }
                var a=b["acct"] as JObject;
                return new JObject { ["throughput"]=throughput,["inputs"]=Lines("inputs",WeeklyAccount.Read(a,WeeklyAccount.Field.Inputs)),
                    ["outputs"]=Lines("outputs",WeeklyAccount.Read(a,WeeklyAccount.Field.Revenue),WeeklyAccount.Read(a,WeeklyAccount.Field.Made)) };
            }
        }
    }
}
