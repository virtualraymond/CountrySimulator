# ExplanationViewsDrawer.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ExplanationViewsDrawer.cs`
- JavaScript reference: `worker/explain/index.js`
- Model: claude-opus-5-5 (high effort); 9281 tokens in, 11388 out, about $0.26
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

All speedup figures are estimates and have not been measured.

1. **Hot-path restructuring: the `sPrice` column is decoded once.** Before, `ServiceCells()` decoded the services price column through `world.Column` to get its width, and then `Copy` decoded the same column again. Now the marker is looked up once and one decode is used for both the width check and the copy. If `world.Column` does not cache, that column's cost in `Record` halves (about 2×). If it caches, the gain is negligible. The result is the same because the width test is always true for the source it was measured from.
2. **Data layout / hoisting: JToken lookups lifted out of loops.** `w["nations"]` and `w["markets"]` were string-keyed dictionary lookups run on every loop pass. The debt-ratio loop did two per nation and the fed loop did one per state. They are now fetched once. Estimated 1.2–1.5× on those loops.
3. **Allocations: history slot dictionaries are reused.** Each week used to allocate a new `Dictionary<string,float[]>` for its slot. A slot that already exists is now cleared and reused. When the week sequence breaks, `Array.Clear` still nulls every slot, exactly as before. This removes one dictionary and its bucket growth per week, roughly 10–20% less garbage per `Record` call.
4. **Allocations / regex: `Humanize` uses static regexes and a static table list.** The two patterns are now static `Regex` instances with the same `ECMAScript` options, so there is no regex-cache lookup or lock per call. The six-name table array was allocated on every regex match and is now a static array. Estimated 1.3–2× for `Humanize` and `LinkTitle`.
5. **Algorithmic: field lookup uses a HashSet.** `Fields.Contains`, a linear LINQ scan over about 30 strings, became a `HashSet<string>` lookup in `Series` using ordinal comparison, the same equality as before. The error text still joins the original `Fields` array in its original order. Estimated 5–10× for that check.
6. **Allocations: LINQ removed from `LinkTitle`.** `Skip/Select` became a plain loop into a `string[]`. The `string.Join` output is identical. Small gain, about 1.2×.
7. **Allocations: `Array.ConvertAll` replaced with a plain loop.** The per-element `(float)` cast is the same, so values are identical. This removes a delegate call per state. Small gain.

## Risks

- **Change 3:** this only matters if code elsewhere in the partial class keeps a reference to a slot dictionary across weeks. Nothing in this file does, and stale data is never read because `Series` only touches the last `historyCount` slots. Every other change gives identical results, ordering and exceptions.
- **Not done:** replacing `Get(...)` with direct `double[]` column access, and pooling the sample `float[]` buffers. Both would be larger gains. They were left out because:
  - `Get`'s defaulting and NaN rules are defined in another file.
  - The `price` slot can alias the caller's `prices` array, so pooled buffers could overwrite caller data.

