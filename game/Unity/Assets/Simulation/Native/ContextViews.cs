using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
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

            static string Words(string id)
            {
                var words=Regex.Replace(id??"","[_.-]+"," ");
                return words.Length==0?"":char.ToUpperInvariant(words[0])+words.Substring(1);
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
            void Group(params JObject[] rows)
            {
                bool first=true;
                foreach(var row in rows)
                {
                    if(row==null) continue;
                    var key=row["act"] is JObject act?act.ToString(): (string)row["label"];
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
            static JToken Bid(string id)=>Regex.IsMatch(id,"^[0-9]+$") && long.TryParse(id,out var i)?new JValue(i):new JValue(id);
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
                foreach(var item in items.OfType<JObject>())
                    if(item["act"] is JObject action) seen.Add(action.ToString());
                if(!string.IsNullOrEmpty((string)hit["why"])) Group(Item("Why? follow the cause","why",Action("why",hit["why"])));
                if(!string.IsNullOrEmpty(explain))
                {
                    Group(Item("Explain this number","info",Action("pin",explain)),Item("Why? its causes","why",Action("why","explain:"+explain)),
                        watch==null?null:Item("Watch it in the Outliner","pin",Action("watch",watch)));
                }
                if(Flag(hit["inPanel"])) Group(Flag(hit["canBack"])?Item("Back","back",Action("back",true)):null,
                    Item("Close the panel","close",Action("close",true)));
                return new JObject {["title"]=title,["icon"]=icon,["items"]=new JArray(items.Where(i=>!(i["act"] is JObject act) || (string)act["open"]?[0]!="map"))};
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
            void Building(JToken bid)
            {
                var b=state["buildings"].FirstOrDefault(x=>(string)x["id"]==(string)bid);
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
