using System;
using System.Linq;
using System.Collections.Generic;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class BuildingViews
    {
        static JObject Bloc(NativeWorld w,int n)
        {
            var d=w.State["diplo"] as JObject;
            int leader=(int)At(w,d?["union"],n,-1);
            return leader<0?null:d["blocs"].OfType<JObject>().FirstOrDefault(b=>(int)b["leader"]==leader);
        }

        static IEnumerable<(string text,double amount)> Effects(NativeWorld w,int n,string field)
        {
            if(!(Bloc(w,n)?["principles"] is JObject principles)) yield break;
            foreach(var entry in principles.Properties())
            {
                int level=(int)entry.Value;
                var group=w.Data["politicsConstants"]["PRINCIPLES"]["GROUPS"][entry.Name];
                if(group==null || level<1) continue;
                double value=(double?)group["levels"][Math.Min(3,level)-1][field]??0;
                if(value==0) continue;
                string pct=(Math.Floor(value*1000+.5)/10).ToString("+0.#;-0.#;0",System.Globalization.CultureInfo.InvariantCulture);
                yield return ("Trade League principle: "+(string)group["name"]+" "+pct+"%",value);
            }
        }

        static JArray Subsidies(NativeWorld w,int n)
        {
            var f=w.State["fiscal"]?["fullSubsidy"];
            var list=f is JArray arr ? n<arr.Count?arr[n]:null : (f as JObject)?[n.ToString()];
            return list as JArray ?? new JArray("wagonyard","railway","port");
        }

        static JObject Inputs(NativeWorld w,int n,int selectedState)
        {
            var x=w.State;
            var m=x["markets"];
            var local=new JObject();
            var lp=w.Data["labourParams"];
            int ns=(int)x["dims"]["nStates"],ng=(int)x["dims"]["nGoods"],np=(int)lp["nP"];
            int prof=(w.Data["professions"]?["rows"] as JArray)?.Count??0;
            var price=x["services"]?["price"];
            var services=price is JObject?w.Column(price):null;
            int nk=services==null?0:services.Length/ns;
            Array prices=null,sales=null,demand=null,wages=null,basis=null;
            for(int i=0;i<ns;i++) if((selectedState<0 || i==selectedState) && Nation(w,i)==n)
            {
                if(prices==null)
                {
                    prices=w.Column(m["price"]);
                    sales=w.Column(m["sellOrd"]??m["supply"]);
                    demand=w.Column(m["demand"]);
                    wages=w.Column(x["labour"]["wage"]);
                    if(m["base"] is JObject marker) basis=w.Column(marker);
                }
                JArray Slice(Array values,int stride,int? count=null)
                {
                    int start=i*stride,end=start+(count??stride);
                    var result=new JArray();
                    if(values is double[] numbers)
                        for(int j=start;j<end;j++) result.Add(new JValue(numbers[j]));
                    else
                        for(int j=start;j<end;j++) result.Add(new JValue(values.GetValue(j)));
                    return result;
                }
                var row=w.Data["states"]["rows"][i];
                var inputs=new JObject { ["price"]=Slice(prices,ng),["sales"]=Slice(sales,ng),
                    ["demand"]=Slice(demand,ng),["services"]=nk>0?Slice(services,nk):new JArray(),
                    ["yield"]=At(w,x["states"]["fertility"],i,(double?)row["farmYield"]??(double?)row["fertility"]??1),
                    ["wages"]=Slice(wages,np,prof),["workers"]=NativeWorld.NumberAt(wages,i*np+(int)lp["generic"]) };
                if(basis!=null) inputs["basis"]=Slice(basis,ng);
                local[i.ToString()]=inputs;
            }
            return local;
        }

        static JObject Locks(NativeWorld w,int n)
        {
            var locks=new JObject();
            var t=NativeData.Tables(w.Data);
            var groups=w.Data["politicsConstants"]["LG_IDS"].Values<string>().ToList();
            var principles=Bloc(w,n)?["principles"];
            bool Knows(string id)
            {
                int i=t["techs"].IndexOf(id);
                return i>=0 && At(w,w.State["nations"]["tech"],n*t["techs"].Count+i)==1;
            }
            foreach(string table in new[]{"methods","methodsteps"})
            foreach(var row in w.Data[table]?["rows"] as JArray ?? new JArray())
            {
                string id=(string)row["id"];
                bool locked=row["principle"] is JObject rule && ((int?)principles?[(string)rule["group"]]??0)<(int)rule["level"];
                if(t.Has("techs")) locked|=Flag(row,"openTech") ||
                    (!Flag(row,"start") && row["needs"] is JArray needs && !needs.Values<string>().All(Knows));
                if(locked)
                {
                    string text=(string)row["needsText"];
                    locks[id]=string.IsNullOrEmpty(text)?"Requires research":text;
                }
                else if(table=="methodsteps" && w.State["politics"] is JObject politics && row["forbiddenBy"] is JArray forbidden)
                    foreach(string law in forbidden)
                    {
                        var r=t.Find("laws",law);
                        int group=groups.IndexOf((string)r?["group"]);
                        if(group>=0 && At(w,politics["law"],n*groups.Count+group)==(int)r["order"]-1)
                        { locks[id]="Forbidden by "+(string)r["name"]; break; }
                    }
            }
            return locks;
        }

        static readonly string[] DirectoryFields={
            "id","state","type","levels","built","method","emp","ownerType","ownerNation",
            "closed","mothballed","short","cash"
        };

        static readonly string[] DirectoryAccountFields={"revenue","inputs","wages","profit"};

        // Opening status, productivity and the best-site link distinguish missing values from zero.
        internal static JToken DirectoryAccount(JToken account)
        {
            if (!(account is JObject row)) return account;
            if (row.Annotation<WeeklyAccount>()!=null)
                return new JObject {
                    ["revenue"]=WeeklyAccount.Read(row,WeeklyAccount.Field.Revenue),
                    ["inputs"]=WeeklyAccount.Read(row,WeeklyAccount.Field.Inputs),
                    ["wages"]=WeeklyAccount.Read(row,WeeklyAccount.Field.Wages),
                    ["profit"]=WeeklyAccount.Read(row,WeeklyAccount.Field.Profit) };
            var result=new JObject();
            foreach (string name in DirectoryAccountFields)
                if (row[name] is JToken value) result[name]=value;
            return result;
        }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            if(panel?.StartsWith("plan/",StringComparison.Ordinal) == true)
            {
                var plan=Funding(w,n);
                CompletePlan(w,n,panel.Substring(5),1,plan,this);
                view["plan"]=plan;
                return;
            }
            JObject selected=null;
            bool siteRequest=panel?.StartsWith("building-site/",StringComparison.Ordinal)==true;
            if(siteRequest)
            {
                string id=panel.Substring("building-site/".Length);
                selected=w.State["buildings"].OfType<JObject>().FirstOrDefault(b=>
                    (string)b["id"]==id && Nation(w,(int)b["state"])==n);
            }
            else if(panel?.StartsWith("project/",StringComparison.Ordinal)==true)
            {
                var parts=panel.Split('/');
                if(parts.Length!=3)return;
                int state=NativeData.Tables(w.Data)["states"].IndexOf(parts[2]);
                if(state>=0 && Nation(w,state)==n)
                    foreach(JObject b in w.State["buildings"])
                        if((int)b["state"]==state && (string)b["type"]==parts[1] && (double?)b["levels"]>0)
                        {
                            view["finishedSite"]=b["id"];
                            selected=b;
                            break;
                        }
                if(selected==null)
                {
                    history.Read(w,n,"construction-queue",view);
                    return;
                }
                siteRequest=true;
            }
            bool directoryOnly=panel=="buildings-directory";
            if(!directoryOnly && panel!="buildings" && !siteRequest) return;
            // A removed site still needs the full domestic list for the fallback picker.
            if(selected!=null)view["selectedBuilding"]=selected["id"];
            string selectedType=(string)selected?["type"];
            int selectedState=(int?)selected?["state"]??-1;
            var list=new JArray();
            var subsidies=Subsidies(w,n);
            foreach(JObject b in w.State["buildings"])
            {
                if(selected!=null && (string)b["type"]!=selectedType)continue;
                if(Nation(w,(int)b["state"])!=n)continue;
                if(selected!=null && !ReferenceEquals(selected,b))
                {
                    // Stable domestic balance ranking uses only type and weekly profit.
                    list.Add(new JObject { ["type"]=selectedType,["id"]=b["id"],
                        ["acct"]=new JObject { ["profit"]=WeeklyAccount.Read(b["acct"],WeeklyAccount.Field.Profit) } });
                    continue;
                }
                JObject copy;
                if(directoryOnly)
                {
                    if(Flag(b,"plot") || (string)b["type"]=="plots" || Has(b["into"]))continue;
                    copy=new JObject();
                    foreach(string field in DirectoryFields)
                        if(b[field] is JToken value)copy[field]=value;
                    if(b["acct"] is JToken account)copy["acct"]=DirectoryAccount(account);
                }
                else
                {
                    copy=(JObject)b.DeepClone();
                    NativeFirms.SoleOwner.Restore(b,copy);
                    BuildingMetrics.Project(b,copy,BuildingMetrics.Field.StaffFill);
                    BuildingMetrics.Project(b,copy,BuildingMetrics.Field.Run);
                    if(b["acct"]?.Annotation<WeeklyAccount>()!=null)copy["acct"]=WeeklyAccount.View(b["acct"]);
                }
                string type=(string)b["type"];
                copy["subsidised"]=!Flag(b,"plot") && !Flag(b,"closed") && type!="construction" &&
                    ((bool?)b["subsidyOrder"]??subsidies.Values<string>().Contains(type));
                if(!Flag(b,"closed") && !Flag(b,"plot") && !Has(b["into"]) && !Fixed(type) &&
                    !Flag(NativeData.Tables(w.Data).Find("buildings",type),"public"))
                    Offers(w,n,b,copy,saleOnly:directoryOnly);
                list.Add(copy);
            }
            if(!siteRequest)view["directory"]=IndustryDirectory.Facts(w,n);
            view["buildings"]=list;
            if(!directoryOnly)
            {
                view["methodInputs"]=Inputs(w,n,selectedState);
                view["methodLocks"]=Locks(w,n);
            }
            var seen=new HashSet<int>();
            var ids=new JArray();
            foreach(var site in w.State["sites"] as JArray ?? new JArray())
                if(site["retool"] is JObject r && !Flag(site,"done") && !Flag(site,"abandoned") && seen.Add((int)r["b"]))
                    ids.Add(w.State["buildings"][(int)r["b"]]["id"]);
            view["retooling"]=ids;
        }
    }
}