## Optimised file

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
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
        static readonly HashSet<string> FieldSet = new HashSet<string>(Fields, StringComparer.Ordinal);

        const RegexOptions HumanizeOptions = RegexOptions.ECMAScript;
        static readonly Regex BuildingPattern = new Regex(@"\b([a-z][a-z0-9_]*):([a-z][a-z0-9_]*)\b", HumanizeOptions);
        static readonly Regex NamePattern = new Regex(@"\b[a-z][a-z0-9_]*\b", HumanizeOptions);
        static readonly string[] NameTables = {"states","nations","overseas_regions","interest_groups","professions","goods"};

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
            var dims=w["dims"];
            int states=(int)dims["nStates"],goods=(int)dims["nGoods"];
            int slotIndex=historyCount++%52;
            var slot=history[slotIndex];
            if(slot==null) history[slotIndex]=slot=new Dictionary<string,float[]>();
            else slot.Clear();
            int nations=(int)dims["nNations"];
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
            var markets=w["markets"];
            var flows=w["flows"];
            int cells=states*goods;
            if(prices!=null && prices.Length==cells)slot["price"]=prices;
            else Copy("price",markets?["price"],cells);
            Copy("supply",markets?["supply"],cells);
            Copy("demand",markets?["demand"],cells);
            Copy("shippedIn",flows?["shippedIn"],cells);
            // sPrice: one column decode serves both the width (ServiceCells) and the copy.
            if((w["services"] as JObject)?["price"] is JObject sMarker)
            {
                var source=world.Column(sMarker);
                var samples=new float[source.Length];
                if(source is double[] doubles)
                    for(int i=0;i<samples.Length;i++) samples[i]=(float)doubles[i];
                else Array.Copy(source,samples,source.Length);
                slot["sPrice"]=samples;
            }
            var nationsTok=w["nations"];
            Copy("treasury",nationsTok["treasury"],nations);
            Copy("outputYear",nationsTok["outputYear"],nations);
            Copy("conf",(w["banks"] as JObject)?["conf"],nations);
            Copy("standing",(w["verdict"] as JObject)?["standing"]??(w["progress"] as JObject)?["standing"],nations);
            Copy("rpWeek",(w["research"] as JObject)?["rate"],nations);
            Copy("unrest",(w["politics"] as JObject)?["unrest"],states);
            var households=w["households"];
            Copy("jobless",households?["jobless"],states);
            if(nationsTok["debt"] is JObject && nationsTok["outputYear"] is JObject)
            {
                var ratio=slot["debtRatio"]=new float[nations];
                for(int nId=0;nId<nations;nId++)
                {
                    double output=Get(nationsTok,"outputYear",nId);
                    ratio[nId]=output>0?(float)(Get(nationsTok,"debt",nId)/output):float.NaN;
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
            var sOutput=new float[weekly.Length];
            for(int i=0;i<sOutput.Length;i++) sOutput[i]=(float)weekly[i];
            slot["sOutput"]=sOutput;
            var fed=slot["fed"]=new float[states];
            int g=DrawerStaple();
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
                fed[s]=(float)(heads>0?food/heads:g>=0?Get(markets,"hhFill",s*goods+g,1):1);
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
            var dims=w["dims"];
            int states=(int)dims["nStates"],nations=(int)dims["nNations"];
            int width=field switch {
                "price" or "supply" or "demand" or "shippedIn" or "stockAll"=>states*(int)dims["nGoods"],
                "sOutput" or "fed" or "jobless" or "unrest"=>states, "taxWeek"=>6*nations, "spendWeek"=>18*nations,
                "sPrice"=>ServiceCells(), "pWage" or "pHead" or "voice" or "osPurse" or "osPrice" or "bProfit" or "bMade" or "bEmp"=>0,
                _=>field!=null && FieldSet.Contains(field)?nations:-1 };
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
                var wordTok=line["word"];
                bool word=wordTok!=null && wordTok.Type!=JTokenType.Null && wordTok.ToString()!="False";
                var valueTok=line["value"];
                bool missing=valueTok==null || valueTok.Type==JTokenType.Null;
                Add(line,0,word||!sum&&missing?"":DisplayValue((string)line["unit"]??unit,valueTok),sum);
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
            string Building(Match match)
            {
                string state=match.Groups[1].Value, type=match.Groups[2].Value;
                if(t["states"]?["index"]?[state]?.Type!=JTokenType.Integer ||
                    t["buildings"]?["index"]?[type]?.Type!=JTokenType.Integer) return match.Value;
                string place=(string)Row("states",Idx("states",state))?["name"]??state;
                string building=(string)Row("buildings",Idx("buildings",type))?["name"]??type;
                return place+" "+building.ToLowerInvariant();
            }
            string Name(Match match)
            {
                string key=match.Value;
                var tables=NameTables;
                for(int i=0;i<tables.Length;i++)
                {
                    string table=tables[i];
                    if(t[table]?["index"]?[key] is JValue index && index.Type==JTokenType.Integer)
                    {
                        string name=(string)Row(table,(int)index)?["name"]??key;
                        return table=="goods"?name.ToLowerInvariant():name;
                    }
                }
                return key;
            }
            string text=BuildingPattern.Replace(label,Building);
            text=NamePattern.Replace(text,Name);
            return text.Length==0?text:char.ToUpperInvariant(text[0])+text.Substring(1);
        }

        string LinkTitle(string id)
        {
            var parts=id.Split(':');
            if(parts.Length<2 || !LinkKinds.TryGetValue(parts[0],out var kind)) return id;
            int start=parts[0]=="route" && parts.Length>3?2:1;
            var shown=new string[parts.Length-start];
            for(int i=start;i<parts.Length;i++)
                shown[i-start]=Humanize(parts[i].Replace(">"," > ")).Replace(" > "," → ").Replace('_',' ');
            return kind+": "+string.Join(", ",shown);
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
```