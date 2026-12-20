# ContextViews.cs (act)

- C# file: `Unity/Assets/Simulation/Native/ContextViews.cs`
- JavaScript reference: `ui/kit/ctxmenu.js`
- Model: claude-opus-5-5 (high effort); 17349 tokens in, 17689 out, about $0.42
- Prompt: extreme performance, ranked by estimated speedup (output cap 64,000)
- Result: candidate not applied and not parity-checked.

---

## Changes

Ranked from largest to smallest expected gain. All speedups are estimates and have not been measured.

1. **Building lookup in `Building()`** (allocations, hot-path restructuring).
   - The original runs `FirstOrDefault` with a closure. For every building it re-converts `(string)bid` and allocates a decimal string for each integer `id`.
   - The new code scans the `JArray` with an index. It converts `bid` to a string once. String ids are compared without allocating. `long` ids are compared numerically against `bid`, but only when `bid` is the exact text form of that number, so the matches are the same as the string comparison.
   - The first element still goes through the original casts, so exceptions and their order are unchanged. A missing or non-array `buildings` value falls back to the original LINQ call.
   - Estimate: about 5–20× on this lookup for large building lists, with no per-building allocations (unmeasured).
2. **Final item filter in `Build()`** (allocations, copies).
   - `new JArray(items.Where(...))` deep-cloned every menu item, because each item already belonged to `items`.
   - The new code removes `map` items from `items` in place, walking forward, and returns `items` itself. The JSON output is identical.
   - Estimate: about 2–3× on menu assembly, and the LINQ iterator and closure are gone (unmeasured).
3. **Dedupe keys** (string building).
   - `act.ToString()` produced indented JSON for every action key. The new code uses `ToString(Formatting.None)`.
   - Indentation only adds whitespace between tokens and depends only on the token structure, so two acts give equal compact strings exactly when they give equal indented strings.
   - The `OfType<JObject>()` loop over `items` is now an indexed loop.
   - Estimate: about 1.5–2× on key generation (unmeasured).
4. **`Words` without `Regex.Replace`** (allocations).
   - A single char-buffer pass collapses each run of `[_.-]` into one space and upper-cases the first character with `ToUpperInvariant`.
   - It also drops the extra `Substring` and the concatenation.
   - Estimate: about 5–10× for this helper (unmeasured).
5. **`Bid` without `Regex.IsMatch`** (hot-path restructuring).
   - A manual ASCII digit check replaces the regex. It keeps .NET's `$` rule that allows one trailing `\n` before the end.
   - It still calls the same `long.TryParse` afterwards.
   - A `null` id still throws `ArgumentNullException`.
   - Estimate: about 5× for this helper (unmeasured).

## Risks

- **Change 3 (compact dedupe keys):** this is only exactly equivalent when no act contains a raw (`JRaw`) token. All acts here come from parsed JSON or are built in code, so none do. No other behaviour changes.
- **Left out on purpose:**
  - **Owners column:** making the owners column lazy would change when `w.Column` can throw, so it is still computed eagerly.
  - **Building cache:** caching a building-id index across calls would need invalidation hooks in `NativeWorld`, which lives in other files.
- **Existing differences from `ctxmenu.js`, left unchanged because this is an optimisation pass:**
  - The C# drops every `map` action; the JS keeps them.
  - The C# does not dedupe within the first section, and uses unsorted keys where the JS uses `stable()`.
  - The JS profession and building-type menus include map items that the C# lacks.

  Aligning these would change output, and some of it depends on the partial `Good` and `Country` methods in other files.

