#if !UNITY_5_3_OR_NEWER
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ExplanationViews
    {
        public ProgressViews Journal { get; set; }
        // Keep the journal's weekly samples in the same precision as the browser rings.
        readonly Dictionary<string,float[]>[] history = new Dictionary<string,float[]>[52];
        int historyCount, lastWeek;
        static readonly string[] Fields = ("price sPrice supply demand shippedIn stockAll outputYear conf treasury bankRate "+
            "lendGrowth debtRatio ownersCash conGov conPriv sOutput jobless fed unrest rpWeek standing farmShare "+
            "taxWeek spendWeek pWage pHead metalValue priceLevel voice osPurse osPrice").Split(' ');

        public void Record(NativeWorld current,int n,JObject scratch,JArray reasons,float[] prices=null,double[] stateOutput=null)
        {
            Bind(current,n);
            int week=(int)w["week"];
            if(historyCount>0 && week!=lastWeek+1)
            {
                historyCount=0;
                Array.Clear(history,0,history.Length);
            }
            lastWeek=week;
            int states=(int)w["dims"]["nStates"],goods=(int)w["dims"]["nGoods"];
            var slot=history[historyCount++%52]=new Dictionary<string,float[]>();
            int nations=(int)w["dims"]["nNations"];
            void Copy(string key,JToken marker,int width)
            {
                if(!(marker is JObject)) return;
                var source=world.Column(marker);
                if(source.Length!=width) return;
                var samples=new float[source.Length];
                if(source is double[] doubles)
                    for(int i=0;i<samples.Length;i++) samples[i]=(float)doubles[i];
                else Array.Copy(source,samples,source.Length);
                slot[key]=samples;
            }
            if(prices!=null && prices.Length==states*goods)slot["price"]=prices;
            else Copy("price",w["markets"]?["price"],states*goods);
            Copy("supply",w["markets"]?["supply"],states*goods);
            Copy("demand",w["markets"]?["demand"],states*goods);
            Copy("shippedIn",w["flows"]?["shippedIn"],states*goods);
            Copy("sPrice",(w["services"] as JObject)?["price"],ServiceCells());
            Copy("treasury",w["nations"]["treasury"],nations);
            Copy("outputYear",w["nations"]["outputYear"],nations);
            Copy("conf",(w["banks"] as JObject)?["conf"],nations);
            Copy("standing",(w["verdict"] as JObject)?["standing"]??(w["progress"] as JObject)?["standing"],nations);
            Copy("rpWeek",(w["research"] as JObject)?["rate"],nations);
            Copy("unrest",(w["politics"] as JObject)?["unrest"],states);
            Copy("jobless",w["households"]?["jobless"],states);
            if(w["nations"]["debt"] is JObject && w["nations"]["outputYear"] is JObject)
            {
                var ratio=slot["debtRatio"]=new float[nations];
                for(int nId=0;nId<nations;nId++)
                {
                    double output=Get(w["nations"],"outputYear",nId);
                    ratio[nId]=output>0?(float)(Get(w["nations"],"debt",nId)/output):float.NaN;
                }
            }
            var weekly=stateOutput;
            if(weekly==null || weekly.Length!=states)
            {
                weekly=new double[states];
                foreach(var building in w["buildings"])
                {
                    var acct=building["acct"] as JObject;
                    weekly[(int)building["state"]]+=(WeeklyAccount.Optional(acct,WeeklyAccount.Field.Revenue)??0)-(WeeklyAccount.Optional(acct,WeeklyAccount.Field.Inputs)??0);
                }
            }
            slot["sOutput"]=Array.ConvertAll(weekly,v=>(float)v);
            var fed=slot["fed"]=new float[states];
            int g=DrawerStaple();
            var households=w["households"];
            var headCounts=world.Column(households["heads"]);
            int professions=states>0?headCounts.Length/states:0;
            var foodColumn=households["foodFill"] is JObject column && column["$ta"]!=null ? world.Column(column) : null;
            var headsNow=headCounts as double[];
            var fillNow=foodColumn as double[];
            for(int s=0;s<states;s++)
            {
                double heads=0,food=0;
                for(int p=0;p<professions;p++)
                {
                    int i=s*professions+p;
                    double amount=headsNow!=null?headsNow[i]:NativeWorld.NumberAt(headCounts,i);
                    if(amount<=0) continue;
                    heads+=amount;
                    food+=amount*(fillNow!=null && i<fillNow.Length?fillNow[i]:Get(households,"foodFill",i));
                }
                fed[s]=(float)(heads>0?food/heads:g>=0?Get(w["markets"],"hhFill",s*goods+g,1):1);
            }
            RecordWhy(scratch,reasons);
        }

        int DrawerStaple()
        {
            var needs=t["labourParams"]?["needs"];
            int staple=(int?)needs?["staple"]??-1;
            var first=staple>=0?needs["list"][staple]["items"][0]:null;
            return (string)first?["kind"]=="good"?(int)first["idx"]:(int?)t["goods"]?["index"]?["grain"]??-1;
        }

        partial void FedActions(string state,JObject view);

        int ServiceCells() => (w["services"] as JObject)?["price"] is JObject marker ? world.Column(marker).Length : 0;

        JObject Series(string field,int index,int weeks=52)
        {
            int states=(int)w["dims"]["nStates"],nations=(int)w["dims"]["nNations"];
            int width=field switch {
                "price" or "supply" or "demand" or "shippedIn" or "stockAll"=>states*(int)w["dims"]["nGoods"],
                "sOutput" or "fed" or "jobless" or "unrest"=>states, "taxWeek"=>6*nations, "spendWeek"=>18*nations,
                "sPrice"=>ServiceCells(), "pWage" or "pHead" or "voice" or "osPurse" or "osPrice" or "bProfit" or "bMade" or "bEmp"=>0,
                _=>Fields.Contains(field)?nations:-1 };
            if(width<0) return new JObject { ["error"]=$"series: no history for \"{field}\" (kept: {string.Join(", ",Fields)})" };
            if(index<0 || index>=width) return new JObject { ["error"]=$"series {field}: index {index} outside 0..{width-1}" };
            int held=Math.Min(historyCount,Math.Min(52,weeks==0?52:Math.Max(1,weeks)));
            var values=new JArray();
            for(int k=historyCount-held;k<historyCount;k++)
            {
                if(history[k%52].TryGetValue(field,out var samples) && FiniteNumber(samples[index]))
                    values.Add((double)samples[index]);
                else values.Add(JValue.CreateNull());
            }
            return new JObject { ["field"]=field,["fromWeek"]=lastWeek-held+1,["values"]=new JArray { values } };
        }

        static bool FiniteNumber(double v)=>!double.IsNaN(v) && !double.IsInfinity(v);
        static string DisplayValue(string unit,JToken value) =>
            value==null || value.Type==JTokenType.Null?"—":unit=="word"?value.ToString():Fmt(unit,(double)value);

        public static JObject Display(JObject entry)
        {
            string unit=(string)entry["unit"]??"qty";
            var lines=entry["lines"] as JArray??new JArray();
            var rows=new JArray();
            bool sum=(bool?)entry["sum"]==true;
            int end=sum?lines.Count-((int?)entry["extraInfo"]??0):0;
            double total=sum?(double?)entry["value"]??double.NaN:double.NaN;
            int dp=unit switch { "pct"=>Math.Abs(total)*100<10?3:2, "score"=>0, "permille"=>1, _=>Math.Abs(total)<10?2:0 };
            double k=Math.Pow(10,dp),units=JsRound(total*k),shown=0;
            string Amount(double raw)
            {
                double abs=Math.Abs(raw);
                if(dp==0 && abs<1000 && (unit=="money"||unit=="qty"||unit=="heads"))
                    return (unit=="money"?"£":"")+JsRound(abs).ToString(CultureInfo.InvariantCulture)+(unit=="heads" && JsRound(abs)!=0?"k":"");
                return Fmt(unit,abs);
            }
            void Add(JToken line,int sign,string text,bool extra=false)
            {
                var row=new JObject { ["key"]=line["key"],["icon"]=line["icon"],["label"]=line["label"],["sign"]=sign,["text"]=text };
                if(line["link"]!=null) row["link"]=line["link"];
                if(extra) row["info"]=true;
                rows.Add(row);
            }
            for(int i=0;i<end;i++)
            {
                var line=lines[i];
                double v=(double?)line["value"]??0;
                if((string)line["key"]=="rounding" && Math.Abs(v)<=1e-9*Math.Max(1,Math.Abs(total))) continue;
                int sign=(int?)line["sign"]??1;
                double rounded=JsRound(v*k)*sign;
                shown+=rounded;
                string text=FiniteNumber(total)?Amount(rounded/k):Fmt(unit,v);
                Add(line,sign,(!Nonzero(text)?"±":sign<0?"−":sign>0?"+":"±")+text);
            }
            double difference=units-shown;
            if(FiniteNumber(difference) && difference!=0)
                Add(Info("rounding","rounding","info",0),Math.Sign(difference),(difference<0?"−":"+")+Amount(difference/k));
            for(int i=end;i<lines.Count;i++)
            {
                var line=lines[i];
                bool word=line["word"]!=null && line["word"].Type!=JTokenType.Null && line["word"].ToString()!="False";
                bool missing=line["value"]==null || line["value"].Type==JTokenType.Null;
                Add(line,0,word||!sum&&missing?"":DisplayValue((string)line["unit"]??unit,line["value"]),sum);
            }
            return new JObject { ["rows"]=rows, ["total"]=sum?Fmt(unit,units/k):DisplayValue(unit,entry["value"]) };
        }

        static readonly Dictionary<string,string> LinkKinds = new Dictionary<string,string>
        {
            ["egap"]="Gap to Expected Standard of Living",
            ["route"]="Trade route",
            ["price"]="Price",
            ["wage"]="Wage",
            ["rent"]="Rent",
            ["fed"]="Fed share",
            ["buse"]="Building",
            ["bprofit"]="Profit",
            ["balance"]="Treasury balance",
            ["spend"]="Spending",
            ["debt"]="Debt",
            ["disease"]="Disease",
            ["jobless"]="Unemployed",
            ["plots"]="Subsistence Farming",
            ["conf"]="Credit confidence",
            ["relations"]="Relations",
            ["campaign"]="Enactment",
            ["verdict"]="Verdict",
            ["rp"]="Innovation",
            ["unrest"]="Turmoil",
            ["leg"]="Freight leg",
            ["tariff"]="Tariff",
            ["cashband"]="Cash band",
            ["bond"]="Bond",
            ["needs"]="Standard of Living",
            ["sprice"]="Service price",
            ["ration"]="Rationing",
            ["deaths"]="Deaths",
            ["phase"]="Credit phase",
            ["pull"]="Sway",
            ["mix"]="What people buy",
            ["output"]="Output",
            ["literacy"]="Literacy",
            ["migration"]="Migration",
            ["realwage"]="Real wage",
            ["pool"]="Investment Pool",
            ["vital"]="Population rate",
            ["works"]="Works programme",
            ["bmargin"]="Margin",
            ["breserve"]="Reserve",
            ["bstaff"]="Staff",
            ["bwage"]="Wages paid",
            ["health"]="Bank health",
            ["lawstep"]="Law",
            ["mood"]="Approval",
            ["standing"]="Prestige",
            ["taxrate"]="Tax rate",
            ["techcost"]="Tech cost",
            ["voice"]="Clout",
            ["wants"]="Wants",
            ["crisis"]="Crisis",
            ["gold"]="Gold",
            ["coming"]="Coming",
            ["project"]="Project",
            ["glut"]="Glut",
            ["oprice"]="Overseas price",
            ["fx"]="Exchange rate",
            ["typeret"]="Return by type",
            ["moves"]="Profession moves",
            ["answer"]="Answer",
            ["gap"]="Gap to the leader",
            ["pop"]="People",
            ["sprofit"]="Building profit",
            ["gdp"]="Output a year",
            ["plevel"]="Price level",
        };

        string Humanize(string label)
        {
            string Building(System.Text.RegularExpressions.Match match)
            {
                string state=match.Groups[1].Value, type=match.Groups[2].Value;
                if(t["states"]?["index"]?[state]?.Type!=JTokenType.Integer ||
                    t["buildings"]?["index"]?[type]?.Type!=JTokenType.Integer) return match.Value;
                string place=(string)Row("states",Idx("states",state))?["name"]??state;
                string building=(string)Row("buildings",Idx("buildings",type))?["name"]??type;
                return place+" "+building.ToLowerInvariant();
            }
            string Name(System.Text.RegularExpressions.Match match)
            {
                string key=match.Value;
                foreach(var table in new[]{"states","nations","overseas_regions","interest_groups","professions","goods"})
                    if(t[table]?["index"]?[key] is JValue index && index.Type==JTokenType.Integer)
                    {
                        string name=(string)Row(table,(int)index)?["name"]??key;
                        return table=="goods"?name.ToLowerInvariant():name;
                    }
                return key;
            }
            const System.Text.RegularExpressions.RegexOptions options=System.Text.RegularExpressions.RegexOptions.ECMAScript;
            string text=System.Text.RegularExpressions.Regex.Replace(label,@"\b([a-z][a-z0-9_]*):([a-z][a-z0-9_]*)\b",Building,options);
            text=System.Text.RegularExpressions.Regex.Replace(text,@"\b[a-z][a-z0-9_]*\b",Name,options);
            return text.Length==0?text:char.ToUpperInvariant(text[0])+text.Substring(1);
        }

        string LinkTitle(string id)
        {
            var parts=id.Split(':');
            if(parts.Length<2 || !LinkKinds.TryGetValue(parts[0],out var kind)) return id;
            string Part(string part) => Humanize(part.Replace(">"," > ")).Replace(" > "," → ").Replace('_',' ');
            int start=parts[0]=="route" && parts.Length>3?2:1;
            return kind+": "+string.Join(", ",parts.Skip(start).Select(Part));
        }

        void Drawer(JObject view,JObject entry,int weeks)
        {
            view["entry"]=entry;
            var titles=new JObject();
            foreach(string key in entry["links"] as JArray??new JArray()) titles[key]=LinkTitle(key);
            view["linkTitles"]=titles;
            view["display"]=Display(entry);
            if(entry["spark"] is JObject spark)
                view["series"]=Series((string)spark["field"],(int?)spark["index"]??0,weeks);
            if(!(entry["bandBar"] is JObject b)) return;
            double at=(double?)b["at"]??double.NaN,lo=(double?)b["lo"]??double.NaN,hi=(double?)b["hi"]??double.NaN;
            if(!FiniteNumber(at) || !(hi>lo)) return;
            string unit=(string)entry["unit"];
            view["band"]=Fmt(unit,lo)+" … "+Fmt(unit,hi)+"  "+(at<lo?"▼ below the band":at>hi?"▲ above the band":"· inside the band");
            double normal=(double?)b["base"]??0, value=(double?)entry["value"]??double.NaN;
            if(!(normal>0) || !FiniteNumber(value)) return;
            double r=value/normal, pc=Math.Abs((r-1)*100);
            string scale=r<.75?"▼ cheap":r<.9?"▼ low":r<1.15?" normal":r<1.3?"▲ high":"▲ expensive";
            string change=pc<.5?"at normal":Fixed(pc,pc<10?1:0).Replace(",","")+"% "+(r>1?"above":"below")+" normal";
            view["headline"]=scale+" · "+change+" ("+Fmt(unit,normal)+")";
        }

        public JObject WhyTrail(string id)
        {
            JObject result=null;
            Why("drawer",id,ref result);
            return result?["trail"] as JObject;
        }

        public void Read(NativeWorld current,int n,string panel,JObject view)
        {
            if(panel==null || !panel.StartsWith("ui/",StringComparison.Ordinal)) return;
            int split=panel.IndexOf('|');
            string route=split<0?panel.Substring(3):panel.Substring(3,split-3);
            bool tooltip=route=="hint";
            if(tooltip) route="drawer";
            if(route!="drawer" && route!="why" && route!="problems") return;
            Bind(current,n);
            string id=split<0?"":panel.Substring(split+1);
            if(route=="drawer" && !id.StartsWith("reason:",StringComparison.Ordinal) &&
                !id.StartsWith("alert:",StringComparison.Ordinal) && !id.StartsWith("explain:",StringComparison.Ordinal))
            {
                Drawer(view,Explain(id.Length==0?"balance:"+Row("nations",me)["id"]:id),tooltip?52:26);
                if(id.StartsWith("fed:",StringComparison.Ordinal)) FedActions(id.Substring(4),view);
                return;
            }
            JObject result=null;
            Why(route,id,ref result);
            if(result==null) throw new InvalidOperationException("Missing explanation route "+route);
            foreach(var item in result.Properties()) view[item.Name]=item.Value;
            if(route=="drawer" && id.StartsWith("explain:fed:",StringComparison.Ordinal)) FedActions(id.Substring(12),view);
        }
    }
}
#endif
