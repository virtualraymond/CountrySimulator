using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class IndustryViews
    {
        internal static string LevelSlot(string type)=>Projection.Farms.Contains(type)?"arable":type=="fishery"?"fish":type=="timbercamp"?"forest":null;
        internal static double? LevelLimit(GameTables tables,JObject b,Dictionary<(int,string),double> used)
        {
            string type=(string)b["type"];
            int i=(int)b["state"];
            var state=tables["states"][i];
            if(tables.Find("buildings",type)?["output"]?.Type==JTokenType.String) return null;
            if(type=="port"||type=="shipyard") return (double?)state["harbour"]>0?(double?)null:0;
            if(Projection.Crops.TryGetValue(type,out var crop) && state["crops"]?.Values<string>().Contains(crop)!=true) return 0;
            if(Projection.Deposits.TryGetValue(type,out var mineral)) return (double?)state["deposits"]?.FirstOrDefault(x=>(string)x["good"]==mineral)?["known"]??0;
            string slot=LevelSlot(type);
            if(slot==null) return null;
            return Math.Max(0,((double?)state["slots"]?[slot]??0)-(used[(i,slot)]-(double)b["capacity"]));
        }

        sealed partial class Projection
        {
            readonly Dictionary<(int,string),double> levels=new Dictionary<(int,string),double>();
            readonly Dictionary<(int,string),double> queued=new Dictionary<(int,string),double>();
            readonly Dictionary<string,List<JObject>> uses=new Dictionary<string,List<JObject>>();
            readonly Dictionary<(string,string),Dictionary<string,JObject>> amounts=new Dictionary<(string,string),Dictionary<string,JObject>>();
            readonly Dictionary<string,string> maker=new Dictionary<string,string>();
            internal static readonly Dictionary<string,string> Deposits=new Dictionary<string,string> {
                ["rubberp"]="rubber",["coalmine"]="coal",["ironmine"]="iron",["goldmine"]="gold",
                ["silvermine"]="silver",["sulfurpit"]="sulphur",["derrick"]="oil",["coppermine"]="copper" };
            internal static readonly Dictionary<string,string> Crops=new Dictionary<string,string> {
                ["cottonp"]="cotton",["sugarp"]="sugar",["tobaccop"]="tobacco",["teap"]="tea",["coffeep"]="coffee",
                ["silkp"]="silk",["vineyard"]="vine",["stock"]="pasture" };
            static readonly string[] Sides={"outputs","inputs"};
            static bool Host(JObject row,string type)
            {
                if (type==null) return false;
                if (Deposits.TryGetValue(type,out var good))
                    return (row["deposits"] as JArray)?.Any(d=>(string)d["good"]==good && D(d,"known")>0)==true;
                string slot=Farms.Contains(type)?"arable":type=="timbercamp"?"forest":type=="fishery"?"fish":null;
                if (slot==null) return true;
                return D(row["slots"],slot)>0 && (!Crops.TryGetValue(type,out var crop) ||
                    (row["crops"] as JArray)?.Values<string>().Contains(crop)==true);
            }

            void Index(bool detailed,string focus)
            {
                if (!detailed)
                {
                    var primary=new HashSet<string>();
                    foreach (var b in t.Rows("buildings"))
                    {
                        string type=(string)b["id"];
                        if (!defaults.TryGetValue(type,out var def)) continue;
                        int i=0;
                        foreach (var x in def["outputs"] as JArray??new JArray())
                        {
                            string id=(string)x["good"];
                            if (D(x,"qty")>0 && ((i==0 && primary.Add(id)) || !maker.ContainsKey(id))) maker[id]=type;
                            i++;
                        }
                    }
                    return;
                }
                var active=new Dictionary<string,int>();
                foreach (var b in buildings)
                {
                    int state=(int)b["state"];
                    if (!own.Contains(state)) continue;
                    string type=(string)b["type"], method=(string)b["method"];
                    var recipe=Method(b);
                    if (!Flag(b,"plot") && type!="plots" && b["into"]?.Type is null or JTokenType.Null)
                    {
                        foreach (string part in (method??"undefined").Split('+')) active[part]=active.GetValueOrDefault(part)+1;
                        foreach (string id in (recipe?["outputs"] as JArray??new JArray()).Select(x=>(string)x["good"]).Distinct())
                            if (focus==null || id==focus) levels[(state,id)]=levels.GetValueOrDefault((state,id))+D(b,"levels",D(b,"built"));
                    }
                    if (method==null || !(recipe?["outputs"] is JArray outputs) || outputs.Count==0 || D(outputs[0],"qty")<=0) continue;
                    var a=WeeklyAccount.View(b["acct"]);
                    double k=(D(a,"made")!=0?D(a,"made"):D(a,"sold"))/D(outputs[0],"qty");
                    foreach (var side in Sides)
                    foreach (var line in recipe[side] as JArray??new JArray())
                    {
                        if ((focus!=null && (string)line["good"]!=focus) || D(line,"qty")<=0) continue;
                        var key=((string)line["good"],side);
                        if (!amounts.TryGetValue(key,out var byType)) amounts[key]=byType=new Dictionary<string,JObject>();
                        if (!byType.TryGetValue(type,out var r)) byType[type]=r=new JObject { ["type"]=type };
                        NativeWorld.Put(r,"amount",D(r,"amount")+k*D(line,"qty"));
                        NativeWorld.Put(r,"levels",D(r,"levels")+D(b,Flag(b,"plot")?"built":"levels"));
                    }
                }
                var products=new Dictionary<string,HashSet<string>>();
                bool Missing(string id)
                {
                    if (!t.Has("techs")) return false;
                    int i=t["techs"].IndexOf(id);
                    return i<0 || At(s["nations"]["tech"],n*t["techs"].Count+i)!=1;
                }
                foreach (var row in t.Rows("methods").Concat(t.Rows("methodsteps")))
                {
                    string type=(string)row["building"];
                    var delta=row["delta"] as JObject;
                    if (string.IsNullOrEmpty(type) || (string)row["group"]=="alias" || (delta!=null && type=="plots")) continue;
                    var tech=delta==null ? t.Find("buildings",type)?["unlockTechs"] as JArray : null;
                    JArray needs=null;
                    foreach (var side in Sides)
                    foreach (var x in (delta??row)[side] as JArray??new JArray())
                    {
                        string id=(string)x["good"];
                        if ((focus!=null && id!=focus) || D(x,"qty")<=0) continue;
                        needs??=new JArray((row["needs"] as JArray??new JArray()).Values<string>()
                            .Concat((tech??new JArray()).Values<string>()).Distinct().Where(Missing));
                        if (!uses.TryGetValue(id,out var list)) uses[id]=list=new List<JObject>();
                        list.Add(new JObject { ["side"]=side,["type"]=type,["name"]=row["name"]??row["id"],
                            ["qty"]=x["qty"],["needs"]=needs,["sites"]=active.GetValueOrDefault((string)row["id"]) });
                        if (side!="outputs" || delta!=null) continue;
                        if (!products.TryGetValue(type,out var set)) products[type]=set=new HashSet<string>();
                        set.Add(id);
                    }
                }
                foreach (var x in (s["sites"] as JArray??new JArray()).Concat(s["fiscal"]?["queue"] as JArray??new JArray()))
                {
                    int state=(int)x["state"]; string type=(string)x["type"];
                    if (!own.Contains(state) || Flag(x,"abandoned") || Flag(x,"done") || type=="plots" ||
                        !products.TryGetValue(type,out var set)) continue;
                    foreach (var id in set) queued[(state,id)]=queued.GetValueOrDefault((state,id))+D(x,"size");
                }
            }

            JArray Commodities(int cap,bool detailed,int selected,string requested,bool localOnly)
            {
                bool hasServices=t.Has("services");
                bool Visible(JToken row)=>hasServices || (string)row["kind"] is not ("service" or "freight");
                // Match the goods picker, including its fallback for stale or missing IDs.
                string focus=null;
                if (requested!=null)
                {
                    for (int g=0;g<G;g++)
                    {
                        var row=t["goods"][g];
                        if (!Visible(row)) continue;
                        string key=(string)row["id"];
                        focus??=key;
                        if (key==requested) { focus=key; break; }
                    }
                    if (focus==null) return new JArray();
                }
                Index(detailed,focus);
                var output=new JArray(); var stock=s["stocks"];
                bool cleared=detailed && Enumerable.Range(0,G*nations.Length).Any(i=>At(m["supply"],i)+At(m["demand"],i)>0);
                for (int g=0;g<G;g++)
                {
                    var good=t["goods"][g]; string id=(string)good["id"];
                    if (!Visible(good)) continue;
                    var item=new JObject { ["id"]=id,["name"]=string.IsNullOrEmpty((string)good["name"])?good["id"]:good["name"] };
                    if (focus!=null && id!=focus) { output.Add(item); continue; }
                    int idx=cap*G+g;
                    var local=new JObject();
                    item["price"]=At(m["price"],idx); item["base"]=At(m["base"],idx);
                    item["local"]=local;
                    if (detailed)
                    {
                        var list=new JArray((uses.GetValueOrDefault(id)??new List<JObject>()).OrderBy(x=>x["needs"].HasValues)
                            .ThenByDescending(x=>(int)x["sites"]));
                        item["uses"]=list;
                        item["maker"]=list.FirstOrDefault(x=>(string)x["side"]=="outputs" && !x["needs"].HasValues)?["type"];
                    }
                    else item["maker"]=maker.GetValueOrDefault(id);
                    double supply=0,demand=0,qty=0;
                    foreach (int st in states)
                    {
                        int i=st*G+g;
                        double shelf=At(stock["qty"],i), inputs=At(stock["inQty"],i), store=At(stock["store"],i);
                        double sell=At(m["supply"],i), buy=At(m["demand"],i);
                        supply+=sell; demand+=buy; qty+=shelf+inputs+store;
                        // State tabs share the selected location. Keep national totals for the picker.
                        if(localOnly && st!=selected) continue;
                        var row=new JObject { ["price"]=At(m["price"],i),["base"]=At(m["base"],i),["supply"]=sell,
                            ["demand"]=buy,["fill"]=At(m["fill"],i),["made"]=At(flows["made"],i,sell),["used"]=At(flows["used"],i,buy),
                            ["imp"]=At(flows["shippedIn"],i),["exp"]=At(flows["shippedOut"],i),["balance"]=sell-buy,
                            ["stock"]=shelf+inputs+store,["shelf"]=shelf,["inputs"]=inputs,["store"]=store,["spoiled"]=At(flows["spoiled"],i) };
                        double band=At(m["band"],i), price=At(m["price"],i), basis=At(m["base"],i), ratio=price/basis;
                        row["band"]=band>0?"Short":band<0?"Glut":!(basis>0)?"no market":ratio<.75?"cheap":ratio<.9?"low":ratio<1.15?"normal":ratio<1.3?"high":"expensive";
                        if(m["lastPrice"]!=null) row["last"]=At(m["lastPrice"],i);
                        if (detailed)
                        {
                            row["levels"]=levels.GetValueOrDefault((st,id)); row["queued"]=queued.GetValueOrDefault((st,id));
                            row["host"]=Host(t["states"][st],(string)item["maker"]);
                        }
                        local[State(st)]=row;
                    }
                    item["supply"]=supply; item["demand"]=demand; item["stock"]=qty;
                    if (detailed) Details(item,id,g,idx,cleared);
                    else
                    {
                        var samples=owner.prices.Prices(selected*G+g);
                        var priced=samples.Values<double>().Where(x=>x>0&&!double.IsInfinity(x)).ToArray();
                        if(priced.Length>1) { item["change"]=priced[priced.Length-1]/priced[0]-1; item["span"]=samples.Count; }
                    }
                    output.Add(item);
                }
                return output;
            }

            JObject Tariff(int g,bool import)
            {
                var nat=s["nations"]; int j=n*G+g;
                int law=(int)At(nat["tariffLevel"],n);
                double tax=law==0?0:law==1&&!import?.2:.5, subsidy=law==1&&import?.2:.5;
                string key=import?"tariffImp":"tariffExp";
                int wk=(int)At(nat[key+"Wk"],j,-1000000), age=(int)s["week"]-wk;
                bool active=wk> -1000000 && age<13;
                var steps=new JArray();
                string[] names={"Maximum Subventions","High Subventions","Low Subventions","No Tariffs or Subventions","Low Tariffs","High Tariffs","Maximum Tariffs"};
                for (int i=3;i>=-3;i--)
                {
                    double cap=i<0 ? subsidy : tax;
                    steps.Add(new JObject { ["level"]=i,["name"]=names[i+3],["cap"]=cap,["rate"]=cap*(Math.Abs(i) switch { 1=>.25,2=>.5,3=>1,_=>0 }) });
                }
                return new JObject { ["level"]=At(nat[key],j,tax>0?1:0),["locked"]=active && age>1,
                    ["until"]=active ? wk+13 : (int?)null,["undoUntil"]=active && age<=1 ? wk+1 : (int?)null,["steps"]=steps };
            }

            void Details(JObject item,string id,int g,int idx,bool cleared)
            {
                var overseas=new JArray();
                if(s["continent"]?["overseas"] is JObject ocean)
                {
                    double rate=At(s["nations"]["par"],n,1);
                    if(rate==0) rate=1;
                    int regionIndex=0;
                    foreach(var region in t.Rows("overseas_regions"))
                    {
                        int cell=regionIndex++*G+g;
                        double direction=At(ocean["side"],cell);
                        if(direction==0) continue;
                        overseas.Add(new JObject { ["region"]=region["id"],["name"]=region["name"]??region["id"],
                            ["side"]=direction>0?"buys":"sells",["price"]=At(ocean["price"],cell)/rate,["ref"]=At(ocean["ref"],cell)/rate });
                    }
                }
                item["overseas"]=overseas;
                item["history"]=owner.prices.Prices(idx);
                var orders=NativeOrderTally.Rows(w,n,g);
                if (orders["week"]?.Type==JTokenType.Integer)
                {
                    foreach (var row in orders["buy"].Concat(orders["sell"]))
                    foreach (var part in row["parts"] as JArray??new JArray())
                        if ((string)part["region"] is string region) part["regionName"]=t.Find("overseas_regions",region)?["name"]??region;
                    item["orders"]=orders;
                }
                JArray Side(string side) => amounts.TryGetValue((id,side),out var values)?
                    new JArray(values.Values.OrderByDescending(x=>D(x,"amount"))):new JArray();
                item["sold"]=Side("outputs"); item["bought"]=Side("inputs");
                item["duty"]=At(s["fiscal"]?["duty"],n*G+g);
                item["net"]=At(s["nations"]["dutyImp"],n*G+g)+At(s["nations"]["dutyExp"],n*G+g);
                item["tariffs"]=new JArray(Tariff(g,true),Tariff(g,false));
                var production=new Dictionary<int,double>(); var prices=new List<JObject>();
                var par=s["nations"]["par"] is JObject marker ? w.Column<double>(marker) : null;
                double supply=0,demand=0;
                for (int st=0;st<nations.Length;st++)
                {
                    int i=st*G+g, country=nations[st];
                    double sell=At(m["supply"],i), buy=At(m["demand"],i), price=At(m["price"],i);
                    if (cleared ? sell+buy>0 : price>0)
                        prices.Add(new JObject { ["state"]=State(st),["price"]=price*Tariffs.FxRate(par,country,n),["own"]=country==n });
                    production[country]=production.GetValueOrDefault(country)+At(flows["made"],i,sell);
                    supply+=sell; demand+=buy;
                }
                double made=production.GetValueOrDefault(n);
                var cheap=prices.OrderBy(x=>D(x,"price")).ToList();
                var dear=prices.OrderByDescending(x=>D(x,"price")).ToList();
                IEnumerable<JObject> Abroad(List<JObject> list) => list.Take(40).Where(x=>!Flag(x,"own")).Take(3);
                int k=cheap.Count/2;
                item["world"]=new JObject { ["cheap"]=new JArray(cheap.Take(5)),["dear"]=new JArray(dear.Take(5)),
                    ["buy"]=new JArray(Abroad(cheap).Where(x=>D(x,"price")<D(item,"price"))),
                    ["sell"]=new JArray(Abroad(dear).Where(x=>D(x,"price")>D(item,"price"))),
                    ["median"]=cheap.Count==0 ? (double?)null : cheap.Count%2==1?D(cheap[k],"price"):(D(cheap[k-1],"price")+D(cheap[k],"price"))/2,
                    ["spread"]=cleared && cheap.Count>0 && D(cheap[0],"price")>0 ? D(dear[0],"price")/D(cheap[0],"price") : (double?)null,
                    ["supply"]=supply,["demand"]=demand,["made"]=made,["total"]=production.Values.Sum(),
                    ["rank"]=1+production.Values.Count(q=>q>made),["producers"]=production.Values.Count(q=>q>0) };
                item["needs"]=new JArray(t.Rows("needs").Where(r=>(r["goods"] as JArray)?.Any(x=>(string)x["good"]==id)==true)
                    .Select(r=>{
                        var need=new JObject { ["name"]=r["name"]??r["id"],["wealth"]=r["values"] is JArray };
                        if(r["values"] is JArray amounts)
                        {
                            var values=amounts.Values<double>().ToArray();
                            need["from"]=Array.FindIndex(values,x=>x>0)+1;
                            need["to"]=Array.FindLastIndex(values,x=>x>0)+1;
                        }
                        else
                        {
                            var bands=new[]{"subsistence","basic","comfortable","prosperous"}.Where(key=>D(r["basket"],key)>0).ToArray();
                            if(bands.Length>0){ need["from"]=bands[0]; need["to"]=bands[bands.Length-1]; }
                        }
                        return need;
                    }));
            }
        }
    }
}