```csharp
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public sealed partial class ContextViews
    {
        // Menus are derived solely from the published world. A right click never drains alerts.
        public void Record(NativeWorld w,int n,JObject scratch,JArray reasons) { }

        public void Read(NativeWorld w,int n,string panel,JObject view)
        {
            const string prefix="ui/context/";
            if(panel==null || !panel.StartsWith(prefix,StringComparison.Ordinal)) return;
            view["menu"]=new Menu(w,n,GameTables.ReadJson(panel.Substring(prefix.Length))).Build();
        }

        sealed partial class Menu
        {
            readonly NativeWorld world;
            readonly GameTables t;
            readonly int me,week;
            readonly string nation;
            readonly JObject state,hit;
            readonly int[] owners;
            readonly JArray items=new JArray();
            readonly HashSet<string> seen=new HashSet<string>();
            string title,icon;

            public Menu(NativeWorld w,int n,JObject hit)
            {
                world=w;state=w.State;t=NativeData.Tables(w.Data);me=n;this.hit=hit;
                week=(int)state["week"];nation=(string)t["nations"][n]["id"];
                owners=w.Column<int>(state["states"]["nation"]);
            }

            // Same result as Regex.Replace(id??"","[_.-]+"," ") followed by upper-casing the first char.
            static string Words(string id)
            {
                if(string.IsNullOrEmpty(id)) return "";
                var buf=new char[id.Length];
                int len=0;bool run=false;
                for(int i=0;i<id.Length;i++)
                {
                    char c=id[i];
                    if(c=='_'||c=='.'||c=='-')
                    {
                        if(!run){buf[len++]=' ';run=true;}
                    }
                    else {buf[len++]=c;run=false;}
                }
                if(len==0) return "";
                buf[0]=char.ToUpperInvariant(buf[0]);
                return new string(buf,0,len);
            }
            string Name(string table,string key)=>(string)t.Find(table,key)?["name"]??Words(key);
            static bool Flag(JToken token)=>token!=null && token.Type!=JTokenType.Null && (bool)token;
            static JObject Action(string key,JToken value)=>new JObject {[key]=value};
            static JObject Open(string route,JObject args)=>Action("open",new JArray(route,args));
            static JObject Rule(string text=null)=>new JObject {["sep"]=true,["title"]=text};
            static JObject Item(string label,string ic,JObject act,string off=null)
            {
                var item=new JObject {["label"]=label,["icon"]=ic,["act"]=act};
                if(off!=null) item["off"]=off;
                return item;
            }
            // Compact serialisation: equal exactly when the indented form is equal (whitespace only between tokens).
            static string Key(JObject act)=>act.ToString(Formatting.None);
            void Group(params JObject[] rows)
            {
                bool first=true;
                for(int r=0;r<rows.Length;r++)
                {
                    var row=rows[r];
                    if(row==null) continue;
                    var key=row["act"] is JObject act?Key(act): (string)row["label"];
                    if(!seen.Add(key)) continue;
                    if(first && items.Count>0) items.Add(Rule());
                    items.Add(row);first=false;
                }
            }
            bool Mine(string sid)
            {
                int index=t["states"].IndexOf(sid??"");
                return index>=0 && owners[index]==me;
            }
            // Equivalent to Regex.IsMatch(id,"^[0-9]+$"): ASCII digits, optionally followed by one final '\n'.
            static bool AllDigits(string s)
            {
                int end=s.Length;
                if(end>0&&s[end-1]=='\n') end--;
                if(end==0) return false;
                for(int i=0;i<end;i++)
                {
                    char c=s[i];
                    if(c<'0'||c>'9') return false;
                }
                return true;
            }
            static JToken Bid(string id)
            {
                if(id==null) throw new ArgumentNullException("input");
                return AllDigits(id) && long.TryParse(id,out var i)?new JValue(i):new JValue(id);
            }
            public JObject Build()
            {
                string open=(string)hit["open"],explain=(string)hit["explain"];
                var args=hit["args"] as JObject??new JObject();
                var p=(explain??"").Split(':');
                JObject watch=null;
                if(p[0]=="price"&&p.Length==3) watch=new JObject {["kind"]="price",["state"]=p[1],["good"]=p[2]};
                if(p[0]=="bprofit"&&p.Length==2) watch=new JObject {["kind"]="building",["building"]=Bid(p[1])};
                if(p.Length>1&&p[1]==nation&&(p[0]=="balance"||p[0]=="conf")) watch=Action("kind",p[0]=="balance"?"treasury":"conf");
                if(!string.IsNullOrEmpty(open)) Subject(open,args);
                else if(p[0]=="price"&&p.Length==3) Good(p[2],p[1]);
                else if(p[0]=="bprofit"&&p.Length==2) Building(Bid(p[1]));
                for(int i=0;i<items.Count;i++)
                    if(items[i] is JObject item && item["act"] is JObject action) seen.Add(Key(action));
                if(!string.IsNullOrEmpty((string)hit["why"])) Group(Item("Why? follow the cause","why",Action("why",hit["why"])));
                if(!string.IsNullOrEmpty(explain))
                {
                    Group(Item("Explain this number","info",Action("pin",explain)),Item("Why? its causes","why",Action("why","explain:"+explain)),
                        watch==null?null:Item("Watch it in the Outliner","pin",Action("watch",watch)));
                }
                if(Flag(hit["inPanel"])) Group(Flag(hit["canBack"])?Item("Back","back",Action("back",true)):null,
                    Item("Close the panel","close",Action("close",true)));
                // Drop map actions in place (forward order, same predicate) instead of deep-cloning into a new array.
                int k=0;
                while(k<items.Count)
                {
                    var i=items[k];
                    if(i["act"] is JObject act && (string)act["open"]?[0]=="map") items.RemoveAt(k);
                    else k++;
                }
                return new JObject {["title"]=title,["icon"]=icon,["items"]=items};
            }
            static readonly Dictionary<string,(string,string)> Screens=new Dictionary<string,(string,string)> {
                ["map"]=("Map","map"),["state"]=("State","state"),["building"]=("Buildings","building"),["registry"]=("Building Registry","building"),
                ["planner"]=("Construction","crane"),["works"]=("Construction queue","timer"),["good"]=("Good","market"),["market"]=("Market","market"),
                ["trade"]=("Trade","trade"),["freight"]=("Freight","wagon"),["overseas"]=("Overseas","overseas"),["money"]=("Budget","money"),
                ["workforce"]=("Workforce","worker"),["population"]=("Population","people"),["laws"]=("Politics","laws"),["interests"]=("Politics","interests"),
                ["diplomacy"]=("Diplomacy","diplomacy"),["techtree"]=("Technology","tech"),["verdict"]=("Verdict","verdict"),["paths"]=("National paths","paths"),
                ["why"]=("Why?","why"),["log"]=("Ledger log","log"),["gazette"]=("The Gazette","gazette"),["saves"]=("Saves","save"),["setup"]=("New game","setup")};
            void Subject(string open,JObject a)
            {
                string sid=(string)a["state"],type=(string)a["type"],prof=(string)a["prof"];
                if(a["building"]?.Type!=JTokenType.Null && a["building"]!=null && (open=="building"||open=="state")) Building(a["building"]);
                else if(a["good"]!=null&&(open=="good"||open=="market"||open=="trade")) Good((string)a["good"],sid);
                else if(type!=null&&(open=="planner"||open=="building"))
                {
                    title=Name("buildings",type);icon="building";
                    if(Mine(sid)) items.Add(Item("Build in "+Name("states",sid)+"…","crane",Open("planner",new JObject {["type"]=type,["state"]=sid,["plan"]=true})));
                    items.Add(Item("Choose where to build…","crane",Open("planner",Action("type",type))));
                    items.Add(Item("Every building in the registry","building",Open("registry",new JObject())));
                }
                else if(open=="state" && sid!=null)
                {
                    title=(string)t.Find("states",sid)?["name"]??sid;icon="state";
                    JObject Tab(string tab)=>Open("state",new JObject {["state"]=sid,["tab"]=tab});
                    items.Add(Item("Open the state","state",Open("state",Action("state",sid))));
                    items.Add(Item("Its buildings","building",Tab("buildings")));
                    items.Add(Item("Its population","people",Tab("population")));
                    items.Add(Item("Its local prices","market",Tab("prices")));
                    items.Add(Mine(sid)?Item("Build here…","crane",Open("planner",Action("state",sid))):Item("Build here","crane",null,"your states only"));
                }
                else if(prof!=null&&(open=="workforce"||open=="map"))
                {
                    title=Name("professions",prof);icon="worker";
                    var work=Action("prof",prof);
                    if(open!="map"&&sid!=null) work["state"]=sid;
                    items.Add(Item("Open "+title+" in Workforce","worker",Open("workforce",work)));
                }
                else if(open=="diplomacy"&&a["nation"]!=null)
                {
                    string id=(string)a["nation"];
                    title=Name("nations",id);icon="diplomacy";
                    if(id!=nation) Country(id);
                    items.Add(Item("Open "+title,icon,Open(open,Action("nation",a["nation"]))));
                }
                else if(open=="techtree"&&a["tech"]!=null)
                {
                    title=Name("techs",(string)a["tech"]);icon="tech";
                    items.Add(Item("Open it in Technology",icon,Open(open,Action("tech",a["tech"]))));
                }
                else if(open=="laws"&&a["group"]!=null)
                {
                    string g=(string)a["group"];
                    title=(string)t.Rows("laws").FirstOrDefault(r=>(string)r["group"]==g)?["groupName"]??Words(g);icon="laws";
                    items.Add(Item("Open "+title+" in Politics",icon,Open(open,Action("group",g))));
                }
                else
                {
                    (title,icon)=Screens.TryGetValue(open,out var pair)?pair:(Words(open),"map");
                    items.Add(Item("Open "+title,icon,Open(open,a)));
                }
            }
            // Same first match as list.FirstOrDefault(x=>(string)x["id"]==(string)bid), without per-element allocations.
            static JToken FindBuilding(JToken list,JToken bid)
            {
                if(!(list is JArray arr)) return list.FirstOrDefault(x=>(string)x["id"]==(string)bid);
                string key=null;bool haveKey=false,keyIsLong=false;long keyLong=0;
                for(int i=0;i<arr.Count;i++)
                {
                    var x=arr[i];
                    var xi=x["id"];
                    if(haveKey && xi is JValue v)
                    {
                        if(v.Type==JTokenType.String)
                        {
                            if(string.Equals(v.Value as string,key,StringComparison.Ordinal)) return x;
                            continue;
                        }
                        if(v.Type==JTokenType.Integer && v.Value is long l)
                        {
                            if(keyIsLong && l==keyLong) return x;
                            continue;
                        }
                    }
                    string xs=(string)xi;
                    if(!haveKey)
                    {
                        key=(string)bid;haveKey=true;
                        keyIsLong=key!=null
                            && long.TryParse(key,NumberStyles.AllowLeadingSign,CultureInfo.InvariantCulture,out keyLong)
                            && keyLong.ToString(CultureInfo.InvariantCulture)==key;
                    }
                    if(xs==key) return x;
                }
                return null;
            }
            void Building(JToken bid)
            {
                var b=FindBuilding(state["buildings"],bid);
                icon="building";title="Building";
                items.Add(Item("Open the building page",icon,Open("building",Action("building",bid))));
                if(b==null) return;
                int s=(int)b["state"];
                string type=(string)b["type"],sid=s>=0&&s<owners.Length?(string)t["states"][s]["id"]:null;
                title=Name("buildings",type);
                if(sid!=null)
                {
                    string name=Name("states",sid);
                    title+=", "+name;
                    items.Add(Item("Find it in "+name,"state",Open("state",new JObject {["state"]=sid,["tab"]="buildings",["building"]=bid})));
                }
                items.Add(Mine(sid)?Item("Expand it…","crane",Open("planner",new JObject {["type"]=type,["state"]=sid,["plan"]=true}))
                    :Item("Expand it","crane",null,"your buildings only"));
                items.Add(Item("Explain its profit","info",Action("pin","bprofit:"+bid)));
                items.Add(Item("Watch its profit","pin",Action("watch",new JObject {["kind"]="building",["building"]=bid})));
            }
        }
    }
}
```