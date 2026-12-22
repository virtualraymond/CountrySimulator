using System;
using System.Collections.Generic;
using System.Linq;
using System.Globalization;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public static class TradeScreen
    {
        static Texture2D exportIcon, importIcon;
        static readonly Color Rim = new Color32(107, 90, 61, 255);
        static readonly Color Cream = new Color32(236, 227, 202, 255);
        static readonly Color Gold = new Color32(229, 190, 121, 255);

        static readonly Color Surplus = new Color32(163,200,129,255);
        static readonly Color Deficit = new Color32(247,125,100,255);
        static readonly Color Blue = new Color32(110,200,220,255);
        // Keep quantities, money, and signed profit distinct as in ui/kit/fmt.js and tradedesk.js.
        static string Amount(double value)
        {
            double a=Math.Abs(value);
            string body=a.ToString(a<10 && a!=Math.Truncate(a)?"N2":"N0",CultureInfo.InvariantCulture);
            if(body=="0.00")return value>=.0005?"<0.01":body;
            return (value<0?"−":"")+body;
        }
        static string Money(double value)
        {
            double a=Math.Abs(value);
            string body=a>=1e6?(a/1e6).ToString(a<1e7?"N1":"N0",CultureInfo.InvariantCulture)+"M":
                a>=1000?(a/1000).ToString(a<10000?"N1":"N0",CultureInfo.InvariantCulture)+"k":
                a.ToString(a<10?"N2":"N0",CultureInfo.InvariantCulture);
            return (value<0 && body!="0.00"?"−£":"£")+body;
        }
        // Keep sub-penny quote costs and losses visible without changing general ledger totals.
        static string QuoteMoney(double value)=>value!=0 && Math.Abs(value)<.005
            ?(value<0?"−<£0.01":"<£0.01"):Money(value);
        static string SignedMoney(double value)=>value==0?Money(0):(value<0?"−":"+")+QuoteMoney(Math.Abs(value));
        static Label ProfitColumn(VisualElement row,double value,int width)
        {
            if(value==0)return Column(row,"£0.00",width);
            var cell=Column(row,(value<0?"▼ ":"▲ ")+QuoteMoney(Math.Abs(value)),width);
            cell.style.color=value<0?Deficit:Surplus;
            return cell;
        }
        static string TariffName(int level)=>level switch
        {
            -3=>"Maximum Subventions",-2=>"High Subventions",-1=>"Low Subventions",
            0=>"No Tariffs or Subventions",1=>"Low Tariffs",2=>"High Tariffs",3=>"Maximum Tariffs",
            _=>level.ToString(CultureInfo.InvariantCulture)
        };
        static void Icon(VisualElement row,string id)
        {
            CampaignScreen.GoodsPicture(row,id,24);
            CampaignScreen.ContextLink(row,"good",id);
        }

        static string StatusTip(string status)=>status switch
        {
            "Running"=>"Traders carry it now.",
            "Winding down"=>"The route no longer covers its costs. Traders only finish moving what they already bought.",
            "No transport"=>"The route pays, but no carrier serves part of the way. Traders buy nothing they cannot move.",
            "Freight full"=>"Carriers on the way have no room left for this cargo. More carriers would move the rest.",
            "Would pay"=>"The route pays after costs, but traders do not need it now. Buyers are supplied, or cheaper sources fill the need.",
            "Blocked"=>"An embargo, export ban or closed road stops the route.",
            "No price gap"=>"The good costs at least as much at the source as the buyer pays.",
            "Freight cost"=>"Freight alone costs more than the price gap. A railway or more carriers could reduce it.",
            "Tariff"=>"Tariffs consume the gap left after freight.",
            "Too thin"=>"Profit falls below the 3% traders need.",
            _=>"Traders do not carry this good between markets."
        };
        static Label Column(VisualElement row,string value,int width,bool left=false)
        {
            var label=Text(row,value,11);
            label.style.width=width;
            label.style.unityTextAlign=left?TextAnchor.MiddleLeft:TextAnchor.MiddleRight;
            label.style.flexShrink=0;
            label.style.whiteSpace=WhiteSpace.NoWrap;
            label.style.overflow=Overflow.Hidden;
            label.style.textOverflow=TextOverflow.Ellipsis;
            return label;
        }

        static VisualElement Row(VisualElement parent)
        {
            var row = new VisualElement();
            row.style.flexDirection = FlexDirection.Row;
            row.style.alignItems = Align.Center;
            row.style.flexWrap = Wrap.Wrap;
            row.style.marginBottom = 3;
            row.style.flexShrink = 0;
            parent.Add(row);
            return row;
        }

        static Label Text(VisualElement parent, string value, int size = 13, bool accent = false)
        {
            var label = new Label(value);
            label.style.color = accent ? Gold : Cream;
            label.style.whiteSpace = WhiteSpace.Normal;
            label.style.fontSize = Math.Min(16,size);
            label.style.marginBottom = 3;
            label.style.marginTop = 2;
            label.style.marginLeft = label.style.marginRight = 0;
            label.style.maxWidth = 414;
            if (accent) label.style.unityFontStyleAndWeight = FontStyle.Bold;
            parent.Add(label);
            return label;
        }

        static T Control<T>(VisualElement parent, T item) where T : VisualElement
        {
            item.style.color = Cream;
            if (item is Button) item.style.height = 28;
            item.style.fontSize = 13;
            item.style.marginLeft = 0;
            item.style.marginRight = 3;
            parent.Add(item);
            return item;
        }

        static Button ButtonFor(VisualElement parent, string title, Action action, bool enabled = true)
        {
            var button = Control(parent, new Button(action) { text = title });
            CampaignScreen.Enamel(button);
            button.style.paddingLeft = button.style.paddingRight = 5;
            button.SetEnabled(enabled);
            return button;
        }

        // Keep the adjacent amount columns fixed when names span multiple lines.
        static void WrapName(Button button,int width)
        {
            button.style.width=width;
            button.style.flexShrink=0;
            button.style.minHeight=28;
            button.style.height=StyleKeyword.Auto;
            button.style.whiteSpace=WhiteSpace.Normal;
            button.style.paddingTop=button.style.paddingBottom=4;
        }

        static DropdownField Choice(VisualElement parent, IEnumerable<string> values, int selected = 0)
        {
            var field = Control(parent, new DropdownField(values.ToList(), selected));
            field.style.width = 230;
            CampaignScreen.Decorate(field);
            return field;
        }

        static void SortLink(Label label,DropdownField mode,int asc,int desc,bool numeric=true)
        {
            string title=label.text;
            label.pickingMode=PickingMode.Position;
            label.tooltip=(string.IsNullOrEmpty(label.tooltip)?"":label.tooltip+"\n")+"Sort by "+title+". Click again to reverse.";
            void Paint()
            {
                label.text=(mode.index==asc?"↑ ":mode.index==desc?"↓ ":"")+title;
                label.style.color=Gold;
            }
            label.AddToClassList(CampaignScreen.PressSurface);
            label.RegisterCallback<ClickEvent>(evt=>{
                if(evt.button!=0)return;
                evt.StopPropagation();
                mode.index=mode.index==asc?desc:mode.index==desc?asc:numeric?desc:asc;
            });
            mode.RegisterValueChangedCallback(_=>Paint());
            Paint();
        }

        // Keep expanded details and controls attached to the same entry.
        static IEnumerable<T> Sortable<T>(VisualElement parent,IEnumerable<T> source,CampaignScreen.ListSort sort,
            params (string title,int width,Func<T,IComparable> key,bool numeric)[] fields)
        {
            var header=Row(parent);
            var entries=new List<(T item,List<VisualElement> parts)>();
            var selectors=new Dictionary<string,Func<T,IComparable>>();
            void Refresh()
            {
                var previous=header;
                var ordered=sort.Apply(entries,(e,k)=>(string)selectors[k](e.item),
                    (e,k)=>Convert.ToDouble(selectors[k](e.item)));
                foreach(var entry in ordered)
                    foreach(var part in entry.parts)
                    {
                        part.PlaceInFront(previous);
                        previous=part;
                    }
            }
            foreach(var field in fields)
            {
                selectors.Add(field.title,field.key);
                var label=Column(header,field.title,field.width,header.childCount==0);
                if(fields.Length==4 && fields[3].title=="Route")
                    label.tooltip=field.title switch {
                        "Good"=>"Unfold for up to six quotes",
                        "Short" or "Surplus"=>"Units per week",
                        "Profit"=>"Revenue less cost per unit",
                        _=>""
                    };
                sort.Bind(label,field.title,field.numeric,Refresh);
            }
            foreach(var item in source)
            {
                int start=parent.childCount;
                yield return item;
                var parts=new List<VisualElement>(parent.childCount-start);
                for(int i=start;i<parent.childCount;i++)parts.Add(parent.ElementAt(i));
                entries.Add((item,parts));
            }
            if(entries.Count==0)header.style.display=DisplayStyle.None;
            else if(sort.Key!=null)Refresh();
        }

        sealed class TradeMemory
        {
            public string tab,good,category,query,tariffQuery,region;
            public bool all,filter;
            public int sort,goodsSort,orderSort;
            readonly Dictionary<string,CampaignScreen.ListSort.State> sorts=new();

            public CampaignScreen.ListSort Sort(string id)
            {
                if(!sorts.TryGetValue(id,out var state))
                    sorts.Add(id,state=new CampaignScreen.ListSort.State());
                return new CampaignScreen.ListSort(state);
            }
            public readonly Dictionary<string,bool> folds=new();
        }

        internal static void TariffBars(VisualElement parent,string nation,string id,JToken good,JToken bands,
            bool active,Action<JObject> issue,Action<string> status,string goodName)
        {
            foreach(string dir in new[]{"import","export"})
            {
                var level=good[dir];
                var group=Row(parent);
                group.style.flexWrap=Wrap.NoWrap;
                group.style.marginBottom=0;
                void Draw()
                {
                    group.Clear();
                    int current=(int)level["level"];
                    int? pending=(int?)level["pending"];
                    bool locked=(bool)level["locked"];
                    double netDuty=(double?)level["net"]??0;
                    string label=dir=="import"?"Import":"Export";
                    if(Math.Abs(netDuty)>.0005)label+="   "+Money(netDuty);
                    if(pending!=null)label+=$"   Queued {pending:+0;-0;0}";
                    else if(locked)label+="   Locked until week "+level["until"];
                    else if((int?)level["undoUntil"]!=null)label+="   Undo until week "+level["undoUntil"];
                    var caption=Text(group,label,11,true);
                    caption.style.width=166;
                    CampaignScreen.ContextLink(caption,"good",id,explain:"tariff:"+nation+":"+id);
                    for(int k=3;k>=-3;k--)
                    {
                        int step=k;
                        double rate=(double)bands[dir][step+3];
                        string name=TariffName(step);
                        var button=ButtonFor(group,step.ToString("+0;-0;0"),()=>{
                            try
                            {
                                var args=new JObject { ["good"]=id, ["dir"]=dir, ["level"]=step };
                                issue(new JObject { ["kind"]="setTariffLevel", ["nation"]=nation, ["args"]=args });
                                level["pending"]=step;
                                status($"Queued {goodName} · {dir} · {name}.");
                                Draw();
                            }
                            catch(Exception error){status("Order failed. "+error.Message);}
                        },active && !locked && step!=(pending??current) && (step==0||rate>0));
                        button.style.paddingLeft=button.style.paddingRight=0;
                        button.style.width=27;button.style.marginTop=button.style.marginBottom=2;button.style.fontSize=12;button.style.marginRight=2;
                        button.style.color=step<0?Surplus:step>0?Gold:Cream;
                        if(step==(pending??current))
                        {
                            CampaignScreen.Edge(button,Gold,2);
                            button.style.opacity=1;
                            button.style.unityFontStyleAndWeight=FontStyle.Bold;
                        }
                        double cap=(double)bands[dir][step<0?0:6];
                        button.tooltip=goodName+"   ·   "+dir+"   ·   "+name+
                            (step==0?"":rate==0?"   Prohibited by trade policy":$"   {rate:0.##%} (cap {cap:0.##%})")+
                            (locked?"   Locked until week "+level["until"]:"");
                    }
                }
                Draw();
            }
        }

        public static void Show(VisualElement root, GameTables tables, JObject view, Action<JObject> issue, Action back, Action<string,string> open = null, Action<string,string> navigate = null, Action<string,string> plan = null, Func<VisualElement,string,string,string,int,Button> buildSeal = null)
        {
            root.Clear();
            var panel = root as ScrollView ?? new ScrollView();
            if (panel != root)
            {
                root.Add(panel);
                panel.style.width = Length.Percent(94);
                panel.style.maxWidth = 1080;
                panel.style.flexGrow = 1;
            }
            if (!(view["trade"] is JObject data) || !(data["goods"] is JArray goods) || goods.Count == 0)
            {
                Text(panel, "Trade is unavailable on this map.");
                return;
            }
            string nation = (string)view["nation"];
            bool active = issue != null && !string.IsNullOrEmpty(nation);
            string Name(string tab, string id) => (string)tables.Find(tab, id)?["name"] ?? id;
            string Good(string id) => Name("goods", id);
            string State(string id) => Name("states", id);
            string Country(string id) => Name("nations", id);
            string Leg(JToken leg) => $"{State((string)leg["from"])} – {State((string)leg["to"])} · {leg["id"]}";
            bool policyOnly=(bool?)data["policyOnly"]==true;
            var states = policyOnly?null:view["states"].Values<string>().ToList();
            var own = policyOnly?null:new HashSet<string>(states);
            var targets = policyOnly?null:data["targets"].Values<string>().ToList();
            var legs = policyOnly?null:tables.Rows("legs").Where(l => own.Contains((string)l["from"]) || own.Contains((string)l["to"])).OrderBy(Leg).ToList();
            var embargoes = new HashSet<string>(data["embargoes"].Values<string>());
            bool canCancel = !policyOnly && (bool)data["canCancel"];
            var keys = goods.Select(g => (string)g["good"]).ToList();
            string selection=(string)view["selectedState"] ?? "";
            if(Environment.GetCommandLineArgs().Contains("-ledgerLayoutCheck"))
            {
                string route=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE");
                if(route=="trade-shipments")selection="routes:grain";
                else if(route=="trade-agreements"||route=="trade-expanded"||route=="trade-charts"||route=="trade-railways"||route=="trade-quotes"||route=="trade-orders"||route=="trade-tariffs"||route=="trade-routes")selection=route.Substring(6);
            }
            string[] entry=selection.Split(':');
            var memory=CampaignScreen.ReportMemory<TradeMemory>(root);
            if(memory.tab!=null)entry[0]=memory.tab;
            int chosen = Math.Max(0, keys.IndexOf(memory.good??(entry.Length>1?entry[1]:"grain")));
            int weeks = policyOnly?0:(int)data["weeks"];
            var navigation = Row(panel);
            var plate = Row(panel);
            var stats = Row(panel);
            if(!policyOnly)
            {
                plate.style.backgroundImage = CampaignScreen.Lacquer();
                plate.style.minHeight = 30;
                plate.tooltip="Merchants choose routes. Orders take effect at weekly settlement.";
                double exports=goods.Sum(g=>(double)g["exportValue"]), imports=goods.Sum(g=>(double)g["importValue"]);
                CampaignScreen.Art(plate,"ui-ic-coin",22,22).style.marginLeft=5;
                bool awaitingReport=(int?)view["week"]==0;
                if(awaitingReport)
                    Text(plate,"Weekly trade figures available after week 1",13,true).style.marginLeft=6;
                else
                {
                    var net=Text(plate,Money(exports-imports),15,true);
                    net.style.color=exports>=imports?Surplus:Deficit;
                    Text(plate,"Trade balance /wk",13).style.marginLeft=6;
                    Text(plate,$"·   {Money((double)data["subsidy"])} subventions",12).style.marginLeft=6;
                }
                void Tile(string title,string value,string key,Texture2D direction=null)
                {
                    var tile=new VisualElement();
                    stats.Add(tile);
                    tile.style.backgroundColor=(Color)new Color32(42,46,46,204);
                    tile.style.borderLeftColor=Rim;tile.style.borderLeftWidth=2;
                    tile.style.width=102;tile.style.marginRight=3;
                    tile.style.alignItems=Align.Center;
                    var top=Row(tile);top.style.marginBottom=0;
                    if(direction)
                    {
                        var icon=new Image { image=direction, scaleMode=ScaleMode.ScaleToFit, pickingMode=PickingMode.Ignore };
                        icon.style.width=icon.style.height=16;
                        icon.style.flexShrink=0;
                        top.Add(icon);
                    }
                    else CampaignScreen.Art(top,key,16,16);
                    Text(top,awaitingReport?"Pending":value,13,true).style.marginLeft=3;
                    Text(tile,title,12);
                }
                if(!exportIcon)exportIcon=Resources.Load<Texture2D>("trade-export");
                if(!importIcon)importIcon=Resources.Load<Texture2D>("trade-import");
                Tile("Exports",Money(exports),"ui-ic-pallet",exportIcon);
                Tile("Imports",Money(imports),"ui-ic-wagon",importIcon);
                Tile("Partners",data["partners"].Select(p=>(string)p["name"]).Distinct().Count().ToString(),"ui-ic-flag");
                Tile("Tariffs",Money((double)data["income"]),"ui-ic-coin");
            }

            var tabs = Row(panel);
            var status = Text(panel, !active ? "Orders unavailable." : (int)data["pending"] > 0 ?
                $"{data["pending"]} orders await settlement." : "Merchants choose routes. Orders take effect at weekly settlement.", 13, true);
            var body = new VisualElement();
            body.style.width=422;
            panel.Add(body);

            void Submit(string kind, JObject args, string description)
            {
                if (!active) return;
                try
                {
                    issue(new JObject { ["kind"] = kind, ["nation"] = nation, ["args"] = args });
                    status.style.display=DisplayStyle.Flex;
                    status.text = "Submitted · " + description + ". Awaiting settlement.";
                    if (kind == "override") canCancel = false;
                    else if ((string)args["kind"] == "embargo") embargoes.Add((string)args["good"]);
                    else embargoes.Remove((string)args["good"]);
                    Orders();
                }
                catch (Exception error) { status.style.display=DisplayStyle.Flex;status.text = "Order failed. " + error.Message; }
            }

            void Begin(string title,string activeTab)
            {
                memory.tab=activeTab=="Trade desk"?"quotes":activeTab.ToLowerInvariant();
                body.Clear();
                bool regular=activeTab!="Tariffs" && activeTab!="Agreements";
                plate.style.display=stats.style.display=regular?DisplayStyle.Flex:DisplayStyle.None;
                status.style.display=(!regular||active&&status.text.StartsWith("Merchants"))?DisplayStyle.None:DisplayStyle.Flex;
                foreach(var item in navigation.Children().Concat(tabs.Children()).OfType<Button>())
                {
                    bool on=item.text==activeTab || item.text=="Trade";
                    CampaignScreen.MarketTab(item,on);
                }
                panel.scrollOffset = Vector2.zero;
                if(activeTab=="Trade desk")return;
                var band=Row(body);
                band.style.backgroundImage=CampaignScreen.Lacquer(true);
                CampaignScreen.Edge(band,Rim);
                CampaignScreen.Art(band,"ui-rail-trade",20,20).style.marginLeft=5;
                Text(band,title,15,true).style.marginLeft=5;
            }

            VisualElement Fold(VisualElement parent,string title,bool expanded=true,string tip=null,Action<Action> onReveal=null,string emblem=null,string foldId=null,Action<VisualElement> build=null)
            {
                string foldKey=memory.tab+":"+(foldId??title.Split('·')[0].TrimEnd());
                if(memory.folds.TryGetValue(foldKey,out var saved))expanded=saved;
                var section=new VisualElement();
                section.style.flexShrink=0;
                parent.Add(section);
                var content=new VisualElement();
                Button button=null;
                void Paint()
                {
                    button.text=(expanded?"˅    ":"›    ")+title;
                    content.style.display=expanded?DisplayStyle.Flex:DisplayStyle.None;
                    if(!expanded || build==null)return;
                    // Retain the controls and any edits across subsequent toggles.
                    var populate=build;
                    build=null;
                    populate(content);
                    CampaignScreen.Decorate(content);
                }
                button=ButtonFor(section,title,()=>{memory.folds[foldKey]=expanded=!expanded;Paint();});
                button.tooltip=tip??title;
                button.style.unityTextAlign=TextAnchor.MiddleLeft;
                button.style.backgroundImage=CampaignScreen.Lacquer(true);
                button.style.color=Gold;
                button.style.marginRight=0;
                button.style.whiteSpace=WhiteSpace.Normal;
                button.style.minHeight=28;
                button.style.height=StyleKeyword.Auto;
                if(emblem!=null)
                {
                    var icon=CampaignScreen.Art(button,"ui-ic-"+emblem,18,18);
                    icon.style.position=Position.Absolute;
                    icon.style.left=6;icon.style.top=4;
                    button.style.paddingLeft=29;
                    button.style.unityFontStyleAndWeight=FontStyle.Bold;
                }
                onReveal?.Invoke(()=>{memory.folds[foldKey]=expanded=true;Paint();});
                section.Add(content);
                Paint();
                return content;
            }

            void Partner(JToken p)
            {
                if((string)p["panel"]=="overseas")navigate?.Invoke("overseas",(string)p["id"]);
                else open?.Invoke("diplomacy",(string)p["id"]);
            }

            void Agreements()
            {
                root.userData="agreements:"+(chosen<keys.Count?keys[chosen]:"");
                var ag=data["agreements"];
                var treaties=(JArray)ag["list"];
                var wars=(JArray)ag["wars"];
                var risk=(JArray)ag["risk"];
                Begin($"{treaties.Count} treaties and agreements","Agreements");
                var totals=Row(body);
                CampaignScreen.MarketSurface(totals);
                CampaignScreen.Art(totals,"ui-ic-flag",20,20);
                Text(totals,$" {wars.Count} tariff wars       ·       {risk.Count} at risk",14,true);
                ButtonFor(totals,"Diplomacy",()=>open("diplomacy",null),open!=null);
                void Section(string title,JArray list,string empty)
                {
                    var section=Fold(body,title+"    ·    "+list.Count,emblem:list==wars?"barred-gate":list==risk?"warning":"scroll");
                    if(list.Count==0)Text(section,empty).style.marginBottom=12;
                    foreach(var x in Sortable(section,list,memory.Sort(list==wars?"wars":list==risk?"risk":"agreements"),
                    ("Country",190,t=>Country((string)(t["with"]??t["nation"])),false),
                    (list==wars?"Rounds":list==risk?"Share":"Type",143,t=>list==wars?(IComparable)(int)t["rounds"]:
                        list==risk?(IComparable)(double)t["share"]:(string)t["kind"]??"pact",list!=treaties)))
                    {
                        string id=(string)(x["with"]??x["nation"]);
                        string kind=(string)x["kind"];
                        string summary=list==wars?$"{x["rounds"]} rounds":list==risk?$"{(double)x["share"]:0.#%}":kind??"pact";
                        var detail=Fold(section,Country(id)+"    ·    "+summary,false,foldId:title+":"+id+":"+kind);
                        CampaignScreen.ContextLink(detail.parent,"diplomacy",id);
                        var links=Row(detail);
                        ButtonFor(links,Country(id),()=>open("diplomacy",id),open!=null);
                        if(list!=risk)
                        {
                            double rel=(double)x["rel"];
                            Text(links,$"Relations   {rel:+0;-0;0}").style.color=rel < -10?Deficit:rel>=30?Surplus:Cream;
                        }
                        if(list==treaties)
                        {
                            if(kind!=null)Text(detail,$"Tariffs cut   {(double)x["cut"]:0.#%}");
                            if((string)x["ally"]!=null)Text(detail,"Alliance   "+x["ally"]);
                        }
                        if(list==risk)Text(detail,$"Sells you {(double)x["share"]:0.#%} of its exports.");
                        if((string)x["good"] is string idGood)
                            ButtonFor(links,(list==risk?"Mostly ":"Over ")+Good(idGood),()=>navigate("good",idGood),navigate!=null);
                        if(list!=wars)continue;
                        bool refusal=(double)x["rel"] < -40;
                        Button truce=null;
                        truce=ButtonFor(detail,"Offer truce",()=>{
                            try
                            {
                                issue(new JObject{["kind"]="truce",["nation"]=nation,["args"]=new JObject{["with"]=id}});
                                truce.text="Truce offered to "+Country(id);
                                truce.SetEnabled(false);
                            }
                            catch(Exception error){Text(detail,error.Message).style.color=Deficit;}
                        },active&&!refusal);
                        if(refusal)Text(detail,"Relations below −40. They will refuse.").style.color=Deficit;
                    }
                }
                Section("Agreements",treaties,"No treaties, trade agreements or unions. Offer one on the Diplomacy screen.");
                Section("Tariff wars",wars,"No tariff wars.");
                Section("Retaliation risk",risk,$"No partner sells more than {(double?)ag["warShare"]??.1:0.#%} of its exports to you.");
            }

            bool filterSelection=memory.tab==null?entry.Length>1:memory.filter;
            void Routes()
            {
                root.userData="routes:"+(chosen<keys.Count?keys[chosen]:"");
                Begin($"Trade routes   ·   {data["count"]} routes   ·   {data["interrupted"]} blocked","Routes");
                TradeLists(false);
            }

            void HoverGood(VisualElement row,int index)
            {
                CampaignScreen.TariffHover(row,nation,keys[index],goods[index],data["bands"],active,issue,Good(keys[index]));
            }

            void TradeLists(bool inline)
            {
                var goodsSection=Fold(body,"Goods",inline||!filterSelection);
                Action reveal=null;
                VisualElement selected=null;
                Text(goodsSection,"Imports and exports exclude traffic between your own states.",12);
                bool filterGood=filterSelection;
                bool all=memory.all;
                int sort=memory.sort;
                memory.filter=filterGood;memory.good=keys[chosen];
                void Inspect()
                {
                    memory.sort=sort;memory.all=all;memory.filter=filterGood;memory.good=keys[chosen];
                    selected.Clear();
                    var links=Row(selected);
                    ButtonFor(links,"Yours",()=>{all=false;Inspect();},all);
                    ButtonFor(links,"All",()=>{all=true;Inspect();},!all);
                    if(filterGood)
                    {
                        Icon(links,keys[chosen]);
                        ButtonFor(links,Good(keys[chosen]),()=>navigate("good",keys[chosen]),navigate!=null);
                        ButtonFor(links,"Show every good",()=>{filterSelection=filterGood=false;Inspect();});
                        var options=Row(selected);
                        ButtonFor(options,"Orders",Orders);
                        ButtonFor(options,"Tariffs",Tariffs);
                        EmbargoButton(options,keys[chosen]);
                        LevelPair(selected,chosen);
                        var makers=new VisualElement();
                        selected.Add(makers);
                        string Producer(JToken t)=>(string)t["type"]=="plots"?"Subsistence Farming":Name("buildings",(string)t["type"]);
                        foreach(var maker in Sortable(makers,goods[chosen]["makers"],memory.Sort("makers"),
                            ("Producer",175,Producer,false),("Sites",85,t=>(int)t["count"],true)))
                        {
                            string type=(string)maker["type"];
                            string producer=Producer(maker);
                            ButtonFor(makers,producer+"   "+maker["count"],()=>plan(type,null),plan!=null).tooltip=
                                producer+" · "+maker["count"]+" of your sites making "+Good(keys[chosen])+". Open construction.";
                        }
                        foreach(var p in Sortable(selected,goods[chosen]["partners"],memory.Sort("partners"),
                    ("Partner",175,t=>(string)t["name"],false),("Exports",105,t=>(double)t["exports"],true),
                    ("Imports",105,t=>(double)t["imports"],true)))
                        {
                            var trade=Row(selected);
                            ButtonFor(trade,(string)p["name"],()=>Partner(p));
                            if((string)p["panel"]=="diplomacy")CampaignScreen.ContextLink(trade,"diplomacy",(string)p["id"]);
                            Text(trade,$"Exports {Amount((double)p["exports"])}    Imports {Amount((double)p["imports"])}",12);
                        }
                        if(!goods[chosen]["partners"].Any())Text(selected,"No shipments across your border this week.",12);
                    }
                    var routeMode=Choice(links,new[]{"Value, highest","Value, lowest","Shipped, highest","Shipped, lowest","Good A–Z","Good Z–A"},sort);
                    routeMode.style.width=210;
                    routeMode.RegisterValueChangedCallback(_=>{sort=routeMode.index;Inspect();});
                    var live=data["live"].Where(r=>(all||(bool)r["mine"])&&(!filterGood||(int)r["g"]==chosen))
                        .OrderByDescending(r=>(double)r["value"]).ThenByDescending(r=>(double)r["asked"]*(double)r["landed"]);
                    if(sort==1)live=live.OrderBy(r=>(double)r["value"]);
                    if(sort==2)live=live.OrderByDescending(r=>(double)r["shipped"]);
                    if(sort==3)live=live.OrderBy(r=>(double)r["shipped"]);
                    if(sort==4)live=live.OrderBy(r=>Good(keys[(int)r["g"]]));
                    if(sort==5)live=live.OrderByDescending(r=>Good(keys[(int)r["g"]]));
                    var shown=live.Take(20).ToList();
                    var routeHeader=Row(selected);
                    const int goodWidth=240;
                    routeHeader.style.backgroundColor=(Color)new Color32(32,31,28,220);
                    routeHeader.style.marginBottom=1;
                    SortLink(Column(routeHeader,"Good   ·   up to 20 live routes",goodWidth,true),routeMode,4,5,false);
                    var shippedHeader=Column(routeHeader,"Shipped",75);
                    shippedHeader.tooltip="Smoothed shipments per week";
                    SortLink(shippedHeader,routeMode,3,2);
                    var valueHeader=Column(routeHeader,"Value",75);
                    valueHeader.tooltip="Shipped each week × landed cost";
                    SortLink(valueHeader,routeMode,1,0);
                    if(shown.Count==0)
                    {
                        var empty=Text(selected,all?"No live routes this week.":"No live route touches your states or traders. Select All to see the continent.",12);
                        empty.style.unityTextAlign=TextAnchor.MiddleCenter;
                        empty.style.paddingTop=empty.style.paddingBottom=6;
                    }
                    foreach(var r in shown)
                    {
                        string id=keys[(int)r["g"]];
                        var route=new VisualElement();
                        route.style.flexShrink=0;
                        route.style.marginBottom=3;
                        route.style.backgroundColor=(Color)new Color32(32,31,28,195);
                        selected.Add(route);
                        var band=Row(route);
                        band.style.marginBottom=0;
                        CampaignScreen.MarketSurface(band);
                        band.style.backgroundImage=CampaignScreen.Lacquer();
                        var product=Row(band);
                        product.style.marginBottom=0;
                        product.style.width=goodWidth;
                        product.style.flexWrap=Wrap.NoWrap;
                        CampaignScreen.GoodsPicture(product,id,24);
                        CampaignScreen.ContextLink(route,"good",id);
                        var detail=new VisualElement();
                        selected.Add(detail);
                        string routeKey="route:"+r["key"];
                        Button show=null;
                        show=ButtonFor(product,"",()=>DisplayRoute(memory.folds[routeKey]=detail.style.display.value==DisplayStyle.None));
                        void DisplayRoute(bool visible)
                        {
                            detail.style.display=visible?DisplayStyle.Flex:DisplayStyle.None;
                            show.text=(visible?"˅  ":"›  ")+Good(id);
                        }
                        DisplayRoute(memory.folds.TryGetValue(routeKey,out var routeOpen)&&routeOpen);
                        WrapName(show,goodWidth-32);
                        show.style.unityTextAlign=TextAnchor.MiddleLeft;
                        var volume=Column(band,Amount((double)r["shipped"]),75);
                        CampaignScreen.ContextLink(volume,"good",id,explain:"route:"+r["key"]);
                        Column(band,Money((double)r["value"]),75).style.color=Gold;
                        var summary=Row(route);
                        summary.style.marginBottom=0;
                        Text(summary,$"  {r["from"]}  –  {r["to"]}    {r["modes"]}",12);
                        if((double?)r["margin"] is double margin)
                            Text(summary,Math.Abs(margin)<=.005?"No margin left after freight and tariff":Money(Math.Abs(margin))+(margin>0?" more after freight and tariff":" short after freight and tariff (winding down)"),12).style.color=margin<-.005?Deficit:margin>.005?Surplus:Cream;
                        var ends=Row(detail);
                        ButtonFor(ends,Good(id),()=>navigate("good",id),navigate!=null);
                        foreach(string side in new[]{"from","to"})
                        {
                            string place=(string)r[side=="from"?"src":"dst"];
                            bool overseas=(bool)r[side+"Sea"];
                            var link=ButtonFor(ends,(string)r[side],()=>navigate(overseas?"overseas":"state",place),navigate!=null);
                            if(!overseas)CampaignScreen.ContextLink(link,"state",place);
                        }
                        Text(detail,$"{(double)r["asked"]:N2} requested    ·    {(double)r["shipped"]:N2} shipped per week");
                        var landed=Text(detail,$"Landed {Money((double)r["landed"])}    ·    Freight {Money((double)r["freight"])}    ·    Tariff {Money((double)r["tariff"])} per unit");
                        if(!(bool)r["toSea"])CampaignScreen.ContextLink(landed,"good",id,(string)r["dst"],"price:"+r["dst"]+":"+id);
                        if((string)r["last"] is string last)Text(detail,last,12,true);
                        else if(r["margin"]==null)Text(detail,"No recorded change to this route.",12);
                        if((string)r["nation"] is string trader)
                        {
                            var link=ButtonFor(detail,"Traders   ·   "+(trader==nation?"You":Country(trader)),()=>open("diplomacy",trader),open!=null&&trader!=nation);
                            CampaignScreen.ContextLink(link,"diplomacy",trader);
                        }
                    }
                }
                Fold(body,"Trade routes",!inline,"The 20 largest live routes by shipped value. Choose Yours for routes touching your states or traders.",callback=>reveal=callback,build:host=>{selected=host;Inspect();});

                var filters = Row(goodsSection);
                CampaignScreen.Art(filters,"ui-ic-search",18,18);
                var search = Control(filters, new TextField());
                search.style.width = 173;
                search.textEdition.placeholder="Search goods";
                var categories=goods.Where(g=>!(bool)g["service"]).Select(g=>(string)g["category"]).Where(x=>x!=null).Distinct().OrderBy(x=>x).ToList();
                categories.Insert(0,"All goods");
                string category=categories.Contains(memory.category)?memory.category:categories[0];
                search.SetValueWithoutNotify(memory.query??"");
                string CategoryName(string id)=>id switch {
                    "staple"=>"Staple goods","raw"=>"Raw materials","energy"=>"Energy",
                    "industrial"=>"Industrial goods","consumer"=>"Consumer goods",
                    "luxury"=>"Luxury goods","military"=>"Military goods","service"=>"Services",_=>id
                };
                var mode = Choice(filters, new[] { "Trade value", "Most routes", "Most blocked", "Name", "Exports", "Imports", "Name Z–A", "Fewest exports", "Fewest imports", "Lowest trade value", "Fewest routes", "Fewest blocked", "Internal, highest", "Internal, lowest" },memory.goodsSort);
                mode.style.width=219;
                var list = new VisualElement();
                var medallions=Row(goodsSection);
                var caption=Text(medallions,category,12,true);
                caption.style.width=108;
                var buttons=new Dictionary<string,Button>();
                void PaintCategories()
                {
                    caption.text=CategoryName(category);
                    foreach(var pair in buttons)
                    {
                        bool on=pair.Key==category;
                        CampaignScreen.Edge(pair.Value,on?Gold:Rim,on?2:1,16);
                        pair.Value.style.backgroundImage=CampaignScreen.Lacquer();
                    }
                }
                foreach(string id in categories)
                {
                    var b=ButtonFor(medallions,"",()=>{category=id;PaintCategories();Populate();});
                    b.tooltip=CategoryName(id);
                    b.style.width=b.style.height=31;
                    b.style.paddingLeft=b.style.paddingRight=0;
                    b.style.paddingTop=b.style.paddingBottom=0;
                    var face=new VisualElement { pickingMode=PickingMode.Ignore };
                    face.style.position=Position.Absolute;
                    face.style.left=face.style.right=face.style.top=face.style.bottom=0;
                    face.style.alignItems=Align.Center;
                    face.style.justifyContent=Justify.Center;
                    b.Add(face);
                    if(id==categories[0])CampaignScreen.Art(face,"ui-rail-market",21,21);
                    else CampaignScreen.GoodsPicture(face,(string)goods.First(x=>(string)x["category"]==id)["good"],21);
                    buttons[id]=b;
                }
                PaintCategories();
                var header=Row(goodsSection);
                SortLink(Column(header,"Good",147,true),mode,3,6,false);
                SortLink(Column(header,"Exports",62),mode,7,4);
                SortLink(Column(header,"Imports",62),mode,8,5);
                SortLink(Column(header,"Internal",63),mode,13,12);
                SortLink(Column(header,"Routes",43),mode,10,1);
                SortLink(Column(header,"Blocked",44),mode,11,2);
                goodsSection.Add(list);
                void Populate()
                {
                    list.Clear();
                    memory.goodsSort=mode.index;memory.query=search.value;memory.category=category;
                    var matches=Enumerable.Range(0,keys.Count).Where(i=>!(bool)goods[i]["service"] &&
                        (category==categories[0]||(string)goods[i]["category"]==category) &&
                        (Good(keys[i])+" "+keys[i]).IndexOf(search.value??"",StringComparison.OrdinalIgnoreCase)>=0);
                    var sorted=mode.index switch {
                        1=>matches.OrderByDescending(i=>(int)goods[i]["count"]),
                        2=>matches.OrderByDescending(i=>(int)goods[i]["blocked"]),
                        3=>matches.OrderBy(i=>Good(keys[i])),
                        4=>matches.OrderByDescending(i=>(double)goods[i]["exports"]),
                        5=>matches.OrderByDescending(i=>(double)goods[i]["imports"]),
                        6=>matches.OrderByDescending(i=>Good(keys[i])),
                        7=>matches.OrderBy(i=>(double)goods[i]["exports"]),
                        8=>matches.OrderBy(i=>(double)goods[i]["imports"]),
                        9=>matches.OrderBy(i=>(double)goods[i]["exportValue"]+(double)goods[i]["importValue"]).ThenBy(i=>Good(keys[i])),
                        10=>matches.OrderBy(i=>(int)goods[i]["count"]),
                        11=>matches.OrderBy(i=>(int)goods[i]["blocked"]),
                        12=>matches.OrderByDescending(i=>(double)goods[i]["internal"]),
                        13=>matches.OrderBy(i=>(double)goods[i]["internal"]),
                        _=>matches.OrderByDescending(i=>(double)goods[i]["exportValue"]+(double)goods[i]["importValue"]).ThenBy(i=>Good(keys[i]))
                    };
                    foreach (int i in sorted)
                    {
                        var g = goods[i];
                        var entryRow=new VisualElement();
                        list.Add(entryRow);
                        HoverGood(entryRow,i);
                        var row = Row(entryRow);
                        CampaignScreen.MarketSurface(row);
                        row.style.flexWrap=Wrap.NoWrap;
                        Icon(row,keys[i]);
                        var button=ButtonFor(row,Good(keys[i]),()=>{
                            chosen=i;
                            filterSelection=filterGood=true;
                            if(selected!=null)Inspect();
                            reveal();
                            panel.schedule.Execute(()=>{if(selected.panel!=null)panel.ScrollTo(selected.parent.ElementAt(0));});
                        });
                        WrapName(button,118);
                        button.style.fontSize=12;
                        button.style.unityTextAlign=TextAnchor.MiddleLeft;
                        button.tooltip=Good(keys[i]);
                        foreach(string field in new[]{"exports","imports","internal"})
                        {
                            double v=(double)g[field];
                            var cell=Column(row,v>0?Amount(v):"—",field=="internal"?63:62);
                            cell.tooltip=v.ToString("N2")+" /wk";
                            if(v>0)cell.style.color=field=="exports"?Surplus:field=="imports"?Blue:Cream;
                        }
                        Column(row,g["count"].ToString(),43);
                        var stopped=Column(row,g["blocked"].ToString(),44);
                        if((int)g["blocked"]>0)stopped.style.color=Deficit;
                        var rates=Row(entryRow);
                        var policy=Column(rates,embargoes.Contains(keys[i])?"Embargo":$"Tariffs   Import {(int)g["import"]["level"]:+0;-0;0}   Export {(int)g["export"]["level"]:+0;-0;0}",178,true);
                        CampaignScreen.ContextLink(policy,"good",keys[i],explain:"tariff:"+nation+":"+keys[i]);
                        foreach(string direction in new[]{"exports","imports"})
                        {
                            var top=g["partners"].FirstOrDefault(p=>(double)p[direction]>.0005);
                            if(top==null)continue;
                            var partner=Column(rates,(direction=="exports"?"To ":"From ")+top["name"],116,true);
                            partner.tooltip=(direction=="exports"?"Biggest buyer   ":"Biggest seller   ")+top["name"];
                            if((string)top["panel"]=="diplomacy")CampaignScreen.ContextLink(partner,"diplomacy",(string)top["id"]);
                            partner.AddToClassList(CampaignScreen.PressSurface);
                            partner.RegisterCallback<ClickEvent>(_=>Partner(top));
                        }
                    }
                    if (list.childCount == 0) Text(list, "No matching goods.");
                }
                mode.RegisterValueChangedCallback(_ => Populate());
                search.RegisterValueChangedCallback(_ => Populate());
                Populate();
                CampaignScreen.Decorate(filters);
            }

            void Orders()
            {
                root.userData="orders:"+(chosen<keys.Count?keys[chosen]:"");
                Begin("Trade orders","Orders");
                var orderActions=Row(body);
                ButtonFor(orderActions,"Tariffs and subventions",Tariffs);
                ButtonFor(orderActions,"Agreements",Agreements);
                OrderBook(body);
            }

            void OrderBook(VisualElement orderHost)
            {
                var orders=(JArray)data["orders"];
                Fold(orderHost,"Active orders   ·   "+orders.Count,build:DrawActiveOrders);
                NewOrder(orderHost);
            }

            void DrawActiveOrders(VisualElement orderList)
            {
                var orders=(JArray)data["orders"];
                if(orders.Count==0)Text(orderList,"No temporary orders are active.");
                if(orders.Count>0&&!canCancel)Text(orderList,"Wait for pending orders to settle before cancelling another order.");
                if(orders.Count>0)
                {
                    var sort=Choice(orderList,new[]{"Order","Order Z–A","Cost, highest","Cost, lowest","Weeks left, fewest","Weeks left, most"},memory.orderSort);
                    var entries=new VisualElement();
                    orderList.Add(entries);
                    void DrawOrders()
                    {
                        memory.orderSort=sort.index;
                        entries.Clear();
                        var rows=sort.index switch{
                            1=>orders.OrderByDescending(o=>(string)o["kind"]),
                            2=>orders.OrderByDescending(o=>(double?)o["cost"]),
                            3=>orders.OrderBy(o=>(double?)o["cost"]),
                            4=>orders.OrderBy(o=>(int)o["left"]),
                            5=>orders.OrderByDescending(o=>(int)o["left"]),
                            _=>orders.OrderBy(o=>(string)o["kind"])
                        };
                        foreach(var o in rows)
                        {
                            string action=((string)o["kind"]).Replace('_',' ');
                            string target=(string)o["target"], state=(string)o["state"], good=(string)o["good"];
                            string scope=(string)o["leg"]??((good==null?"All goods":Good(good))+
                                (state==null?"":" · "+State(state))+(target==null?"":" · "+Country(target)));
                            string cost=(double?)o["cost"] is double value?Money(value)+"/wk":"";
                            Fold(entries,$"{action}    ·    {cost}    {o["left"]} weeks left",false,foldId:"order:"+action+":"+scope,build:detail=>
                            {
                                Text(detail,scope);
                                var links=Row(detail);
                                if(good!=null)ButtonFor(links,Good(good),()=>navigate("good",good),navigate!=null);
                                if(state!=null)ButtonFor(links,State(state),()=>navigate("state",state),navigate!=null);
                                ButtonFor(links,"Cancel order",()=>{
                                    if(canCancel)Submit("override",new JObject{["cancel"]=(int)o["index"]},"Cancel "+action+" · "+scope);
                                    else Text(detail,"Wait for pending orders to settle.");
                                },active&&canCancel);
                            });
                        }
                    }
                    sort.RegisterValueChangedCallback(_=>DrawOrders());
                    DrawOrders();
                }
            }

            void NewOrder(VisualElement orderHost)
            {
                Text(orderHost,"New trade order",15,true);
                var form = Row(orderHost);
                var kind = Choice(form, new[] { "Ban export", "Guarantee supply", "Embargo a nation", "Close a leg" });
                Text(form, "Weeks");
                var duration = Control(form, new IntegerField { value = weeks });
                duration.style.width = 76;
                Text(form, $"1–{weeks}");
                var orderGoods=keys.Where((key,i)=>!(bool)goods[i]["service"]).ToList();
                string selectedGood=filterSelection?keys[chosen]:null;
                var fields = new VisualElement();
                orderHost.Add(fields);
                void Configure()
                {
                    fields.Clear();
                    int mode = new[]{1,0,2,3}[kind.index];
                    bool all = mode == 1 || mode == 2;
                    var row = Row(fields);
                    DropdownField good = null, location = null;
                    if (mode != 3)
                    {
                        if(orderGoods.Count==0){Text(fields,"No eligible goods.");return;}
                        Text(row,"Good").style.width=58;
                        var labels = orderGoods.Select(Good).ToList();
                        if (all) labels.Insert(0, "All goods");
                        labels.Insert(0,"— choose a good —");
                        int selectedIndex=selectedGood==null?0:selectedGood=="*"?(all?1:0):orderGoods.IndexOf(selectedGood)+(all?2:1);
                        good=Choice(row,labels,selectedIndex);
                        good.style.width=346;
                        good.RegisterValueChangedCallback(_ =>
                        {
                            int i=good.index-(all?2:1);
                            selectedGood=good.index==0?null:i<0?"*":orderGoods[i];
                            if(i>=0)chosen=keys.IndexOf(orderGoods[i]);
                        });
                    }
                    var options = mode == 3 ? legs.Select(Leg).ToList() : mode == 2 ?
                        targets.Select(id => Country(id) + " · " + id).ToList() : states.Select(id => State(id) + " · " + id).ToList();
                    if (mode == 1) options.Insert(0, "whole nation");
                    if (mode == 0 && options.Count>0) options.Insert(0, "— choose a state —");
                    if (options.Count == 0) { Text(fields, "No eligible target for this order."); return; }
                    var targetRow=Row(fields);
                    Text(targetRow,mode==3?"Leg":mode==2?"Nation":"State").style.width=58;
                    location=Choice(targetRow,options);
                    location.style.width=346;
                    Text(fields, new[] { "Treasury payments can cover merchant losses on deliveries to this state.",
                        "Keeps goods at home and reduces opportunities for export sales.",
                        "Blocks trade with the named nation. Power bloc rules can exclude partners.",
                        "Closes the selected connection for all traffic." }[mode]);
                    var error=Text(fields,"",12);
                    error.style.color=Deficit;
                    error.style.display=DisplayStyle.None;
                    void Invalid(string text){error.text=text;error.style.display=DisplayStyle.Flex;}
                    ButtonFor(fields, "Place order", () =>
                    {
                        int length = duration.value;
                        if(length<1||length>weeks){Invalid($"Choose 1–{weeks} weeks.");return;}
                        if(mode==0&&(good.index==0||location.index==0)){Invalid("A guarantee needs a state and one good.");return;}
                        if(mode==1&&good.index==0){Invalid("Choose a good or All goods.");return;}
                        var args = new JObject { ["weeks"] = length, ["kind"] = new[] { "guarantee", "export_ban", "embargo", "close_leg" }[mode] };
                        if (good != null)
                        {
                            int i=good.index-(all?2:1);
                            args["good"] = i < 0 ? null : orderGoods[i];
                        }
                        int pos = location.index;
                        if (mode == 3) args["leg"] = legs[pos]["id"];
                        else if (mode == 2) args["target"] = targets[pos];
                        else if (mode == 1) args["state"] = pos == 0 ? null : states[pos - 1];
                        else args["state"] = states[pos-1];
                        Submit("override", args, $"{kind.value} · {good?.value ?? ""} · {location.value} · {length} weeks");
                    }, active);
                }
                kind.RegisterValueChangedCallback(_ => Configure());
                Configure();
                Text(orderHost, "Import embargoes", 18, true);
                Text(orderHost, "Stops imports of one good from every foreign source until lifted.");
                var controls = Row(orderHost);
                if(orderGoods.Count==0)return;
                var product = Choice(controls, orderGoods.Select(Good), Math.Max(0,orderGoods.IndexOf(keys[chosen])));
                var toggle = ButtonFor(controls, "", () =>
                {
                    string key = orderGoods[product.index];
                    bool lift = embargoes.Contains(key);
                    Submit("tariffException", new JObject { ["good"] = key, ["kind"] = lift ? null : "embargo" },
                        (lift ? "Lift embargo on " : "Embargo ") + Good(key));
                }, active);
                void SetLabel() => toggle.text = embargoes.Contains(orderGoods[product.index]) ? "Lift embargo" : "Embargo imports";
                product.style.width=211;
                product.RegisterValueChangedCallback(_ => { chosen = keys.IndexOf(orderGoods[product.index]); SetLabel(); });
                SetLabel();
                CampaignScreen.Decorate(orderHost);
            }

            void Overseas()
            {
                root.userData="overseas:"+(chosen<keys.Count?keys[chosen]:"");
                Begin("Overseas markets","Overseas");
                var regions = (JArray)data["markets"];
                if(regions.Count==0)
                {
                    int count=tables.Has("overseas_regions")?tables["overseas_regions"].Count:0;
                    if(count==0)Text(body,"No overseas regions are available on this map.");
                    else
                    {
                        Text(body,"No live overseas market report is available.",13);
                        ButtonFor(body,$"View overseas regions ({count})",()=>navigate("overseas",null),navigate!=null);
                    }
                    return;
                }
                var regionNames=regions.Select(x => (string)x["name"]).ToList();
                var region = Choice(body, regionNames,Math.Max(0,regionNames.IndexOf(memory.region)));
                var details = new VisualElement();
                body.Add(details);
                void Draw()
                {
                    details.Clear();
                    memory.region=region.value;
                    var market = regions[region.index];
                    Text(details, $"Spending power £{(double)market["purse"]:N0} · Prices in your currency. Volume compares the last 52 weeks with normal trade.");
                    foreach (var item in market["goods"])
                    {
                        string id = (string)item["good"];
                        var row = Row(details);
                        Icon(row,id);
                        ButtonFor(row, Good(id), () => { chosen = keys.IndexOf(id); memory.good=keys[chosen];memory.filter=filterSelection=true; Routes(); }).style.width = 145;
                        var volume = (double?)item["share"];
                        Text(row, $"{item["side"]} at £{(double)item["price"]:N2} · Normal £{(double)item["normal"]:N2} · Volume {volume?.ToString("P0") ?? "—"} · {item["status"]}");
                    }
                }
                region.RegisterValueChangedCallback(_ => Draw());
                Draw();
            }
            // Orders submitted from a quote use the same commands as the full forms.
            var sent=new HashSet<string>();
            void ActionFor(VisualElement parent,JToken action,int index,bool showWeekly=true)
            {
                string kind=(string)action["kind"],label=(string)action["label"]??"Build railway";
                var args=action["args"];
                bool tariffOrder=kind=="setTariffLevel";
                if(tariffOrder)label=((string)args["dir"]=="import"?"Import: ":"Export: ")+TariffName((int)args["level"]);
                string key=kind+"|"+args?.ToString(Newtonsoft.Json.Formatting.None);
                string warning=(string)action["catchText"];
                bool opensRoute=action["weekly"]?.Type is JTokenType.Float or JTokenType.Integer;
                if(tariffOrder)warning=(opensRoute?"":"Not enough alone. ")+"Locked 13 weeks after the first week";
                double lost=(double?)action["lost"]??0;
                if(lost>.005)warning="Tariff income "+SignedMoney(-lost)+"/wk on routes running now. "+warning;
                if((double?)action["after"] is double next)
                {
                    string tariff=(double?)action["beforeDuty"] is double duty
                        ?$"Your tariff {QuoteMoney(duty)} → {QuoteMoney((double)action["afterDuty"])} a unit · ":"";
                    Text(parent,$"{tariff}Profit {SignedMoney((double)action["profit"])} → {SignedMoney(next)} a unit",12);
                }
                if(showWeekly && (double?)action["weekly"] is double weekly)
                    Text(parent,((bool)action["upTo"]?"Up to ":"")+SignedMoney(weekly)+"/wk",12);
                if((double?)action["impact"] is double impact)Text(parent,QuoteMoney(impact)+" profit change per week",12);
                if(!string.IsNullOrEmpty(warning))Text(parent,warning,12).style.color=Gold;
                if(kind=="note")return;
                string reason=(string)action["reason"];
                var line=Row(parent);
                if(kind=="state_build"&&buildSeal!=null)
                {
                    string type=(string)args["type"], state=(string)args["state"];
                    string hint=label+"   ·   "+State(state);
                    if((double?)action["cost"] is double cost)hint+=$"   ·   {Money(cost)}";
                    if((int?)action["duration"] is int duration)hint+=$"   ·   {duration} weeks";
                    var seal=buildSeal(line,type,state,hint,31);
                    if(!active)seal.SetEnabled(false);
                    CampaignScreen.ContextLink(seal,"type",type,state);
                    Text(line,hint,12,true).style.marginLeft=4;
                    if(reason!=null)
                    {
                        Text(line,reason=="locked"?"Research required":reason.Replace('_',' '),12).style.color=Deficit;
                        if(reason=="locked"&&open!=null)ButtonFor(line,"Research",()=>open("research",null));
                        ButtonFor(line,"Choose a state",()=>plan(type,null),plan!=null);
                    }
                    return;
                }
                if(kind=="override"&&args?["cancel"]!=null&&!canCancel)reason="Wait for pending orders to settle.";
                if(reason!=null)
                {
                    Text(line,reason=="locked"?"Research required":reason.Replace('_',' '),12,true);
                    if(reason=="locked" && open!=null)ButtonFor(line,"Research",()=>open("research",null));
                    return;
                }
                Button button=null;
                button=ButtonFor(line,sent.Contains(key)?"Queued":label,()=>{
                    if(kind=="diplomacy"){open?.Invoke("diplomacy",(string)action["partner"]);return;}
                    if(kind=="review"){chosen=index;memory.good=keys[chosen];memory.filter=filterSelection=true;Orders();return;}
                    if(kind=="override"&&args?["cancel"]!=null&&!canCancel){button.text="Await settlement";button.SetEnabled(false);return;}
                    if(!sent.Add(key)){button.SetEnabled(false);button.text="Queued";return;}
                    try
                    {
                        issue(new JObject {["kind"]=kind,["nation"]=nation,["args"]=args.DeepClone()});
                        if(kind=="override")canCancel=false;
                        else if(kind=="tariffException")embargoes.Remove(keys[index]);
                        else if(kind=="setTariffLevel")goods[index][(string)args["dir"]]["pending"]=(int)args["level"];
                        button.SetEnabled(false);
                        button.text="Queued";
                        status.style.display=DisplayStyle.Flex;
                        status.text=label+" submitted for weekly settlement.";
                    }
                    catch(Exception error){sent.Remove(key);status.style.display=DisplayStyle.Flex;status.text="Order failed. "+error.Message;}
                },kind=="diplomacy"?open!=null:kind=="review"||active&&!sent.Contains(key));
                if(tariffOrder)button.tooltip=opensRoute
                    ?$"The mildest {args["dir"]} tariff cut on {Good(keys[index])} that opens this route. Applies next week."
                    :"Even with no tariff of yours, their duty or freight still prevents this route from opening.";
            }

            void Savings()
            {
                root.userData="railways:"+(chosen<keys.Count?keys[chosen]:"");
                Begin("Railway savings","Railways");
                RailSavings(body);
            }

            void RailSavings(VisualElement target)
            {
                Text(target,"Annual freight savings on busy roads at current prices and traffic. Construction and operating costs are excluded.",13);
                foreach(string tech in data["railwayResearch"]?.Values<string>()??Array.Empty<string>())
                {
                    var requirement=Row(target);
                    CampaignScreen.Art(requirement,"ui-ic-lock",17,17);
                    Text(requirement,"Build railways after researching",12);
                    var research=ButtonFor(requirement,Name("techs",tech),()=>open("research",tech),open!=null);
                    CampaignScreen.ContextLink(research,"research",tech);
                }
                var savings=(JArray)data["savings"];
                if(savings.Count==0)Text(target,"No domestic road shows a saving from new track at current prices.");
                foreach(var item in Sortable(target,savings,memory.Sort("rail:"+memory.tab),
                    ("From",115,t=>State((string)t["from"]),false),("To",115,t=>State((string)t["to"]),false),
                    ("Routes",65,t=>(int)t["routes"],true),("Savings",90,t=>(double)t["perYear"],true)))
                {
                    var row=Row(target);CampaignScreen.MarketSurface(row);
                    CampaignScreen.Art(row,"ui-ic-rail",22,22);
                    Text(row,State((string)item["from"])+" – "+State((string)item["to"]),13,true).style.marginLeft=4;
                    Text(row,Money((double)item["perYear"])+"/yr",13).style.marginLeft=8;
                    Text(target,$"{item["routes"]} routes   ·   "+string.Join(", ",item["goods"].Values<string>().Select(Good)),12);
                    var links=Row(target);
                    foreach(string side in new[]{"from","to"})
                    {
                        string id=(string)item[side];
                        ButtonFor(links,State(id),()=>navigate("state",id),navigate!=null);
                    }
                    ButtonFor(links,"Build railway",()=>plan("railway",(string)item["from"]),plan!=null);
                }
            }

            void BestMoves()
            {
                var list=(JArray)data["moves"];
                Fold(body,"Best moves this week   ·   "+list.Count,false,"Trade actions ranked by potential weekly profit.",emblem:"check",build:DrawMoves);
            }

            void DrawMoves(VisualElement moves)
            {
                var list=(JArray)data["moves"];
                if(list.Count==0)Text(moves,"No tariff, embargo or order of yours stops a profitable route this week. Unfold a good for freight and building moves.");
                foreach(var move in Sortable(moves,list,memory.Sort("moves"),
                    ("Good",135,t=>Good(keys[(int)t["g"]]),false),("Route",130,t=>(string)t["from"]+" → "+t["to"],false),
                    ("Profit",116,t=>(double)t["action"]["weekly"],true)))
                {
                    int i=(int)move["g"];
                    var action=move["action"];
                    var line=Row(moves);
                    CampaignScreen.MarketSurface(line);
                    Icon(line,keys[i]);
                    string good=Good(keys[i]);
                    var args=action["args"];
                    bool tariff=(string)action["kind"]=="setTariffLevel";
                    string caption=tariff?$"Cut your {args["dir"]} tariff on {good} to {TariffName((int)args["level"])}":good+"   ·   "+action["label"];
                    var title=Column(line,caption,259,true);
                    title.tooltip=title.text;
                    title.style.whiteSpace=WhiteSpace.Normal;
                    bool upTo=(bool)action["upTo"];
                    var gain=Column(line,(upTo?"up to ":"")+SignedMoney((double)action["weekly"])+"/wk",122);
                    gain.style.color=Surplus;
                    gain.tooltip=upTo?"Weekly profit if the route carries the whole shortage or surplus.":"Weekly profit to your traders.";
                    title.AddToClassList(CampaignScreen.PressSurface);
                    title.RegisterCallback<ClickEvent>(_=>navigate?.Invoke("good",keys[i]));
                    string route=$"{move["from"]} → {move["to"]}";
                    Text(moves,tariff?good+" "+((string)args["dir"]=="import"?"from "+move["from"]:"to "+move["to"]):route,12,true).tooltip=route;
                    ActionFor(moves,action,i,false);
                }
            }

            void QuoteReport(VisualElement details,JToken q,int index)
            {
                var p=q["parts"];
                double margin=(double)p["margin"], profit=(double)q["pay"]+margin;
                double buyer=(double)q["buyer"], source=(double)p["src"], gap=buyer-source;
                double freight=(double)p["freight"], fee=(double)p["fee"], sub=(double)p["sub"];
                bool imp=(string)q["dir"]=="imp";
                double mine=(double)p[imp?"impDuty":"expDuty"], other=(double)p[imp?"expDuty":"impDuty"];
                Text(details,$"{q["from"]}  –  {q["to"]}   ·   {q["status"]}   {((string)q["block"])?.Replace('_',' ')}",13,true);
                var routeLinks=Row(details);
                if((string)q["partner"] is string partner && partner!=nation)
                    CampaignScreen.ContextLink(ButtonFor(routeLinks,Country(partner),()=>open("diplomacy",partner),open!=null),"diplomacy",partner);
                foreach(string endpoint in new[]{"src","dst"})
                {
                    string id=(string)q[endpoint];
                    bool sea=(bool)q["region"]&&(endpoint=="src")==imp;
                    var link=ButtonFor(routeLinks,(string)q[endpoint=="src"?"from":"to"],()=>navigate(sea?"overseas":"state",id),navigate!=null);
                    if(!sea)CampaignScreen.ContextLink(link,"state",id);
                }
                if(gap>1e-6)
                {
                    var bar=Row(details);
                    bar.style.flexWrap=Wrap.NoWrap;
                    bar.style.overflow=Overflow.Hidden;
                    bar.style.height=9;
                    double total=Math.Max(gap,gap-profit);
                    void Part(double amount,Color color,string name)
                    {
                        if(amount<=1e-6)return;
                        var segment=new VisualElement{tooltip=name+"   "+QuoteMoney(amount)};
                        segment.style.backgroundColor=color;
                        segment.style.height=9;
                        segment.style.width=Length.Percent((float)(100*amount/total));
                        segment.style.flexShrink=0;
                        bar.Add(segment);
                    }
                    Part(freight,Blue,"Freight");
                    Part(mine+other-sub,Gold,"Net duties");
                    Part(fee,Cream,"Exchange");
                    Part(profit,Surplus,"Profit");
                    if(profit<0)
                    {
                        var loss=new VisualElement();
                        loss.style.position=Position.Absolute;
                        loss.style.backgroundColor=Deficit;
                        loss.style.left=Length.Percent((float)(100*gap/total));
                        loss.style.right=0;loss.style.height=9;
                        loss.tooltip="Loss   "+QuoteMoney(-profit);
                        bar.Add(loss);
                    }
                    Text(details,$"Price gap {QuoteMoney(gap)} per unit"+(profit<0?"   ·   Loss beyond gap "+QuoteMoney(-profit):""),12);
                }
                else Text(details,"No price gap.",12);
                void Account(string label,double value,bool strong=false)
                {
                    var row=Row(details);
                    row.style.marginBottom=0;
                    if(strong)CampaignScreen.MarketSurface(row);
                    var name=Column(row,label,295,true);
                    name.tooltip=label;
                    name.style.whiteSpace=WhiteSpace.Normal;
                    Column(row,QuoteMoney(value),105).style.color=strong?(value<0?Deficit:Gold):Cream;
                }
                Account("Revenue   ·   Sell in "+q["to"],buyer,true);
                Account("Buy in "+q["from"],source);
                if(freight>.00005)Account("Freight",freight);
                if(mine>.00005)Account("Tariff, yours",mine);
                if(other>.00005)Account("Tariff, theirs",other);
                if(sub>.00005)Account("Subvention",-sub);
                if(fee>.00005)Account("Exchange fee",fee);
                Account("Cost",(double)q["landed"]-margin,true);
                Account("Profit per unit",profit,true);
                Text(details,$"Traders require {QuoteMoney(margin)} profit, 3% of the price at the source.",12);
                double flow=(double)q["flow"];
                if(flow>.01)Account($"Carried {Amount(flow)} per week",profit*flow,true);
                if((double?)q["turned"]>.01)Text(details,$"{Amount((double)q["turned"])} per week found no carrier",12).style.color=Deficit;
                foreach(var option in q["actions"])ActionFor(details,option,index);
            }

            void BlockedTrade()
            {
                var stopped=(JArray)data["stopped"];
                Fold(body,"Blocked trade   ·   "+stopped.Count,false,"Routes with the largest weekly price gaps, before costs.",emblem:"barred-gate",build:DrawBlocked);
            }

            void DrawBlocked(VisualElement groups)
            {
                var stopped=(JArray)data["stopped"];
                var c=data["counts"];
                var reasons=Row(groups);
                void Obstacle(string name,string symbol)
                {
                    var tally=Row(reasons);
                    tally.style.marginRight=9;tally.style.marginBottom=0;
                    CampaignScreen.Art(tally,"ui-ic-"+symbol,15,15).style.marginRight=3;
                    Text(tally,name+" "+c[name],12);
                }
                Obstacle("No transport","wagon");Obstacle("Freight full","crate");
                Obstacle("Freight cost","rail");Obstacle("Tariff","coin");
                Obstacle("Blocked","barred-gate");Obstacle("No price gap","scales");
                if(stopped.Count==0)Text(groups,"No route with a price gap is stopped by transport, tariffs or an order.");
                foreach(var obstacle in Sortable(groups,stopped,memory.Sort("blocked"),
                    ("Good",150,t=>Good(keys[(int)t["g"]]),false),("Status",145,t=>(string)t["report"]["status"],false),
                    ("Gap",90,t=>(double)t["gain"],true)))
                {
                    int i=(int)obstacle["g"];
                    var report=obstacle["report"];
                    Fold(groups,$"{Good(keys[i])}   ·   {report["status"]}   ·   Gap {Money((double)obstacle["gain"])}/wk",false,foldId:"blocked:"+keys[i],build:sub=>QuoteReport(sub,report,i));
                }
                Fold(groups,"Where a railway would save most",emblem:"rail",build:RailSavings);
            }

            void Quotes()
            {
                root.userData="quotes:"+(chosen<keys.Count?keys[chosen]:"");
                Begin("Trade desk   ·   Short and surplus goods","Trade desk");
                BestMoves();
                var desk=(JArray)data["desk"];
                // Prefer grain for the expanded capture, then a real desk row or the empty short-goods fold.
                bool preview=entry[0]=="expanded";
                var focus=preview?(desk.FirstOrDefault(item=>keys[(int)item["g"]]=="grain")??desk.First):null;
                foreach(string dir in new[]{"imp","exp"})
                {
                    bool imp=dir=="imp";
                    var items=desk.Where(item=>(string)item["dir"]==dir).ToList();
                    bool expanded=preview && (focus==null?imp:(string)focus["dir"]==dir);
                    Fold(body,(imp?"Short goods":"Surplus goods")+"    ·    "+items.Count,expanded,
                        emblem:imp?"basket":"crate",build:side=>DrawSide(side,dir,items,focus));
                }
                BlockedTrade();
                Fold(body,"Charts",false,build:ChartCards);
                TradeLists(true);
                Fold(body,"Trade orders",false,build:OrderBook);
            }

            void DrawSide(VisualElement side,string dir,List<JToken> items,JToken focus)
            {
                bool imp=dir=="imp";
                if(items.Count==0){Text(side,imp?"No good is short in your states.":"No good is in surplus in your states.");return;}
                double QuoteProfit(JToken q)=>(double)q["pay"]+(double)q["parts"]["margin"];
                foreach(var item in Sortable(side,items,memory.Sort("desk:"+dir),
                    ("Good",170,t=>Good(keys[(int)t["g"]]),false),(imp?"Short":"Surplus",68,t=>(double)t["qty"],true),
                    ("Profit",70,t=>t["routes"].First is JToken q?QuoteProfit(q):double.NegativeInfinity,true),
                    ("Route",98,t=>(string)t["routes"].First?["status"]??"Not traded",false)))
                {
                    int index=(int)item["g"];
                    string id=keys[index];
                    var quotes=(JArray)item["routes"];
                    var best=quotes.First;
                    var band=Row(side);
                    HoverGood(band,index);
                    CampaignScreen.MarketSurface(band);
                    Icon(band,id);
                    var details=new VisualElement();
                    details.style.display=DisplayStyle.None;
                    side.Add(details);
                    string detailKey="desk:"+dir+":"+id;
                    void Expand()
                    {
                        bool expand=details.style.display.value==DisplayStyle.None;
                        memory.folds[detailKey]=expand;
                        details.style.display=expand?DisplayStyle.Flex:DisplayStyle.None;
                        if(!expand || details.childCount>0)return;
                        var links=Row(details);
                        ButtonFor(links,"Good",()=>navigate("good",id),navigate!=null);
                        ButtonFor(links,"Orders",()=>{chosen=index;memory.good=keys[chosen];memory.filter=filterSelection=true;Orders();});
                        ButtonFor(links,"Tariffs",()=>{chosen=index;memory.good=keys[chosen];memory.filter=filterSelection=true;Tariffs();});
                        ButtonFor(links,"Shipments",()=>{chosen=index;memory.good=keys[chosen];memory.filter=filterSelection=true;Routes();});
                        if(quotes.Count==0)Text(details,"No route reaches this market by road, river, rail or port.");
                        if((string)item["at"] is string at)Text(details,(imp?"Into ":"Out of ")+State(at),13,true);
                        string Party(JToken q)=>(string)q["partner"] is string partner && partner!=nation
                            ?Country(partner):(string)q[imp?"from":"to"];
                        foreach(var q in Sortable(details,quotes,memory.Sort(detailKey),
                            (imp?"Seller":"Buyer",178,Party,false),("Revenue",76,t=>(double)t["buyer"],true),
                            ("Cost",76,t=>(double)t["landed"]-(double)t["parts"]["margin"],true),
                            ("Profit",76,t=>QuoteProfit(t),true)))
                        {
                            string label=Party(q);
                            var line=Row(details);
                            var report=new VisualElement();
                            details.Add(report);
                            report.style.display=q==best?DisplayStyle.Flex:DisplayStyle.None;
                            var button=ButtonFor(line,label+"  ›",()=>report.style.display=report.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None);
                            WrapName(button,174);
                            button.tooltip=label+"   ·   "+q["status"]+"   ·   "+StatusTip((string)q["status"]);
                            if((string)q["partner"] is string counterparty)CampaignScreen.ContextLink(button,"diplomacy",counterparty);
                            double margin=(double)q["parts"]["margin"], profit=(double)q["pay"]+margin;
                            Column(line,QuoteMoney((double)q["buyer"]),76);
                            Column(line,QuoteMoney((double)q["landed"]-margin),76);
                            ProfitColumn(line,profit,76);
                            QuoteReport(report,q,index);
                        }
                        CampaignScreen.Decorate(details);
                    }
                    var toggle=ButtonFor(band,Good(id)+"  ›",Expand);
                    WrapName(toggle,143);
                    toggle.tooltip=Good(id);
                    bool rationed=imp && (bool)item["short"];
                    if(rationed)CampaignScreen.Art(band,"ui-ic-warning",13,13);
                    Column(band,Amount((double)item["qty"]),rationed?55:68).tooltip=rationed?"Rationed":"Units per week";
                    double gain=best==null?0:(double)best["pay"]+(double)best["parts"]["margin"];
                    var profitCell=best==null?Column(band,"—",70):ProfitColumn(band,gain,70);
                    if(best!=null)profitCell.tooltip=$"Profit per unit after costs. Traders open a new route at {QuoteMoney((double)best["parts"]["margin"])} profit (3%) or more.";
                    var state=Column(band,(string)best?["status"]??"Not traded",98);
                    state.style.color=Gold;
                    state.tooltip=StatusTip(state.text);
                    if(best!=null)
                    {
                        string other=(string)best["partner"];
                        string name=other==nation?"your other states":other==null?(string)best[imp?"from":"to"]:Country(other);
                        Text(band,(imp?"From ":"To ")+name,12).style.marginLeft=27;
                    }
                    if(memory.folds.TryGetValue(detailKey,out var wasOpen)&&wasOpen)Expand();
                    else if(ReferenceEquals(item,focus))
                    {
                        Expand();
                        // Capture after layout, independent of the player frame rate.
                        void Reveal(GeometryChangedEvent evt)
                        {
                            band.UnregisterCallback<GeometryChangedEvent>(Reveal);
                            band.schedule.Execute(()=>{
                                if(band.panel!=null)
                                    panel.scrollOffset=new Vector2(0,Mathf.Max(0,band.worldBound.yMin-panel.contentContainer.worldBound.yMin-8));
                            });
                        }
                        band.RegisterCallback<GeometryChangedEvent>(Reveal);
                    }
                }
            }

            void Charts()
            {
                root.userData="charts:"+(chosen<keys.Count?keys[chosen]:"");
                Begin("Charts   ·   Weekly values at local prices","Charts");
                ChartCards(body);
            }

            void ChartCards(VisualElement target)
            {
                var palette = new Color[]{new Color32(185,146,82,255),Blue,Surplus,Deficit,new Color32(112,111,115,255)};
                void Card(VisualElement parent,string title,IEnumerable<JToken> source,string field,int sign=1)
                {
                    var rows = source.Where(item=>sign*(double)item[field]>0)
                        .OrderByDescending(item=>sign*(double)item[field]).ToList();
                    double sum=rows.Sum(item=>sign*(double)item[field]);
                    // Two fixed widths plus their margins used every unit of
                    // the desk and wrapped the second card on pixel rounding.
                    parent.style.flexWrap=Wrap.NoWrap;
                    parent.style.alignItems=Align.Stretch;
                    var card=new VisualElement{name="trade-chart-"+field+(sign<0?"-negative":"")};
                    card.style.flexBasis=0;card.style.flexGrow=1;card.style.minWidth=0;
                    if(parent.childCount==0)card.style.marginRight=4;
                    card.style.paddingBottom=4;
                    card.style.paddingLeft=card.style.paddingRight=3;
                    card.style.backgroundColor=(Color)new Color32(27,30,28,220);
                    CampaignScreen.Edge(card,Rim,1,3);
                    card.style.borderTopColor=(Color)new Color32(15,17,16,255);
                    card.style.borderBottomColor=(Color)new Color32(108,101,81,255);
                    parent.Add(card);
                    var head=Row(card);
                    head.style.marginBottom=1;
                    head.style.justifyContent=Justify.SpaceBetween;
                    Text(head,title,12,true);
                    bool awaitingWeek=rows.Count==0 && (int?)view["week"]==0;
                    string qty=field=="gapValue"?"gap":field=="exportValue"?"exports":"imports";
                    string total=Money(sum);
                    bool belowCent=sum>0 && total=="£0.00";
                    if(!awaitingWeek && !belowCent)Text(head,total,12);
                    if(rows.Count==0 || belowCent){
                        var none=Text(card,belowCent?"Below £0.01":awaitingWeek?"After week 1":"None this week",12);
                        if(belowCent)
                        {
                            string Detail(JToken item)
                            {
                                string id=(string)item["good"];
                                string label=id==null?(string)item["name"]:Good(id);
                                string units=id==null?"":$"   {Math.Abs((double)item[qty]):G3} units";
                                return $"{label}{units}   £{sign*(double)item[field]:G3}   {sign*(double)item[field]/sum:P1}";
                            }
                            none.tooltip=$"{title}   £{sum:G3}\n"+string.Join("\n",rows.Select(Detail));
                        }
                        none.style.unityTextAlign=TextAnchor.MiddleCenter;
                        none.style.backgroundColor=(Color)new Color32(14,17,16,150);
                        none.style.minHeight=44;
                        none.style.flexGrow=1;
                        return;
                    }
                    var chart=Row(card);
                    chart.style.flexWrap=Wrap.NoWrap;
                    // Keep the framed plot within its original 78-unit footprint.
                    const float rim=4, side=78-2*rim;
                    var area=new VisualElement();
                    area.style.width=area.style.height=side;
                    area.style.marginLeft=area.style.marginRight=rim;
                    area.style.marginTop=area.style.marginBottom=rim;
                    area.style.flexShrink=0;
                    area.style.backgroundColor=(Color)new Color32(12,14,13,255);
                    chart.style.justifyContent=Justify.SpaceAround;
                    chart.style.marginBottom=0;
                    chart.Add(area);
                    var legend=new VisualElement();
                    legend.style.flexShrink=0;
                    chart.Add(legend);
                    float x=0,y=0,w=side,h=side;
                    double left=sum;
                    for(int i=0;i<Math.Min(5,rows.Count);i++)
                    {
                        bool rest=i==4&&rows.Count>5;
                        var item=rows[i];
                        string id=(string)item["good"];
                        // Subtracting the largest tiles can erase a small positive remainder.
                        double amount=rest?rows.Skip(i).Sum(row=>sign*(double)row[field]):sign*(double)item[field];
                        string name=rest?$"+{rows.Count-4} more":id==null?(string)item["name"]:Good(id);
                        var tile=new VisualElement();
                        string value=Money(amount);
                        if(amount>0 && value=="£0.00")value="<£0.01";
                        tile.tooltip=$"{name}   {value}   {amount/sum:P1}";
                        var style=tile.style;
                        style.position=Position.Absolute;style.left=x;style.top=y;
                        style.backgroundColor=palette[i];
                        float f=left>0?Mathf.Clamp01((float)(amount/left)):1;
                        float dx=w>=h?w*f:w,dy=w>=h?h:h*f;
                        style.width=Mathf.Max(0,dx-1);style.height=Mathf.Max(0,dy-1);
                        if(dx>4 && dy>4)
                        {
                            style.borderTopWidth=1;
                            style.borderTopColor=new Color(1,1,1,.22f);
                        }
                        area.Add(tile);
                        if(w>=h){w-=dx;x+=dx;}else {h-=dy;y+=dy;}
                        left-=amount;

                        var line=Row(legend);
                        line.style.width=113;line.style.minHeight=19;line.style.marginBottom=1;
                        CampaignScreen.MarketSurface(line);
                        line.style.borderLeftColor=palette[i];line.style.borderLeftWidth=3;
                        line.style.flexWrap=Wrap.NoWrap;
                        line.tooltip=tile.tooltip;
                        if(rest)Column(line,"+"+(rows.Count-4),57,true);
                        else if(id!=null)
                        {
                            CampaignScreen.GoodsPicture(line,id,17);
                            CampaignScreen.ContextLink(line,"good",id);
                            CampaignScreen.ContextLink(tile,"good",id);
                            double units=Math.Abs((double)item[qty]);
                            Column(line,units>0 && units<.005?"<0.01":Amount(units),40);
                            tile.tooltip+=$"   {(units>0 && units<.01?units.ToString("G3",CultureInfo.InvariantCulture):Amount(units))} units";
                            line.tooltip=tile.tooltip;
                            void Select(){open?.Invoke("markets","good:"+id);}
                            line.AddToClassList(CampaignScreen.PressSurface);
                            line.RegisterCallback<ClickEvent>(_=>Select());
                            tile.AddToClassList(CampaignScreen.PressSurface);
                            tile.RegisterCallback<ClickEvent>(_=>Select());
                        }
                        else
                        {
                            var partner=Text(line,name,11);
                            partner.style.width=57;
                            partner.style.flexShrink=0;
                            partner.style.marginBottom=0;
                            partner.tooltip=tile.tooltip;
                            if((string)item["panel"]=="diplomacy")
                            {
                                CampaignScreen.ContextLink(line,"diplomacy",(string)item["id"]);
                                CampaignScreen.ContextLink(tile,"diplomacy",(string)item["id"]);
                            }
                            line.AddToClassList(CampaignScreen.PressSurface);
                            line.RegisterCallback<ClickEvent>(_=>Partner(item));
                            tile.AddToClassList(CampaignScreen.PressSurface);
                            tile.RegisterCallback<ClickEvent>(_=>Partner(item));
                        }
                        Column(line,value,50).style.color=Gold;
                    }
                    CampaignScreen.FrameMarketChart(area,true);
                }
                var io=Row(target);
                Card(io,"Exports",goods,"exportValue");
                Card(io,"Imports",goods,"importValue");
                var supply=Row(target);
                var gaps=goods.Where(g=>!(bool)g["service"] && Math.Sign((double)g["gap"])==Math.Sign((double)g["gapValue"])).ToList();
                Card(supply,"Supply surplus",gaps,"gapValue");
                Card(supply,"Supply deficit",gaps,"gapValue",-1);
                var partners=Row(target);
                Card(partners,"Export partners",data["partners"],"exportValue");
                Card(partners,"Import partners",data["partners"],"importValue");
                Text(target,"Select a good for its market or a partner for its details. Exports and imports count only shipments crossing your border.",12);
            }

            void LevelPair(VisualElement parent,int index)
            {
                TariffBars(parent,nation,keys[index],goods[index],data["bands"],active,issue,message=>{
                    status.text=message;
                    status.style.display=DisplayStyle.Flex;
                },Good(keys[index]));
            }

            void EmbargoButton(VisualElement parent,string id)
            {
                bool lift=embargoes.Contains(id);
                Button button=null;
                button=ButtonFor(parent,lift?"Lift embargo":"Embargo",()=>{
                    try
                    {
                        issue(new JObject{["kind"]="tariffException",["nation"]=nation,["args"]=new JObject{["good"]=id,["kind"]=lift?null:"embargo"}});
                        if(lift)embargoes.Remove(id);else embargoes.Add(id);
                        button.text="Queued";
                        button.SetEnabled(false);
                    }
                    catch(Exception error){Text(parent,error.Message).style.color=Deficit;}
                },active);
                button.tooltip=(lift?"Allow trade in ":"Stop trade in ")+Good(id)+" across your border.";
            }

            void Tariffs()
            {
                root.userData="tariffs:"+(chosen<keys.Count?keys[chosen]:"");
                string law=new[]{"Free Trade","Mercantilism","Protectionism"}[(int)data["law"]];
                Begin(Money((double)data["income"])+"/wk   ·   Tariff income","Tariffs");
                var eligible=Enumerable.Range(0,keys.Count).Where(i=>!(bool)goods[i]["service"]).ToList();
                int locked=eligible.Sum(i=>new[]{"import","export"}.Count(d=>(bool)goods[i][d]["locked"]));
                var top=Row(body);
                CampaignScreen.MarketSurface(top);
                ButtonFor(top,law,()=>open("laws","laws"),open!=null).tooltip="Open Laws";
                Text(top,$"Subventions {Money((double)data["subsidy"])}/wk    ·    {locked} locked",12);
                var section=Fold(body,"Tariffs and subventions by good",true,"Changes lock for 13 weeks after the first week's undo period. Negative levels pay traders, positive levels collect duties.");
                var bands=data["bands"];
                Text(section,$"Tariff caps   ·   Import {(double)bands["import"][6]:0.#%}    Export {(double)bands["export"][6]:0.#%}",12);
                Text(section,$"Subvention caps   ·   Import {(double)bands["import"][0]:0.#%}    Export {(double)bands["export"][0]:0.#%}",12);
                var search=Control(section,new TextField());
                search.SetValueWithoutNotify(memory.tariffQuery??"");
                search.textEdition.placeholder="Search goods";
                var list=new VisualElement();
                var tariffSort=memory.Sort("tariffs");
                var headings=Row(section);
                headings.style.flexWrap=Wrap.NoWrap;
                section.Add(list);
                tariffSort.Bind(Column(headings,"Good",64,true),"good",false,Draw);
                tariffSort.Bind(Column(headings,"Import level",80),"importLevel",true,Draw);
                tariffSort.Bind(Column(headings,"Import duty",80),"importDuty",true,Draw);
                tariffSort.Bind(Column(headings,"Export level",80),"exportLevel",true,Draw);
                tariffSort.Bind(Column(headings,"Export duty",80),"exportDuty",true,Draw);
                void Draw()
                {
                    list.Clear();
                    memory.tariffQuery=search.value;
                    var rows=eligible.Where(i=>Good(keys[i]).IndexOf((search.value??"").Trim(),StringComparison.OrdinalIgnoreCase)>=0)
                        .OrderByDescending(i=>filterSelection&&i==chosen)
                        .ThenByDescending(i=>Math.Abs((double)goods[i]["import"]["net"])+Math.Abs((double)goods[i]["export"]["net"]))
                        .ThenByDescending(i=>policyOnly?(bool)goods[i]["traded"]:goods[i]["partners"].Any()).ThenBy(i=>Good(keys[i]));
                    foreach(int i in tariffSort.Apply(rows,(t,_)=>Good(keys[t]),(t,key)=>key switch {
                        "importLevel"=>(int)goods[t]["import"]["level"],
                        "importDuty"=>(double)goods[t]["import"]["net"],
                        "exportLevel"=>(int)goods[t]["export"]["level"],
                        _=>(double)goods[t]["export"]["net"]
                    }))
                    {
                        string id=keys[i];
                        var group=new VisualElement();
                        list.Add(group);
                        CampaignScreen.MarketSurface(group);
                        var links=Row(group);
                        Icon(links,id);
                        ButtonFor(links,Good(id),()=>navigate("good",id),navigate!=null);
                        if(embargoes.Contains(id))Text(links,"Embargo",12,true);
                        LevelPair(group,i);
                    }
                    if(list.childCount==0)Text(list,"No good matches.");
                }
                search.RegisterValueChangedCallback(_=>Draw());
                Draw();
                var exceptions=Fold(body,"Embargoes in force   ·   "+embargoes.Count);
                if(embargoes.Count==0)Text(exceptions,"No embargoes in force.");
                foreach(string id in Sortable(exceptions,embargoes,memory.Sort("embargoes"),
                    ("Good",180,t=>Good(t),false)))
                {
                    var row=Row(exceptions);
                    Icon(row,id);
                    ButtonFor(row,Good(id),()=>navigate("good",id),navigate!=null);
                    EmbargoButton(row,id);
                }
                ButtonFor(exceptions,"Review trade by good",()=>{ if(policyOnly) OpenFull("routes"); else Routes(); });
                CampaignScreen.Decorate(section);
            }
            if(open!=null)
            {
                void Tab(string title,int width,Action action)
                {
                    var b=ButtonFor(navigation,title,action);
                    b.style.width=width;b.style.marginRight=2;
                    b.style.paddingLeft=b.style.paddingRight=1;

                }
                Tab("Overview",80,()=>open("trade",null));
                Tab("Goods",61,()=>open("markets",null));
                Tab("Trade",58,()=>{ if(policyOnly) OpenFull("quotes"); else Quotes(); });
                Tab("Food",53,()=>open("markets","tab:food"));
                Tab("Unfilled",73,()=>open("markets","tab:unfilled"));
            }
            else ButtonFor(navigation,"Back",back);
            void OpenFull(string tab)
            {
                memory.tab=tab;
                open("trade",tab+":"+keys[chosen]);
            }
            if(policyOnly)
            {
                if(entry[0]=="agreements") Agreements();
                else if(entry[0]=="tariffs" || open==null) Tariffs();
                else OpenFull(entry[0]);
                return;
            }
            ButtonFor(tabs, "Trade desk", Quotes);
            ButtonFor(tabs, "Charts", Charts);
            ButtonFor(tabs, "Routes", Routes);
            ButtonFor(tabs, "Orders", Orders);
            ButtonFor(tabs, "Railways", Savings);
            ButtonFor(tabs, "Overseas", Overseas);
            foreach(var b in tabs.Children().OfType<Button>()){
                b.style.fontSize=12;b.style.marginRight=2;b.style.paddingLeft=b.style.paddingRight=0;
                b.style.width=b.text=="Trade desk"?84:b.text=="Overseas"||b.text=="Railways"?71:61;
            }
            if(entry[0]=="agreements")Agreements();
            else if(entry[0]=="orders")Orders();
            else if(entry[0]=="tariffs")Tariffs();
            else if(entry[0]=="routes")Routes();
            else if(entry[0]=="quotes")Quotes();
            else if(entry[0]=="railways")Savings();
            else if(entry[0]=="charts")Charts();
            else if(entry[0]=="overseas")Overseas();
            else Quotes();
        }
    }
}
