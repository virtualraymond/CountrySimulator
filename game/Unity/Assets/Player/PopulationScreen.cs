using System;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;
using CensusPurchases=Ledger.Simulation.PopulationViews.CensusPurchases;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static Color MutedInk => new Color32(202,193,171,255);
        static Color FineRule => new Color32(189,157,98,80);
        // The three bindings and their inset strips share one cached grain per colour.
        static Texture2D Binding(string shade)
        {
            string key="binding-"+shade;
            if(textures.TryGetValue(key,out var stored))return stored;
            const int w=384,h=256;
            var tex=new Texture2D(w,h,TextureFormat.RGBA32,true);
            var pixels=new Color32[w*h];
            Color tint=shade switch{
                "lower"=>new Color32(44,65,63,255),
                "middle"=>new Color32(47,61,80,255),
                "upper"=>new Color32(76,47,49,255),
                "stratum"=>new Color32(57,58,53,255),
                "tab"=>new Color32(65,60,48,255),
                "summary"=>new Color32(39,53,64,255),
                "row"=>new Color32(59,58,52,255),
                "purchase"=>new Color32(45,55,74,255),
                _=>new Color32(35,38,39,255)
            };
            var random=new System.Random(321);
            for(int y=0;y<h;y++)
            for(int x=0;x<w;x++){
                float u=(x+.5f)/w,v=(y+.5f)/h;
                float grain=(float)(random.NextDouble()-.5)*.048f;
                float edge=Mathf.Min(u,1-u);
                float light=.72f+.34f*v+.13f*Mathf.Sin(Mathf.PI*u);
                if(shade=="row")light*=1.12f-.45f*u;
                if(shade=="lower"||shade=="middle"||shade=="upper")
                    light*=.62f+.5f*Mathf.SmoothStep(0,1,Mathf.InverseLerp(.79f,1,v));
                light-=.27f*Mathf.Exp(-edge*29);
                var c=tint*light+new Color(grain,grain,grain,0);
                c.a=1;
                pixels[y*w+x]=c;
            }
            tex.SetPixels32(pixels);tex.wrapMode=TextureWrapMode.Clamp;tex.Apply(true,true);
            return textures[key]=tex;
        }
        internal static void ReportTab(Button button,bool active)
        {
            button.style.backgroundImage=Binding(active?"tab":"inset");
            button.style.color=active?Paper:MutedInk;
            button.style.unityFontStyleAndWeight=active?FontStyle.Bold:FontStyle.Normal;
            button.style.textShadow=new TextShadow{offset=new Vector2(0,1),blurRadius=1,color=Color.black};
            Edge(button,active?Brass:FineRule,.7f,4);
            button.style.borderBottomLeftRadius=button.style.borderBottomRightRadius=0;
            button.style.borderBottomWidth=1;
            button.style.borderBottomColor=active?(Color)new Color32(55,51,43,255):BarGold;
        }
        static void MountPortrait(VisualElement portrait)
        {
            var rim=new VisualElement{pickingMode=PickingMode.Ignore};
            portrait.Add(rim);
            rim.style.position=Position.Absolute;rim.style.left=rim.style.right=rim.style.top=rim.style.bottom=0;
            rim.generateVisualContent+=ctx=>{
                var p=ctx.painter2D;
                float w=rim.contentRect.width,h=rim.contentRect.height;
                if(w<30||h<40)return;
                void Frame(float inset,float weight,Color color)
                {
                    float r=w*.46f;
                    p.strokeColor=color;p.lineWidth=weight;
                    p.BeginPath();p.MoveTo(new Vector2(inset,h-inset));
                    p.LineTo(new Vector2(inset,r));
                    p.QuadraticCurveTo(new Vector2(inset,inset),new Vector2(r,inset));
                    p.LineTo(new Vector2(w-r,inset));
                    p.QuadraticCurveTo(new Vector2(w-inset,inset),new Vector2(w-inset,r));
                    p.LineTo(new Vector2(w-inset,h-inset));p.ClosePath();p.Stroke();
                }
                Frame(3,6,new Color(0,0,0,.34f));
                Frame(2,1.7f,new Color32(127,91,47,255));Frame(1,.7f,new Color32(253,221,153,255));
                Frame(4,.5f,new Color32(246,222,160,188));
                foreach(int dir in new[]{1,-1}){
                    Vector2 Pt(float x,float y)=>new Vector2(dir==1?x:w-x,y);
                    p.fillColor=Brass;
                    for(int i=0;i<3;i++){
                        float x=5+i*3,y=11-i*3;
                        p.BeginPath();p.MoveTo(Pt(2,2));p.QuadraticCurveTo(Pt(x-2,y),Pt(x,y));
                        p.QuadraticCurveTo(Pt(x,y-3),Pt(2,2));p.Fill();
                    }
                }
            };
        }
        // Elliptical faces, milled edges and cast shadows keep the five presets legible at 4K.
        static Texture2D RateCoin(int index)
        {
            string key="rate-coin-"+index;
            if(textures.TryGetValue(key,out var stored))return stored;
            const int size=96;
            var tex=new Texture2D(size,size,TextureFormat.RGBA32,true);
            var p=new Color32[size*size];
            Color metal=index==0?new Color32(206,122,75,255):index<3?new Color32(184,200,212,255):new Color32(248,188,67,255);
            int count=new[]{1,1,2,1,3}[index];
            for(int y=0;y<size;y++)
            for(int x=0;x<size;x++){
                float u=(x-48)/40f;
                Color col=Color.clear;
                for(int i=0;i<count;i++){
                    float v=(y-48-(i-(count-1)*.5f)*15)/17f;
                    float r=Mathf.Sqrt(u*u+v*v);
                    float side=u*u+(v+.63f)*(v+.63f);
                    if(side<=1&&v<0){
                        float gleam=.52f+.36f*Mathf.Cos(6*u+1.7f)+.11f*Mathf.Sin(x*2.4f);
                        col=metal*gleam;
                        if(side>.86f)col*=.48f;
                        col.a=1;
                    }
                    if(r<=1){
                        float lit=.92f+.17f*(v-u)+.05f*Mathf.Cos(12*u-4*v);
                        col=Color.Lerp(metal,Color.white,.14f)*lit;
                        if(r>.68f&&r<.8f)col*=.74f;
                        if(r>.81f)col=Color.Lerp(metal,Color.white,.41f)*(.95f+.32f*(v-u));
                        if(r>.96f)col*=.55f;
                        col.a=1;
                    }
                }
                p[y*size+x]=col;
            }
            tex.SetPixels32(p);tex.wrapMode=TextureWrapMode.Clamp;tex.Apply(true,true);
            return textures[key]=tex;
        }
        static string ReportHeads(JToken x)
        {
            if(!((double?)x is double d))return "—";
            double a=Math.Abs(d);
            if(a>=1000)return (d/1000).ToString(a>=10000?"0.0":"0.00")+"M";
            return a>=1?d.ToString(a<10?"0.0":"0")+"k":(d*1000).ToString("0");
        }
        static string ReportMoney(JToken x)
        {
            if(!((double?)x is double d))return "—";
            double a=Math.Abs(d);
            if(a>=1000)return "£"+(d/(a>=1e6?1e6:1000)).ToString(a>=1e6?a<1e7?"0.0":"0":a<1e4?"0.0":"0")+(a>=1e6?"M":"k");
            return "£"+d.ToString(a<10?"0.00":"0");
        }
        static string ReportRate(JToken x)=> (double?)x is double d ? d==0?"0%":(d*100).ToString(Math.Abs(d)<.1?"0.0":"0")+"%":"—";
        static string ReportShare(double d)=>double.IsNaN(d)?"—":(d<0?"−":"")+(Math.Abs(d)>0&&Math.Abs(d)<.0005?"<0.1":(Math.Abs(d)*100).ToString("0.0"))+"%";
        static Label ReportCopy(VisualElement parent,string value,int size=13,bool bold=false)
        {
            var label=Inscription(parent,value,size,bold);
            label.style.marginLeft=label.style.marginRight=label.style.marginTop=label.style.marginBottom=0;
            label.style.whiteSpace=WhiteSpace.Normal;
            label.style.unityTextAlign=TextAnchor.MiddleCenter;
            label.pickingMode=PickingMode.Ignore;
            return label;
        }
        static void StyleReportPicker(DropdownField pick)
        {
            pick.style.fontSize=13;pick.style.height=32;
            pick.style.paddingTop=pick.style.paddingBottom=0;
            pick.tooltip=pick.value+"\n"+pick.tooltip;
            var input=pick.Q<VisualElement>(className:"unity-base-field__input");
            pick.style.marginTop=pick.style.marginBottom=0;
            if(input==null)return;
            input.style.marginTop=input.style.marginBottom=0;
            input.style.paddingTop=input.style.paddingBottom=0;
            input.style.paddingLeft=5;input.style.paddingRight=3;
            input.style.backgroundImage=Lacquer();
            var arrow=input.Q<VisualElement>(className:"unity-base-popup-field__arrow");
            if(arrow!=null)arrow.style.unityBackgroundImageTintColor=(Color)new Color32(244,212,153,255);
            input.Query<TextElement>().ForEach(label=>{
                label.style.marginTop=label.style.marginBottom=0;
                label.style.paddingTop=label.style.paddingBottom=0;
                label.style.marginLeft=label.style.marginRight=0;
                label.style.paddingLeft=label.style.paddingRight=0;
                label.style.flexGrow=label.style.flexShrink=1;label.style.minWidth=0;
                label.style.height=24;label.style.unityTextAlign=TextAnchor.MiddleLeft;
                label.style.fontSize=12;label.style.whiteSpace=WhiteSpace.NoWrap;
                label.style.overflow=Overflow.Hidden;label.style.textOverflow=TextOverflow.Ellipsis;
                label.tooltip=pick.tooltip;
            });
        }
        static Button ReportLink(VisualElement parent,string label,Action click)
        {
            var b=new Button(click){text=label};
            parent.Add(b);Enamel(b);
            b.style.minHeight=26;b.style.fontSize=13;
            b.style.whiteSpace=WhiteSpace.Normal;
            b.style.paddingLeft=b.style.paddingRight=3;
            b.style.marginLeft=b.style.marginRight=1;
            return b;
        }
        static VisualElement ReportLine(VisualElement parent,int height=0)
        {
            var row=WelcomeLine(parent,null);
            if(height>0)row.style.height=height;
            row.style.alignItems=Align.Center;
            return row;
        }
        static VisualElement ReportStrip(VisualElement parent,string heading,string icon)
        {
            var line=ReportLine(parent,29);
            line.style.marginTop=6;line.style.paddingLeft=6;
            line.style.backgroundImage=Lacquer();
            Art(line,icon,17,17).style.marginRight=6;
            ReportCopy(line,heading,14,true);
            return line;
        }
        // Replacing the food report should preserve sorting, folds and expanded rows.
        sealed class PopulationVisit
        {
            public readonly ListSort.State foodOrder=new ListSort.State();
            public readonly ListSort.State harvestOrder=new ListSort.State();
            public readonly ListSort.State hungerOrder=new ListSort.State();
            public readonly System.Collections.Generic.Dictionary<string,ListSort.State> purchases=new System.Collections.Generic.Dictionary<string,ListSort.State>();
            public string sort;
            public string stateSearch="";
            public bool chartDetails;
            public bool desc;
            public readonly System.Collections.Generic.HashSet<string> states=new();
            public readonly System.Collections.Generic.HashSet<string> strata=new();
            public readonly System.Collections.Generic.HashSet<string> folded=new();
        }

        void FoodScope(string country,string state=null,PopulationVisit visit=null)
        {
            ReadReport("population|"+country+"|"+state,view=>{
                Population(view,3,visit);
                Frame("population",()=>FoodScope(country,state,visit));
            });
        }

        sealed class CensusEntry
        {
            public string Profession,ProfessionName,State,StateName;
            public double Heads,Share;
            public CensusPurchases Buys;
            public double? Radicals,Loyalists,Living,Strength;
            public double? Value(string field)=>field switch{
                "radicals"=>Radicals,"loyalists"=>Loyalists,"living"=>Living,"strength"=>Strength,
                "share"=>Share,_=>Heads
            };
        }

        static string PoliticalAmount(double value)=>value==0?"0":value<.005?"<0.01":value<10?value.ToString("0.##"):
            value<1000?value.ToString("0.#"):value<1e6?(value/1000).ToString("0.#")+"k":(value/1e6).ToString("0.#")+"M";

        sealed class CensusMemory
        {
            public readonly System.Collections.Generic.HashSet<string> professions=new(),states=new(),folded=new();
            public bool allStates=true,allProfessions=true,descending=true,needs;
            public string search="",sort="population";
        }

        void CensusDirectory(JObject view)
        {
            var panel=Panel();
            var memory=ReportMemory<CensusMemory>(panel);
            var report=view["report"];
            var names=ReportStateNames(view["states"].Values<string>().ToArray());
            var entries=new System.Collections.Generic.List<CensusEntry>();
            var states=new System.Collections.Generic.Dictionary<string,string>();
            var professions=report["profList"].ToDictionary(p=>(string)p["id"],p=>(string)p["name"]);
            foreach(var state in report["rows"])
            {
                string sid=(string)state["id"];
                string name=names.TryGetValue(sid,out var local)?local:(string)state["name"];
                states.Add(sid,name);
                double people=(double)state["people"];
                foreach(var job in state["profs"])
                {
                    if(!((double?)job["heads"] is double heads&&heads>0))continue;
                    entries.Add(new CensusEntry{State=sid,StateName=name,Profession=(string)job["id"],
                        ProfessionName=(string)job["name"],Heads=heads,Share=heads/people,Buys=job.Annotation<CensusPurchases>(),
                        Radicals=(double?)job["radicals"],Loyalists=(double?)job["loyalists"],
                        Living=(double?)job["living"],Strength=(double?)job["strength"]});
                }
            }
            // Preserve All across roster changes without widening an explicit subset.
            if(memory.allStates)memory.states.Clear();
            else memory.states.IntersectWith(states.Keys);
            if(memory.allStates)memory.states.UnionWith(states.Keys);
            if(memory.allProfessions)memory.professions.Clear();
            else memory.professions.IntersectWith(professions.Keys);
            if(memory.allProfessions)memory.professions.UnionWith(professions.Keys);
            var frame=ReportLine(panel);
            frame.name="census-directory";
            frame.style.alignItems=Align.Stretch;
            frame.style.flexShrink=0;
            frame.style.backgroundImage=Binding("census");
            void Fit(GeometryChangedEvent evt)
            {
                float height=panel.contentViewport.layout.height-frame.layout.y-5;
                if(height>0&&Mathf.Abs(frame.layout.height-height)>.5f)frame.style.height=height;
            }
            panel.contentViewport.RegisterCallback<GeometryChangedEvent>(Fit);
            frame.RegisterCallback<GeometryChangedEvent>(Fit);
            frame.RegisterCallback<DetachFromPanelEvent>(_=>panel.contentViewport.UnregisterCallback<GeometryChangedEvent>(Fit));
            var left=new ScrollView(ScrollViewMode.Vertical){name="census-sidebar"};
            left.style.width=Length.Percent(22);left.style.flexShrink=0;
            left.style.borderRightWidth=1;left.style.borderRightColor=FineRule;
            left.style.backgroundImage=Binding("stratum");
            frame.Add(left);
            var right=new VisualElement{name="census-results"};
            right.style.flexGrow=right.style.flexShrink=1;right.style.flexBasis=0;
            right.style.minWidth=right.style.minHeight=0;
            frame.Add(right);

            void Activate(VisualElement target,string tip,Action action)
            {
                BarAction(target,tip,action);
                target.focusable=true;
                target.RegisterCallback<NavigationSubmitEvent>(evt=>{
                    if(evt.target!=target)return;
                    evt.StopPropagation();action();
                });
            }
            VisualElement Section(VisualElement parent,string key,string title)
            {
                var strip=ReportLine(parent,29);
                strip.name="census-fold-"+key;
                strip.style.backgroundImage=Painting("bn-directory-building-title",true);
                strip.style.paddingLeft=7;
                strip.style.borderBottomColor=FineRule;strip.style.borderBottomWidth=1;
                var glyph=Art(strip,"action-filter-chevron",16,16);
                glyph.style.marginRight=4;
                ReportCopy(strip,title,14,true).style.color=BarIvory;
                var content=new VisualElement();parent.Add(content);
                void Apply()
                {
                    bool closed=memory.folded.Contains(key);
                    glyph.style.rotate=new Rotate(Angle.Degrees(closed?-90:0));
                    content.style.display=closed?DisplayStyle.None:DisplayStyle.Flex;
                }
                Activate(strip,title,()=>{if(!memory.folded.Add(key))memory.folded.Remove(key);Apply();});
                Apply();
                return content;
            }
            var filters=Section(left,"filters","Filters");
            filters.style.paddingLeft=filters.style.paddingRight=7;
            var reset=new Button{name="census-reset",text="Reset"};filters.Add(reset);Enamel(reset);
            reset.style.height=34;
            reset.style.marginTop=reset.style.marginBottom=6;
            reset.style.backgroundImage=Painting("bn-directory-registry-footer",true);
            var tools=ReportLine(filters,32);
            var search=new TextField{name="census-search",value=memory.search};
            tools.Add(search);
            search.style.flexGrow=1;search.style.flexBasis=0;search.style.minWidth=0;
            search.style.height=28;search.style.paddingTop=search.style.paddingBottom=0;
            search.style.marginTop=search.style.marginBottom=0;
            search.textEdition.placeholder="State or profession…";
            var editor=(TextElement)search.textEdition;
            for(VisualElement box=editor;box!=null&&box!=search;box=box.parent)
            {
                box.style.paddingTop=box.style.paddingBottom=0;
                box.style.marginTop=box.style.marginBottom=0;
                box.style.height=box.style.minHeight=24;
                box.style.flexShrink=0;box.style.alignSelf=Align.Stretch;
            }
            editor.style.fontSize=13;editor.style.unityTextAlign=TextAnchor.MiddleLeft;
            search.RegisterCallback<PointerDownEvent>(evt=>{
                if(evt.button==0&&evt.target!=editor)editor.Focus();
            },TrickleDown.TrickleDown);
            var input=search.Q<VisualElement>("unity-text-input")??search;
            IndustryInset(input,new Color32(24,26,24,255));
            input.style.color=BarIvory;input.style.paddingLeft=25;
            var glass=Art(search,"action-filter-magnifier",17,17);
            glass.style.position=Position.Absolute;glass.style.left=6;
            glass.style.top=Length.Percent(50);glass.style.marginTop=-8.5f;
            var clear=ReportLink(tools,"×",()=>{search.value="";editor.Focus();});
            clear.name="census-clear";clear.tooltip="Clear search";clear.style.width=26;

            var charts=Section(right,"charts","Charts");
            var chartContent=new VisualElement();
            charts.Add(chartContent);
            var table=new VisualElement();
            right.Add(table);
            table.style.flexGrow=table.style.flexShrink=1;table.style.flexBasis=0;
            table.style.minWidth=table.style.minHeight=0;
            table.style.marginLeft=table.style.marginRight=14;
            var empty=ReportCopy(right,"No population matches the current filters",17,true);
            empty.name="census-empty";empty.style.flexGrow=1;empty.style.color=MutedInk;
            var columns=new (string field,string title,int width)[]{
                ("population","Population",11),("profession","Profession",16),("state","State",20),("share","Share of state",10),
                ("radicals","Radicals",9),("loyalists","Loyalists",9),("living","Standard of Living",12),("strength","Political Strength",13)};
            const string strengthTip="Political strength at the last political update, summed across interest groups for this profession in this state.";
            var headers=ReportLine(table,38);
            var summary=ReportLine(table,27);
            var total=ReportCopy(summary,"",14,true);
            total.style.width=Length.Percent(44);
            total.name="census-total";total.style.height=27;total.style.color=BarIvory;
            total.style.unityTextAlign=TextAnchor.MiddleLeft;total.style.paddingLeft=8;
            var toggle=ReportLink(summary,"",null);
            toggle.name="census-needs-toggle";toggle.style.width=Length.Percent(13);
            toggle.style.marginLeft=toggle.style.marginRight=toggle.style.marginTop=toggle.style.marginBottom=0;
            toggle.style.paddingTop=toggle.style.paddingBottom=0;toggle.style.height=26;
            toggle.style.whiteSpace=WhiteSpace.NoWrap;
            Label SummaryCell(int index,string tip)
            {
                var cell=ReportCopy(summary,"",13,true);
                cell.name="census-total-"+columns[index].field;
                cell.style.width=Length.Percent(columns[index].width);
                cell.style.color=BarIvory;cell.pickingMode=PickingMode.Position;cell.tooltip=tip;
                return cell;
            }
            var radicalTotal=SummaryCell(4,"Radicals in the filtered population");
            var loyalistTotal=SummaryCell(5,"Loyalists in the filtered population");
            var livingMean=SummaryCell(6,"Average standard of living weighted by the filtered population");
            var strengthTotal=SummaryCell(7,"Political strength of the filtered population at the last political update");
            const string purchaseTip="Actual weekly spending on goods. This does not measure how fully needs were met.";
            var purchaseTotal=ReportCopy(summary,"",13,true);
            purchaseTotal.name="census-total-purchases";purchaseTotal.style.width=Length.Percent(43);
            purchaseTotal.pickingMode=PickingMode.Position;purchaseTotal.tooltip=purchaseTip;
            string MoneyPaid(double? value)=>value is double cost?
                cost>0&&cost<.01?"<£0.01":"£"+cost.ToString("N2",System.Globalization.CultureInfo.InvariantCulture):"—";
            string MetricText(string field,double? metric)=>metric is double value?field switch{
                "living"=>value.ToString("0.#"),
                "strength"=>PoliticalAmount(value),
                _=>value>0&&value<.0005?"<1":ReportHeads(value)
            }:"—";
            var visible=new System.Collections.Generic.List<CensusEntry>(entries.Count);
            var list=new ListView{itemsSource=visible,fixedItemHeight=34,selectionType=SelectionType.None,name="census-table"};
            list.showAlternatingRowBackgrounds=AlternatingRowBackground.None;
            list.style.flexGrow=list.style.flexShrink=1;list.style.flexBasis=0;
            list.style.minWidth=list.style.minHeight=0;
            list.style.backgroundColor=Color.clear;
            var viewport=list.Q<ScrollView>();
            if(viewport!=null)
            {
                viewport.style.backgroundColor=Color.clear;
                viewport.contentViewport.style.backgroundColor=Color.clear;
                viewport.contentContainer.style.backgroundColor=Color.clear;
            }
            table.Add(list);
            const int leadingGoods=5;
            void MakePurchases(VisualElement row)
            {
                var purchases=ReportLine(row,32);purchases.style.width=Length.Percent(43);
                var amount=ReportCopy(purchases,"",12,true);
                amount.style.width=84;amount.style.whiteSpace=WhiteSpace.NoWrap;amount.pickingMode=PickingMode.Position;
                var bars=ReportLine(purchases,28);
                bars.style.flexGrow=1;bars.style.flexBasis=bars.style.minWidth=0;
                for(int i=0;i<leadingGoods;i++)
                {
                    var tile=new VisualElement();bars.Add(tile);
                    tile.style.backgroundImage=Binding("purchase");
                    Edge(tile,FineRule,1,3);
                    tile.style.borderTopColor=BarGold;tile.style.borderBottomColor=Color.black;
                    tile.style.flexBasis=0;tile.style.minWidth=24;tile.style.height=26;
                    tile.style.marginRight=2;tile.style.alignItems=Align.Center;
                    var icon=new Image{scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
                    icon.style.width=icon.style.height=24;tile.Add(icon);
                }
                var more=ReportCopy(bars,"",12);
                more.style.width=32;more.pickingMode=PickingMode.Position;
            }
            void BindPurchases(VisualElement purchases,CensusPurchases buys,string suffix)
            {
                purchases.name="census-purchases-"+suffix;
                var amount=(Label)purchases[0];var bars=purchases[1];
                amount.name="census-spend-"+suffix;amount.text=MoneyPaid(buys?.Total);
                int count=buys?.Count??0;
                var lines=count==0?Array.Empty<string>():new string[count];
                for(int i=0;i<count;i++)lines[i]=buys[i].Name+" · "+MoneyPaid(buys[i].Value);
                for(int i=0;i<leadingGoods;i++)
                {
                    var tile=bars[i];
                    bool present=i<count;
                    tile.style.display=present?DisplayStyle.Flex:DisplayStyle.None;
                    tile.name=present?"census-buy-"+suffix+"-"+buys[i].Good:"";
                    tile.tooltip=present?lines[i]:"";
                    tile.style.flexGrow=present?(float)(100*buys[i].Value/buys.Total):0;
                    string id=present?buys[i].Good:null;
                    ((Image)tile[0]).image=present?Painting("g-"+(id=="sulphur"?"sulfur":id)):null;
                }
                var more=(Label)bars[leadingGoods];
                more.style.display=count>leadingGoods?DisplayStyle.Flex:DisplayStyle.None;
                more.text=count>leadingGoods?"+"+(count-leadingGoods):"";
                more.tooltip=count>leadingGoods?string.Join("\n",lines,leadingGoods,count-leadingGoods):"";
                amount.tooltip=buys==null?"Weekly goods purchases unavailable.":purchaseTip+"\nWeek "+buys.Week+
                    (count==0?" · No goods purchased":"\n"+string.Join("\n",lines));
            }
            list.makeItem=()=>{
                var row=new VisualElement();
                row.style.flexDirection=FlexDirection.Row;row.style.alignItems=Align.Center;
                row.style.borderBottomWidth=.5f;row.style.borderBottomColor=FineRule;
                ReportCopy(row,"",13,true);
                var profession=ReportLine(row,32);
                var icon=new Image{scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
                icon.style.width=icon.style.height=23;icon.style.marginRight=5;profession.Add(icon);
                var job=ReportCopy(profession,"",12,true);job.style.color=BarGold;
                job.style.flexShrink=1;job.style.minWidth=0;
                var state=ReportCopy(row,"",12);
                state.style.color=BarGold;state.pickingMode=PickingMode.Position;
                for(int i=3;i<columns.Length;i++)ReportCopy(row,"",13);
                for(int i=0;i<columns.Length;i++)row[i].style.width=Length.Percent(columns[i].width);
                row[7].pickingMode=PickingMode.Position;
                Activate(profession,"Open Workforce",()=>{
                    var entry=(CensusEntry)row.userData;
                    if(session!=null)workforceVisits.GetValue(session,_=>new WorkforceVisit()).State=entry.State;
                    Open("workforce","profession:"+entry.Profession);
                });
                Activate(state,"Open state",()=>Navigate("state",((CensusEntry)row.userData).State,2));
                return row;
            };
            list.bindItem=(row,index)=>{
                var entry=visible[index];
                row.userData=entry;
                string suffix=entry.State+"-"+entry.Profession;
                row.name="census-row-"+suffix;
                row.style.backgroundImage=Binding(index%2==0?"census":"stratum");
                ((Label)row[0]).text=ReportHeads(entry.Heads);
                row[1].name="census-job-"+suffix;
                row[1].tooltip=entry.ProfessionName+" in "+entry.StateName+" · Open Workforce";
                ((Image)row[1][0]).image=Painting("pf-"+entry.Profession);
                ((Label)row[1][1]).text=entry.ProfessionName;
                row[2].name="census-location-"+suffix;
                row[2].tooltip="Open "+entry.StateName;
                ((Label)row[2]).text=entry.StateName;
                ((Label)row[3]).text=ReportShare(entry.Share);
                for(int i=4;i<columns.Length;i++)
                {
                    var cell=(Label)row[i];
                    string field=columns[i].field;
                    cell.name="census-"+field+"-"+suffix;
                    cell.text=MetricText(field,entry.Value(field));
                }
                row[7].tooltip=entry.Strength.HasValue?strengthTip:"Available after the next political update.";
                if(memory.needs&&row.childCount==columns.Length)
                {
                    for(int i=4;i<columns.Length;i++)row[i].style.display=DisplayStyle.None;
                    MakePurchases(row);
                }
                if(memory.needs)BindPurchases(row[columns.Length],entry.Buys,suffix);
                else if(row.childCount>columns.Length)
                {
                    row.RemoveAt(columns.Length);
                    for(int i=4;i<columns.Length;i++)row[i].style.display=DisplayStyle.Flex;
                }
            };
            var headingCells=new System.Collections.Generic.List<(VisualElement cell,string field,string title)>();
            void SortRows()
            {
                visible.Sort((a,b)=>{
                    int order;
                    if(memory.sort=="profession")order=string.Compare(a.ProfessionName,b.ProfessionName,StringComparison.OrdinalIgnoreCase);
                    else if(memory.sort=="state")order=string.Compare(a.StateName,b.StateName,StringComparison.OrdinalIgnoreCase);
                    else
                    {
                        var first=a.Value(memory.sort);var second=b.Value(memory.sort);
                        if(first.HasValue!=second.HasValue)return first.HasValue?-1:1;
                        order=Nullable.Compare(first,second);
                    }
                    if(order!=0)return memory.descending?-order:order;
                    order=string.CompareOrdinal(a.State,b.State);
                    return order!=0?order:string.CompareOrdinal(a.Profession,b.Profession);
                });
                foreach(var (cell,field,title) in headingCells)
                {
                    bool selected=memory.sort==field;
                    cell.style.backgroundImage=Painting(selected?"bn-directory-sort-selected":"bn-directory-sort-normal");
                    ((Label)cell[0]).text=title+(selected?memory.descending?" ▼":" ▲":"");
                }
                list.RefreshItems();
                if(visible.Count>0)list.ScrollToItem(0);
            }
            foreach(var (field,title,width) in columns)
            {
                var cell=ReportLine(headers,36);
                cell.style.width=Length.Percent(width);cell.style.justifyContent=Justify.Center;
                cell.name="census-sort-"+field;
                var heading=ReportCopy(cell,title,12,true);
                heading.style.color=BarGold;heading.style.flexShrink=1;heading.style.minWidth=0;
                headingCells.Add((cell,field,title));
                Activate(cell,field=="share"?"Occupation as a share of everyone in that state":field=="strength"?strengthTip:"Sort by "+title,()=>{
                    memory.descending=memory.sort==field?!memory.descending:field!="profession"&&field!="state";
                    memory.sort=field;
                    SortRows();
                });
            }
            var purchaseHeading=ReportCopy(headers,"Weekly goods purchases",13,true);
            purchaseHeading.name="census-purchases-heading";purchaseHeading.tooltip=purchaseTip;
            purchaseHeading.pickingMode=PickingMode.Position;purchaseHeading.style.color=BarGold;
            purchaseHeading.style.width=Length.Percent(43);purchaseHeading.style.height=36;
            purchaseHeading.style.backgroundImage=Painting("bn-directory-sort-normal");
            void ShowColumns()
            {
                toggle.text=memory.needs?"‹ Overview":"Needs ›";
                toggle.tooltip=memory.needs?"Return to population statistics":purchaseTip;
                var overview=memory.needs?DisplayStyle.None:DisplayStyle.Flex;
                for(int i=4;i<columns.Length;i++)headingCells[i].cell.style.display=overview;
                radicalTotal.style.display=loyalistTotal.style.display=livingMean.style.display=strengthTotal.style.display=overview;
                purchaseHeading.style.display=purchaseTotal.style.display=memory.needs?DisplayStyle.Flex:DisplayStyle.None;
                reset.SetEnabled(memory.needs||memory.search.Length>0||memory.professions.Count!=professions.Count||memory.states.Count!=states.Count);
            }
            toggle.clicked+=()=>{memory.needs=!memory.needs;ShowColumns();list.RefreshItems();};
            var buttons=new System.Collections.Generic.List<(Button tile,Label count,string key,bool job,double unfiltered)>();
            var choices=new System.Collections.Generic.List<(Button all,Button none,bool job)>();
            var byState=new System.Collections.Generic.Dictionary<string,double>();
            var byJob=new System.Collections.Generic.Dictionary<string,double>();
            void ToggleChoice(bool job,string key)
            {
                var selected=job?memory.professions:memory.states;
                if(selected.Count==(job?professions.Count:states.Count))selected.Clear();
                if(!selected.Add(key))selected.Remove(key);
                if(job)memory.allProfessions=selected.Count==professions.Count;
                else memory.allStates=selected.Count==states.Count;
                Refresh();
            }
            void Refresh()
            {
                visible.Clear();byJob.Clear();byState.Clear();
                string query=memory.search.Trim();
                double sum=0;
                // A missing observation invalidates only its own total.
                double? radicals=0,loyalists=0,living=0,strength=0,paid=0;
                foreach(var entry in entries)
                {
                    if(query.Length!=0&&entry.StateName.IndexOf(query,StringComparison.OrdinalIgnoreCase)<0&&
                        entry.ProfessionName.IndexOf(query,StringComparison.OrdinalIgnoreCase)<0)continue;
                    bool job=memory.professions.Contains(entry.Profession),place=memory.states.Contains(entry.State);
                    if(job)
                    {
                        byState.TryGetValue(entry.State,out double previous);
                        byState[entry.State]=previous+entry.Heads;
                    }
                    if(place)
                    {
                        byJob.TryGetValue(entry.Profession,out double previous);
                        byJob[entry.Profession]=previous+entry.Heads;
                    }
                    if(!job||!place)continue;
                    visible.Add(entry);sum+=entry.Heads;
                    radicals+=entry.Radicals;loyalists+=entry.Loyalists;
                    living+=entry.Heads*entry.Living;strength+=entry.Strength;
                    paid+=entry.Buys?.Total;
                }
                foreach(var (tile,count,key,job,unfiltered) in buttons)
                {
                    bool selected=(job?memory.professions:memory.states).Contains(key);
                    (job?byJob:byState).TryGetValue(key,out double value);
                    bool showTotal=!job&&value==0;
                    count.text=ReportHeads(showTotal?unfiltered:value);
                    tile.style.opacity=value<=0?.35f:selected?1:.58f;
                    Edge(tile,selected?Brass:FineRule,1,2);
                    tile.tooltip=(job?professions:states)[key]+(showTotal?" · No matches · Total population: ":" · ")
                        +count.text+(selected?" · Selected":" · Add to filter");
                }
                foreach(var (all,none,job) in choices)
                {
                    int n=(job?memory.professions:memory.states).Count;
                    Edge(all,n==(job?professions.Count:states.Count)?Brass:FineRule,1,2);
                    Edge(none,n==0?Brass:FineRule,1,2);
                }
                clear.SetEnabled(memory.search.Length>0);
                ShowColumns();
                purchaseTotal.text=MoneyPaid(sum>0?paid:null);
                empty.style.display=visible.Count==0?DisplayStyle.Flex:DisplayStyle.None;
                table.style.display=visible.Count==0?DisplayStyle.None:DisplayStyle.Flex;
                total.text=ReportHeads(sum)+" people · "+visible.Count+(visible.Count==1?" entry":" entries");
                radicalTotal.text=MetricText("radicals",sum>0?radicals:null);
                loyalistTotal.text=MetricText("loyalists",sum>0?loyalists:null);
                livingMean.text=MetricText("living",sum>0?living/sum:null);
                strengthTotal.text=MetricText("strength",sum>0?strength:null);
                chartContent.Clear();
                CensusCharts(chartContent,visible,strength,id=>ToggleChoice(true,id),id=>ToggleChoice(false,id));
                SortRows();
            }
            void Grid(bool job)
            {
                string field=job?"profession":"state";
                var group=Section(filters,field,job?"Profession":"State");
                var actions=ReportLine(group,30);
                var options=job?professions:states;
                var selected=job?memory.professions:memory.states;
                void SelectAll(bool include)
                {
                    if(job)memory.allProfessions=include;else memory.allStates=include;
                    if(include)selected.UnionWith(options.Keys);else selected.Clear();
                    Refresh();
                }
                var all=ReportLink(actions,"All",()=>SelectAll(true));
                var none=ReportLink(actions,"None",()=>SelectAll(false));
                all.name="census-"+field+"-all";none.name="census-"+field+"-none";
                all.style.flexGrow=none.style.flexGrow=1;all.style.flexBasis=none.style.flexBasis=0;
                choices.Add((all,none,job));
                var grid=ReportLine(group);grid.style.flexWrap=Wrap.Wrap;
                if(!job)grid.style.alignItems=Align.Stretch;
                var totals=entries.GroupBy(e=>job?e.Profession:e.State).ToDictionary(g=>g.Key,g=>g.Sum(e=>e.Heads));
                foreach(string key in options.Keys.OrderByDescending(k=>totals.TryGetValue(k,out var n)?n:0))
                {
                    var slot=new VisualElement();
                    grid.Add(slot);slot.style.width=Length.Percent(job?14.28f:50);
                    slot.style.minWidth=0;slot.style.flexShrink=0;
                    var tile=ReportLink(slot,"",()=>ToggleChoice(job,key));
                    tile.name="census-"+field+"-"+key;
                    tile.AddToClassList("census-filter-tile");
                    if(job)tile.style.height=51;
                    else
                    {
                        tile.style.height=StyleKeyword.Auto;tile.style.flexGrow=1;
                        tile.style.paddingTop=tile.style.paddingBottom=0;
                    }
                    tile.style.paddingLeft=tile.style.paddingRight=job?0:3;
                    tile.style.marginTop=tile.style.marginBottom=1;
                    tile.style.flexDirection=job?FlexDirection.Column:FlexDirection.Row;
                    tile.style.alignItems=Align.Center;tile.style.justifyContent=Justify.Center;
                    if(job)Art(tile,"pf-"+key,28,28);
                    else
                    {
                        var caption=ReportCopy(tile,options[key],11);
                        caption.style.paddingTop=caption.style.paddingBottom=0;
                        caption.style.flexGrow=caption.style.flexShrink=1;caption.style.minWidth=0;
                        caption.style.unityTextAlign=TextAnchor.MiddleLeft;
                    }
                    var count=ReportCopy(tile,"",job?10:11,true);
                    count.style.whiteSpace=WhiteSpace.NoWrap;count.style.color=BarIvory;
                    if(!job)
                    {
                        count.style.paddingTop=count.style.paddingBottom=0;
                        count.style.flexShrink=0;count.style.marginLeft=4;
                    }
                    totals.TryGetValue(key,out var unfiltered);
                    buttons.Add((tile,count,key,job,unfiltered));
                }
            }
            Grid(true);Grid(false);
            reset.clicked+=()=>{
                memory.needs=false;
                memory.search="";
                search.SetValueWithoutNotify("");
                memory.allProfessions=memory.allStates=true;
                memory.professions.UnionWith(professions.Keys);
                memory.states.UnionWith(states.Keys);
                Refresh();
            };
            search.RegisterValueChangedCallback(evt=>{memory.search=evt.newValue;Refresh();});
            Refresh();
        }

        void Population(JObject view,int tab=0,PopulationVisit visit=null)
        {
            var panel=Panel();
            var report=view["report"];
            var totals=report["totals"];
            var food=report["food"];
            var ids=view["states"].Values<string>().ToArray();
            var labelsByState=ReportStateNames(ids);
            string expanded=(string)view["selectedState"];
            visit??=new PopulationVisit();
            var folded=visit.folded;
            if(refreshVisit?.content?.userData is ValueTuple<int,PopulationVisit> prior)
            {
                tab=prior.Item1;visit=prior.Item2;folded=visit.folded;
            }
            else if(expanded=="famine"||expanded=="food")tab=3;
            else if(expanded=="charts")tab=1;
            else if(expanded=="states"||expanded!=null&&ids.Contains(expanded))
            {
                tab=2;
                folded.Remove("Your states");
                if(expanded!="states")visit.states.Add(expanded);
            }
            void Submit(VisualElement target,Action action)
            {
                target.focusable=true;
                target.RegisterCallback<NavigationSubmitEvent>(e=>{
                    if(e.target!=target)return;
                    e.StopPropagation();
                    action();
                });
            }
            string N(JToken x,string format="N1",double scale=1) => (double?)x is double d ? (d*scale).ToString(format) : "—";
            bool Fold(VisualElement parent,string heading,string icon,string sub="")
            {
                var row=ReportStrip(parent,(folded.Contains(heading)?"›  ":"▼  ")+heading,icon);
                if(tab==1)row.Q<Label>().style.color=(Color)new Color32(239,192,137,255);
                var note=ReportCopy(row,sub,11);
                note.style.flexGrow=1;note.style.unityTextAlign=TextAnchor.MiddleRight;
                note.style.marginRight=6;
                row.AddToClassList(CampaignScreen.PressSurface);
                row.RegisterCallback<ClickEvent>(_=>{if(!folded.Add(heading))folded.Remove(heading);Draw();});
                return !folded.Contains(heading);
            }
            var tabs=ReportLine(panel,32);
            var banner=ReportLine(panel);
            banner.style.flexWrap=Wrap.Wrap;
            banner.style.backgroundImage=Binding("summary");
            banner.style.marginBottom=5;
            Edge(banner,FineRule,1,3);
            void Metric(string icon,string title,string value,string tip,int warning=0)
            {
                var cell=ReportLine(banner,36);
                cell.style.width=Length.Percent(49);
                cell.style.paddingLeft=10;cell.style.paddingRight=8;
                cell.style.borderBottomWidth=.5f;cell.style.borderBottomColor=FineRule;
                if(banner.childCount%2==1){cell.style.borderRightWidth=1;cell.style.borderRightColor=FineRule;}
                cell.tooltip=tip;
                Art(cell,icon,22,22).style.marginRight=5;
                var key=ReportCopy(cell,title,14);
                key.style.color=MutedInk;key.style.flexGrow=1;key.style.unityTextAlign=TextAnchor.MiddleLeft;
                if(warning!=0)Art(cell,warning==2?"ui-ic-warning":"ui-ic-timer",14,14);
                var number=ReportCopy(cell,value,16,true);
                if(warning!=0)number.style.color=warning==2?BarRed:BarGold;
            }
            int famines=(int)food["ownFamine"];
            Metric("ui-ic-people","Population",ReportHeads(totals["people"]),"Everyone living in your states");
            Metric("ui-ic-level",(string)report["standard"],"("+N(report["living"])+")","Standard of living, weighted by population");
            Metric("ui-ic-worker","Jobless",ReportHeads(totals["jobless"]),"People without work. People working family plots count as working.");
            Metric("g-"+report["staple"],famines==0?"Fed":"Fed, "+famines+" in famine",ReportRate(totals["fed"]),
                "Share of food needs met, averaged over your people",
                famines>0||(double?)totals["fed"]<.8?2:(double?)totals["fed"]<.95?1:0);
            Metric("ui-ic-book","Literacy",ReportRate(totals["lit"]),"Share of people who can read");
            Metric("ui-rail-building","In cities",ReportRate(totals["city"]),"Share of people living in cities");
            var response=Text(panel,"",14,true);
            response.style.display=DisplayStyle.None;
            var body=new VisualElement();panel.Add(body);body.style.marginTop=7;
            var reliefLinks=new System.Collections.Generic.List<(Button button,string label,string tip,string kind,JObject args)>();
            bool PendingRelief(string kind,JObject args)
            {
                var orders=session.PendingOrders;
                for(int i=orders.Count-1;i>=0;i--)
                {
                    var order=orders[i];
                    if((string)order["nation"]!=(string)view["nation"]||(string)order["kind"]!=kind||
                       !(order["args"] is JObject prior))continue;
                    if(kind=="quarantine")return (bool?)prior["on"]==(bool?)args["on"];
                    // Indexed cancellations target published overrides, not queued guarantees.
                    if(prior["cancel"]!=null)continue;
                    if((string)prior["kind"]=="guarantee"&&(string)prior["state"]==(string)args["state"]&&
                       (string)prior["good"]==(string)args["good"])
                        return ((int?)prior["weeks"]??26)==((int?)args["weeks"]??26);
                }
                return false;
            }
            void RefreshRelief()
            {
                Button focused=null;
                bool reversing=false;
                foreach(var (button,label,tip,kind,args) in reliefLinks)
                {
                    bool queued=PendingRelief(kind,args);
                    if(queued&&button.panel?.focusController?.focusedElement==button)
                    {focused=button;reversing=kind=="quarantine";}
                    button.text=queued?label+" · Queued":label;
                    button.tooltip=queued?label+" queued for settlement.":tip;
                    button.SetEnabled(!queued);
                }
                if(focused==null)return;
                // Keep keyboard focus in this row when its submitted control becomes disabled.
                if(reversing)foreach(var link in reliefLinks)
                    if(link.button.parent==focused.parent&&link.kind=="quarantine"&&link.button.enabledInHierarchy)
                    {link.button.Focus();return;}
                focused.parent.focusable=true;
                focused.parent.tabIndex=-1;
                focused.parent.Focus();
            }
            void Order(string kind,JObject args,string notice)
            {
                bool tracked=kind=="quarantine"||kind=="override"&&(string)args["kind"]=="guarantee";
                if(tracked&&PendingRelief(kind,args)){RefreshRelief();return;}
                try{
                    session.Issue(new JObject{["kind"]=kind,["nation"]=view["nation"],["args"]=args});
                    if(tracked){RefreshRelief();return;}
                    if(kind=="override"&&args["cancel"]!=null)RefreshRelief();
                    response.style.display=DisplayStyle.Flex;
                    response.text=notice+" queued for settlement.";
                    panel.scrollOffset=Vector2.zero;
                }catch(Exception e){response.style.display=DisplayStyle.Flex;response.text=e.Message;}
            }
            void Relief(VisualElement parent,string id)
            {
                if(!ids.Contains(id))return;
                void Link(string label,string kind,JObject args,string tip=null)
                {
                    var button=ReportLink(parent,label,()=>Order(kind,args,label));
                    reliefLinks.Add((button,label,tip,kind,args));
                }
                if((double?)report["rows"].First(x=>(string)x["id"]==id)["famine"]["share"]>0 && (string)report["staple"]!=null)
                    Link("Guarantee "+report["staple"],"override",new JObject{["kind"]="guarantee",["state"]=id,["good"]=report["staple"]});
                Link("Quarantine ports","quarantine",new JObject{["on"]=true},"Close all your ports to sick arrivals");
                Link("Lift quarantine","quarantine",new JObject{["on"]=false});
                ReportLink(parent,"Build tenements",()=>Plan("tenements"));
                ReportLink(parent,"Health System",()=>Open("laws","institutions")).tooltip="The Health System institution lowers deaths in every state";
            }
            var foodOrder=new ListSort(visit.foodOrder);
            var harvestOrder=new ListSort(visit.harvestOrder);
            var hungerOrder=new ListSort(visit.hungerOrder);
            var purchases=new System.Collections.Generic.Dictionary<string,ListSort>();
            // Keep the action outside the scrolling content while retaining the visit's ScrollView.
            var footer=new VisualElement();
            panel.hierarchy.Add(footer);
            footer.style.flexShrink=0;
            void ShowCensus()
            {
                folded.Remove("Your states");
                tab=2;
                Draw();
                panel.scrollOffset=Vector2.zero;
            }
            var census=ReportLink(footer,"Census Data",()=>Open("census"));
            census.style.height=43;census.style.fontSize=18;
            census.style.marginLeft=census.style.marginRight=0;
            var footerArt=Painting("bn-directory-registry-footer",true);
            if(footerArt!=null)census.style.backgroundImage=footerArt;
            Edge(census,Brass,.7f,3);
            void Overview()
            {
                var strata=report["strata"] as JArray;
                if(strata==null){Text(body,"People by profession: not yet");return;}
                var opened=visit.strata;
                var taxRows=new[]{("income","Income Taxes"),("head","Poll Taxes"),("land","Land Taxes"),("duty","Consumption Taxes")};
                int taxHeight=strata.Select(g=>taxRows.Sum(t=>
                    ((double?)g["books"]?["tax"]?[t.Item1]??0)>0?(t.Item1=="duty"?32:19):0)).DefaultIfEmpty().Max();
                bool tallCaptions=strata.Any(g=>((string)g["standard"]??"").Length+N(g["living"]).Length+3>=18);
                var cards=ReportLine(body);
                cards.style.alignItems=Align.Stretch;
                foreach(var group in strata)
                {
                    string id=(string)group["id"];
                    var card=new VisualElement();
                    cards.Add(card);
                    card.style.flexGrow=1;card.style.flexBasis=0;card.style.minWidth=0;
                    card.style.paddingLeft=card.style.paddingRight=4;
                    card.style.paddingBottom=7;
                    card.style.marginRight=3;
                    card.style.backgroundImage=Binding("stratum");
                    Edge(card,opened.Contains(id)?BarGold:Brass,.8f,4);
                    card.style.borderTopColor=Brass;
                    card.focusable=true;
                    string professions=string.Join(", ",group["profs"].Select(p=>(string)p["name"]));
                    card.tooltip=group["name"]+" strata · "+(professions.Length==0?"nobody yet":professions)
                        +"\nClick to "+(opened.Contains(id)?"hide":"see")+" each profession.";
                    void Toggle(){if(!opened.Add(id))opened.Remove(id);Draw();}
                    card.AddToClassList(CampaignScreen.PressSurface);
                    card.RegisterCallback<ClickEvent>(e=>{
                        for(var target=e.target as VisualElement;target!=null&&target!=card;target=target.parent)
                            if(target is Button||target.ClassListContains("tax-link"))return;
                        Toggle();
                    });
                    card.RegisterCallback<NavigationSubmitEvent>(e=>{if(e.target==card)Toggle();});
                    var line=ReportLine(card,30);line.style.justifyContent=Justify.Center;
                    Art(line,"ui-ic-strata-"+id,19,19);
                    ReportCopy(line," "+group["name"]+" Strata",13,true).style.color=(Color)new Color32(244,183,124,255);
                    var count=ReportCopy(card,ReportHeads(group["people"]),21,true);
                    count.style.height=29;
                    count.style.unityFontDefinition=FontDefinition.FromFont(displayFace);
                    count.style.color=opened.Contains(id)?BarGold:BarIvory;
                    var portrait=new VisualElement();
                    card.Add(portrait);portrait.style.height=152;portrait.style.overflow=Overflow.Hidden;
                    var face=Art(portrait,id=="lower"?"pt-grange":id=="middle"?"pt-reform_clubs":"pt-squires",125,152);
                    face.style.width=Length.Percent(100);
                    face.scaleMode=ScaleMode.ScaleAndCrop;
                    portrait.style.borderTopLeftRadius=portrait.style.borderTopRightRadius=56;
                    var living=ReportLine(portrait,tallCaptions?42:30);living.style.position=Position.Absolute;
                    living.style.bottom=living.style.left=living.style.right=0;
                    living.style.backgroundColor=new Color(.12f,.125f,.11f,.84f);
                    living.style.justifyContent=Justify.Center;
                    living.tooltip="Standard of living, 0 to 99, weighted by people. Food needs met "+ReportRate(group["fed"]);
                    Art(living,"ui-ic-level",15,15);
                    string caption=group["standard"]+" ("+N(group["living"])+")";
                    bool stacked=caption.Length>=18;
                    if(stacked)
                    {
                        caption=group["standard"]+"\n("+N(group["living"])+")";
                    }
                    var standard=ReportCopy(living,stacked?caption:" "+caption,12);
                    standard.style.flexShrink=1;standard.style.minWidth=0;
                    living.style.paddingLeft=living.style.paddingRight=5;
                    MountPortrait(portrait);
                    if(!(group["books"] is JObject books))
                    {
                        // The census exists before the first household ledger closes.
                        // Show measured headcounts without inventing spending shares.
                        var note=ReportCopy(card,"Income and spending after week 1",12);
                        note.style.height=40;note.style.color=MutedInk;
                        var heading=ReportCopy(card,"Professions",13,true);
                        heading.style.backgroundImage=Binding("row");
                        heading.style.height=24;heading.style.marginBottom=2;
                        foreach(var profession in group["profs"])
                        {
                            string key=(string)profession["id"];
                            var entry=ReportLink(card,"",()=>Open("workforce","profession:"+key));
                            entry.name="population-profession-"+key;
                            entry.style.backgroundImage=Binding("purchase");
                            entry.style.flexDirection=FlexDirection.Row;
                            entry.style.height=34;entry.style.marginBottom=1;
                            entry.style.alignItems=Align.Center;
                            var name=ReportCopy(entry,(string)profession["name"],11,true);
                            name.style.unityTextAlign=TextAnchor.MiddleLeft;
                            name.style.flexGrow=1;name.style.flexBasis=0;
                            ReportCopy(entry,ReportHeads(profession["heads"]),12,true).style.color=BarIvory;
                            entry.tooltip=profession["name"]+" · "+ReportHeads(profession["heads"])+" people · Open Workforce";
                        }
                        if(!group["profs"].Any())ReportCopy(card,"Nobody",12);
                        continue;
                    }
                    var income=ReportLine(card,37);income.style.justifyContent=Justify.Center;
                    income.style.borderBottomColor=FineRule;income.style.borderBottomWidth=.7f;income.style.marginBottom=6;
                    Art(income,"ui-ic-coin",20,20);
                    ReportCopy(income,ReportMoney(books["income"]),15,true);
                    ReportCopy(income," Income",13);
                    double amount=(double)books["income"],tax=0;
                    double people=(double)group["people"]*1000;
                    income.tooltip="Weekly income of the whole stratum · "+(people>0?ReportMoney(amount*52/people)+" per person a year":"nobody")
                        +"\n"+(id=="upper"?"Plot dues and the owners’ draw on building profits":"Wages, plot sales and subsistence income");
                    var taxes=new VisualElement();card.Add(taxes);taxes.style.minHeight=Math.Max(46,taxHeight);taxes.AddToClassList("tax-link");
                    taxes.AddToClassList(CampaignScreen.PressSurface);
                    taxes.RegisterCallback<ClickEvent>(e=>{e.StopPropagation();Open("budget");});
                    Submit(taxes,()=>Open("budget"));
                    taxes.tooltip="Taxes paid this week as a share of income. Open the budget to change them.";
                    foreach(var (key,name) in taxRows)
                    {
                        double paid=(double?)books["tax"][key]??0;
                        if(paid<=0)continue;
                        tax+=paid;
                        var row=ReportLine(taxes);row.style.minHeight=key=="duty"?32:19;
                        var t=ReportCopy(row,name,12);t.style.color=(Color)new Color32(244,164,135,255);t.style.flexGrow=1;t.style.flexShrink=1;t.style.unityTextAlign=TextAnchor.MiddleLeft;
                        ReportCopy(row,ReportShare(amount>0?paid/amount:double.NaN),12,true).style.color=BarIvory;
                    }
                    if(tax==0)ReportCopy(taxes,"No Taxes",13).style.color=MutedInk;
                    double spend=(double)books["spend"];
                    if(session.DisplayDay.Week==0&&spend==0&&!books["goods"].Any())
                    {
                        var notice=ReportCopy(card,"Spending reported after week 1",12);
                        notice.style.marginTop=5;notice.style.color=MutedInk;
                        continue;
                    }
                    double excess=amount>0?(amount-spend-tax)/amount:double.NaN;
                    var needs=ReportCopy(card,ReportShare(amount>0?spend/amount:double.NaN)+" Needs",13);
                    needs.style.marginTop=5;needs.style.minHeight=17;needs.style.color=BarIvory;
                    var extra=ReportCopy(card,(excess>=0?"+":"")+ReportShare(excess)+" Excess",13);
                    needs.pickingMode=extra.pickingMode=PickingMode.Position;
                    needs.tooltip=extra.tooltip="Needs are the share of income spent on goods and services. Excess is what remains after spending and taxes. A deficit draws on savings.";
                    extra.style.color=double.IsNaN(excess)?MutedInk:excess<0?BarRed:BarGreen;
                    extra.style.minHeight=17;extra.style.marginBottom=5;
                    if(!books["goods"].Any())ReportCopy(card,"Bought nothing this week");
                    if(!purchases.TryGetValue(id,out var purchaseOrder)){
                        if(!visit.purchases.TryGetValue(id,out var choice))visit.purchases[id]=choice=new ListSort.State();
                        purchases[id]=purchaseOrder=new ListSort(choice);
                    }
                    if(books["goods"].Count()>1)purchaseOrder.Strip(card,Draw,("name","Good",false),("px","Price",true),("cost","Cost",true));
                    foreach(var item in purchaseOrder.Apply(books["goods"], (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN))
                    {
                        string key=(string)item["id"];
                        bool good=(string)item["kind"]=="good";
                        var purchase=good?(VisualElement)ReportLink(card,"",()=>Navigate("good",key)):ReportLine(card);
                        purchase.style.flexDirection=FlexDirection.Row;
                        purchase.style.alignItems=Align.Center;
                        purchase.style.minHeight=purchase.style.height=22.5f;
                        purchase.style.paddingTop=purchase.style.paddingBottom=0;
                        purchase.style.marginTop=0;
                        purchase.style.marginBottom=1;
                        purchase.style.backgroundImage=Binding("purchase");
                        Edge(purchase,new Color32(14,17,21,235),.75f,3);
                        purchase.style.borderTopWidth=.6f;purchase.style.borderTopColor=FineRule;
                        purchase.style.paddingLeft=purchase.style.paddingRight=2;
                        GoodsPicture(purchase,key,18,!good);
                        double? price=(double?)item["px"];
                        double diff=Math.Floor(((price??1)-1)*100+.5);
                        var change=ReportCopy(purchase,!price.HasValue?"—":diff==0?"±0%":diff.ToString("+0;-0")+"%",12,true);
                        change.style.color=diff>0?(Color)new Color32(255,165,109,255):diff<0?(Color)new Color32(128,203,215,255):Paper;
                        change.style.unityTextAlign=TextAnchor.MiddleLeft;
                        change.style.flexGrow=1;
                        var share=ReportShare(amount>0?(double)item["cost"]/amount:double.NaN);
                        var shareLabel=ReportCopy(purchase,share,11,true);
                        shareLabel.style.unityTextAlign=TextAnchor.MiddleRight;
                        shareLabel.style.marginRight=3;shareLabel.style.color=BarIvory;
                        string basis=!price.HasValue?"No price this week":diff==0?"At its base price":
                            Math.Abs(diff)+"% "+(diff>0?"above":"below")+" its base price where your people buy it";
                        purchase.tooltip=item["name"]+" · "+ReportMoney(item["cost"])+" a week, "+(amount>0?share+" of income":"no income")
                            +"\n"+basis+"\n"+(good?"Open its market, trade and makers":"Service");
                    }
                }
                foreach(var group in strata.Where(x=>opened.Contains((string)x["id"])))
                {
                    var heading=ReportStrip(body,(string)group["name"],"ui-ic-"+group["icon"]);
                    if(!group["profs"].Any())ReportCopy(body,"Nobody");
                    else ReportCopy(heading,"  ·  Average weekly wages across all states",12);
                    foreach(var p in group["profs"])
                    {
                        var row=ReportLine(body,28);
                        ReportLink(row,(string)p["name"],()=>Open("workforce","profession:"+p["id"])).style.flexGrow=1;
                        ReportCopy(row,ReportHeads(p["heads"])).style.width=100;
                        ReportCopy(row,ReportMoney(p["wage"])).style.width=100;
                    }
                }
            }
            void Charts()
            {
                var nat=report["nat"] as JObject;
                bool empty=nat==null||((double?)nat["births"]==0&&(double?)nat["deaths"]==0);
                string period=nat==null?"Unavailable":empty?"Monthly report":"per 1,000 a year";
                if(Fold(body,"Births and deaths","ui-population",period))
                {
                    var metrics=ReportLine(body);metrics.style.flexWrap=Wrap.Wrap;
                    string hint=nat==null?"No population report is available.":empty?"Births, deaths and migration are reported at the end of each month.":$"Births {N(nat["births"])}‰, deaths {N(nat["deaths"])}‰, net movement {N(nat["net"],"+0.0;-0.0;0.0")}‰ per 1,000 people a year. Movement includes other states and overseas.";
                    if(nat?["ages"] is JArray ages&&ages.Count==3)
                        hint+=$"\nAges   {ReportRate(ages[0])} children, {ReportRate(ages[1])} working, {ReportRate(ages[2])} old.";
                    if((double?)nat?["slum"] is double slum)hint+=$"\nIn slums   {ReportRate(slum)} of city people.";
                    foreach(var (key,title,ic) in new[]{("natural","Growth","people"),("births","Births","people"),("deaths","Deaths","cross"),("net","Movement","migration")})
                    {
                        var cell=ReportLine(metrics,25);cell.style.width=Length.Percent(50);
                        Art(cell,"ui-ic-"+ic,15,15);
                        ReportCopy(cell,title).style.flexGrow=1;
                        cell.style.backgroundImage=Binding("summary");
                        cell.style.paddingLeft=cell.style.paddingRight=5;
                        cell.tooltip=hint;
                        var value=ReportCopy(cell,empty?"—":N(nat[key],key=="natural"||key=="net"?"+0.0;-0.0;0.0":"0.0")+"‰",13,true);
                        if(!empty&&key=="natural"){
                            bool loss=(double)nat[key]<0;
                            value.text=(loss?"▼ ":"▲ ")+value.text;
                            value.style.color=loss?BarRed:BarGreen;
                        }
                    }
                }
                bool canExpand=false;
                ReportStrip(body,"Profession","ui-ic-worker");
                var pair=ReportLine(body);
                var stateChart=new VisualElement();
                var paletteIndex=visit.chartDetails?report["profList"].ToDictionary(p=>(string)p["id"],p=>(int)p["p"]):null;
                pair.style.alignItems=Align.FlexStart;
                pair.style.justifyContent=Justify.SpaceBetween;
                foreach(var (field,title,icon) in new[]{("byProfession","Population","ui-ic-people"),
                    ("byStrength","Political Strength","ui-nav-laws"),("byState","States","ui-nav-state")})
                {
                    bool political=field=="byStrength",jobs=field!="byState";
                    var column=jobs?new VisualElement():stateChart;
                    column.name="population-"+field;
                    column.style.width=Length.Percent(jobs?49:100);
                    column.style.backgroundColor=(Color)new Color32(38,38,35,220);
                    Edge(column,new Color32(99,86,65,255),1,4);
                    column.style.borderTopColor=(Color)new Color32(22,21,19,255);
                    column.style.borderBottomColor=(Color)new Color32(149,122,80,255);
                    column.style.paddingBottom=3;
                    if(jobs)pair.Add(column);
                    if(!Fold(column,title,icon))continue;
                    if(political&&report[field] is not JArray)
                    {
                        ReportCopy(column,"Available after the next political update.");
                        continue;
                    }
                    double size=report[field].Sum(x=>(double)x["value"]);
                    if(size<=0){ReportCopy(column,political?"Political Strength · 0":title+" · nothing to show");continue;}
                    // The frame extends 5.5% beyond each edge. Keep both painted layers behind the live tiles.
                    var surround=new VisualElement{pickingMode=PickingMode.Ignore};
                    column.Add(surround);
                    bool expandedJobs=jobs&&visit.chartDetails;
                    int side=expandedJobs?106:172;
                    surround.style.width=surround.style.height=side;surround.style.maxWidth=Length.Percent(90);
                    surround.style.alignSelf=Align.Center;surround.style.marginTop=15;surround.style.marginBottom=14;
                    FrameMarketChart(surround,true);
                    var chart=new VisualElement();surround.Add(chart);
                    chart.style.width=chart.style.height=side;chart.style.maxWidth=Length.Percent(100);
                    chart.style.backgroundColor=(Color)new Color32(21,24,25,255);
                    chart.style.overflow=Overflow.Hidden;
                    Edge(chart,new Color32(112,87,58,255),1,5);
                    chart.style.borderBottomColor=(Color)new Color32(171,139,89,255);
                    bool grouped=report[field].Any(x=>x["id"]==null);
                    canExpand|=grouped;
                    if(visit.chartDetails)
                    {
                        var groups=new System.Collections.Generic.Dictionary<string,(string label,double heads)>(StringComparer.Ordinal);
                        foreach(var row in report[political?"strengthRows":"rows"])
                        {
                            if(political)
                            {
                                groups[(string)row["id"]]=((string)row["label"],(double)row["value"]);
                                continue;
                            }
                            if(!jobs)
                            {
                                double people=(double)row["people"];
                                if(people>0&&!double.IsInfinity(people))groups[(string)row["id"]]=((string)row["name"],people);
                                continue;
                            }
                            foreach(var job in row["profs"])
                            {
                                double heads=(double)job["heads"];
                                if(!(heads>0)||double.IsInfinity(heads))continue;
                                string key=(string)job["id"];
                                groups.TryGetValue(key,out var priorGroup);
                                groups[key]=((string)job["name"],priorGroup.heads+heads);
                            }
                        }
                        var named=new System.Collections.Generic.HashSet<string>(report[field].Select(x=>(string)x["id"]));
                        PopulationTreemap(chart,"population-tile-"+field+"-",jobs,groups,(_,id,label,heads,tile,keyboardTile)=>
                            Legend(id,label,heads,tile,!named.Contains(id),keyboardTile));
                        continue;
                    }
                    foreach(var r in report[field].OrderBy(x=>x["id"]==null))
                    {
                        string id=(string)r["id"];
                        var tile=new VisualElement();chart.Add(tile);
                        tile.style.position=Position.Absolute;
                        tile.style.left=Length.Percent((float)r["x"]/4);
                        tile.style.top=(float)r["y"];
                        tile.style.width=Length.Percent(Math.Max(0,(float)r["w"]-1.5f)/4);
                        tile.style.height=Math.Max(0,(float)r["h"]-1.5f);
                        ColorUtility.TryParseHtmlString((string)r["color"],out var tint);
                        // Keep the treemap colours recognizable under a shallow, illuminated bevel.
                        tile.style.backgroundColor=Color.Lerp(tint,new Color32(22,28,37,255),.35f);
                        tile.style.overflow=Overflow.Hidden;
                        tile.style.borderTopWidth=tile.style.borderLeftWidth=.7f;
                        tile.style.borderTopColor=tile.style.borderLeftColor=new Color(1,.96f,.85f,.25f);
                        tile.style.borderBottomWidth=tile.style.borderRightWidth=.8f;
                        tile.style.borderBottomColor=tile.style.borderRightColor=new Color(0,0,0,.42f);
                        Legend(id,(string)r["label"],(double)r["value"],tile);
                    }
                    void Inspect(string id)
                    {
                        if(jobs){Open("workforce",id==null?null:"profession:"+id);return;}
                        if(id!=null){Navigate("state",id);return;}
                        ShowCensus();
                    }
                    void Legend(string id,string caption,double value,VisualElement tile,bool detail=false,bool keyboardTile=false)
                    {
                        double ratio=value/size;
                        bool tiny=ratio>0&&ratio<.0005;
                        var share=tiny?"<0.1%":ReportRate(ratio);
                        if(jobs&&id!=null&&paletteIndex!=null&&paletteIndex.TryGetValue(id,out int index)&&
                           report["palette"] is JArray palette&&index>=0&&index<palette.Count&&
                           ColorUtility.TryParseHtmlString((string)palette[index],out var professionTint))
                            tile.style.backgroundColor=Color.Lerp(professionTint,new Color32(22,28,37,255),.35f);
                        if(field=="byState"&&id!=null&&labelsByState.TryGetValue(id,out string local))caption=local;
                        string tip=political?caption+" · "+PoliticalAmount(value)+" political strength · "+share+" of "+PoliticalAmount(size)+
                            "\nAt the last political update, summed across all interest groups.":
                            caption+" · "+ReportHeads(value)+" · "+share+" of "+ReportHeads(size);
                        void SelectEntry()=>Inspect(id);
                        BarAction(tile,tip,SelectEntry);
                        if(keyboardTile)Submit(tile,SelectEntry);
                        var legend=ReportLine(column);
                        if(detail)legend.AddToClassList("population-chart-detail");
                        legend.name="population-chart-"+field+"-"+(id??"aggregate");
                        legend.style.height=legend.style.minHeight=19;legend.style.marginBottom=1;
                        if(!expandedJobs)legend.style.backgroundImage=Binding("stratum");
                        legend.style.paddingLeft=legend.style.paddingRight=3;
                        var swatch=new VisualElement();legend.Add(swatch);
                        swatch.style.width=swatch.style.height=expandedJobs?14:10;swatch.style.backgroundColor=tile.style.backgroundColor;
                        swatch.style.marginRight=4;Edge(swatch,FineRule,.6f,2);
                        if(jobs&&id!=null&&Painting("pf-"+id)!=null)
                            Art(legend,"pf-"+id,14,14).style.marginRight=2;
                        var label=ReportCopy(legend,caption,expandedJobs?13:11);
                        label.style.whiteSpace=WhiteSpace.NoWrap;
                        label.style.overflow=Overflow.Hidden;label.style.textOverflow=TextOverflow.Ellipsis;
                        label.style.minWidth=0;
                        label.style.unityTextAlign=TextAnchor.MiddleLeft;
                        label.style.flexGrow=1;label.style.flexBasis=0;label.style.color=BarGold;
                        var fraction=ReportCopy(legend,share,expandedJobs?13:12,true);
                        fraction.style.color=BarIvory;fraction.style.width=tiny?50:42;fraction.style.unityTextAlign=TextAnchor.MiddleRight;
                        if(tiny){fraction.style.whiteSpace=WhiteSpace.NoWrap;fraction.style.flexShrink=0;}
                        string amount=political?PoliticalAmount(value):ReportHeads(value);
                        var count=ReportCopy(legend,expandedJobs?"("+amount+")":amount,expandedJobs?13:11);
                        count.style.color=MutedInk;count.style.width=43;count.style.unityTextAlign=TextAnchor.MiddleRight;
                        if(expandedJobs)
                        {
                            fraction.style.width=count.style.width=StyleKeyword.Auto;
                            fraction.style.flexShrink=count.style.flexShrink=0;
                            fraction.style.whiteSpace=count.style.whiteSpace=WhiteSpace.NoWrap;
                            count.style.marginLeft=3;
                        }
                        BarAction(legend,tip,SelectEntry);
                        Submit(legend,SelectEntry);
                    }
                }
                if(canExpand)
                {
                    const string toggle="population-chart-disclosure";
                    bool restoreFocus=false;
                    var more=ReportLink(body,visit.chartDetails?"Show less":"Show more",()=>{
                        visit.chartDetails=!visit.chartDetails;
                        Draw();
                        if(!restoreFocus)return;
                        if(visit.chartDetails)body.Q<VisualElement>(className:"population-chart-detail")?.Focus();
                        else body.Q<Button>(toggle)?.Focus();
                    });
                    more.name=toggle;
                    // A forced focus after a pointer click opens the first entry's hint over the chart.
                    more.RegisterCallback<NavigationSubmitEvent>(_=>restoreFocus=true,TrickleDown.TrickleDown);
                    more.RegisterCallback<PointerDownEvent>(_=>restoreFocus=false,TrickleDown.TrickleDown);
                    more.style.color=BarIvory;
                    more.style.marginTop=4;
                }
                body.Add(stateChart);
                ReportLink(body,"Laws: housing and migration",()=>Open("laws")).tooltip="Housing and migration laws decide where people live and how freely they move";
            }
            void States()
            {
                if(!Fold(body,"Your states","ui-nav-state",report["rows"].Count()+" states"))return;
                var tools=ReportLine(body,34);
                var search=new TextField{name="population-state-search",value=visit.stateSearch};
                tools.Add(search);
                search.style.flexGrow=1;search.style.flexBasis=0;
                search.style.height=28;
                search.style.paddingTop=search.style.paddingBottom=0;
                search.style.marginTop=search.style.marginBottom=0;
                search.style.fontSize=13;
                // Size the clipping viewport along with the editor so ascenders stay visible.
                var editor=(TextElement)search.textEdition;
                for(VisualElement box=editor;box!=null&&box!=search;box=box.parent)
                {
                    box.style.paddingTop=box.style.paddingBottom=0;
                    box.style.marginTop=box.style.marginBottom=0;
                    box.style.height=box.style.minHeight=24;
                    box.style.flexShrink=0;
                    box.style.alignSelf=Align.Stretch;
                }
                editor.style.fontSize=13;
                editor.style.unityTextAlign=TextAnchor.MiddleLeft;
                search.RegisterCallback<PointerDownEvent>(evt=>{
                    if(evt.button==0&&evt.target!=editor)editor.Focus();
                },TrickleDown.TrickleDown);
                search.textEdition.placeholder="Search states…";
                var input=search.Q<VisualElement>("unity-text-input");
                if(input!=null)
                {
                    IndustryInset(input,new Color32(24,26,24,255));
                    input.style.color=BarIvory;
                    var magnifier=Painting("action-filter-magnifier");
                    input.style.paddingLeft=magnifier==null?6:25;
                    if(magnifier!=null)
                    {
                        var glass=new Image{image=magnifier,pickingMode=PickingMode.Ignore};
                        glass.style.position=Position.Absolute;
                        glass.style.width=glass.style.height=17;
                        glass.style.left=6;glass.style.top=Length.Percent(50);glass.style.marginTop=-8.5f;
                        search.Add(glass);
                    }
                }
                var clear=ReportLink(tools,"×",()=>{search.value="";search.Focus();});
                clear.name="population-state-clear";
                clear.tooltip="Clear state search";
                clear.style.width=28;
                var count=ReportCopy(tools,"",12,true);
                count.name="population-state-count";
                count.style.width=78;count.style.unityTextAlign=TextAnchor.MiddleRight;
                var empty=ReportCopy(body,"No matching states. Clear the search to see all states.",13);
                empty.name="population-state-empty";
                empty.style.color=BarGold;
                var groups=new System.Collections.Generic.List<(string title,VisualElement group)>();
                void FilterStates()
                {
                    string query=visit.stateSearch.Trim();
                    int matches=0;
                    foreach(var (title,group) in groups)
                    {
                        bool show=query.Length==0||title.IndexOf(query,StringComparison.OrdinalIgnoreCase)>=0;
                        group.style.display=show?DisplayStyle.Flex:DisplayStyle.None;
                        if(show)matches++;
                    }
                    count.text=$"{matches} / {groups.Count}";
                    empty.style.display=matches==0&&query.Length>0?DisplayStyle.Flex:DisplayStyle.None;
                    clear.SetEnabled(visit.stateSearch.Length>0);
                }
                var fields=new[]{("name","State"),("people","People"),("living","Living"),("fed","Fed"),("jobless","Jobless")};
                var opened=visit.states;
                string sort=visit.sort;
                bool desc=visit.desc;
                var headings=ReportLine(body,28);
                foreach(var (key,title) in fields)
                {
                    var slot=ReportLine(headings);slot.style.justifyContent=Justify.Center;
                    slot.style.width=Length.Percent(key=="name"?30:17.5f);
                    Art(slot,key switch{"name"=>"ui-nav-state","people"=>"ui-ic-people","living"=>"ui-ic-level","fed"=>"g-grain",_=>"ui-ic-worker"},13,13);
                    var col=ReportCopy(slot,title+(sort==key?(desc?" ▼":" ▲"):""),12);
                    col.pickingMode=PickingMode.Position;
                    void Sort()
                    {
                        bool first=key!="name";
                        visit.sort=sort==key&&desc!=first?null:key;
                        visit.desc=sort!=key?first:!desc;
                        Draw();
                    }
                    BarAction(slot,"Sort by "+title+" · third click restores the original order",Sort);
                    Submit(slot,Sort);
                }
                var sorted=report["rows"].AsEnumerable();
                if(sort!=null)
                {
                    var present=sorted.OrderBy(x=>x[sort]==null||x[sort].Type==JTokenType.Null);
                    if(sort=="name")sorted=desc?present.ThenByDescending(x=>(string)x[sort]):present.ThenBy(x=>(string)x[sort]);
                    else sorted=desc?present.ThenByDescending(x=>(double?)x[sort]):present.ThenBy(x=>(double?)x[sort]);
                }
                foreach(var row in sorted)
                {
                    string id=(string)row["id"];
                    var group=new VisualElement{name="population-state-group-"+id};
                    body.Add(group);
                    var line=ReportLine(group);
                    line.name="population-state-"+id;
                    line.style.minHeight=31;line.style.marginBottom=2;
                    line.style.backgroundImage=Lacquer();
                    var name=ReportLine(line);name.style.width=Length.Percent(30);
                    ReportCopy(name,opened.Contains(id)?" − ":" › ",15,true).style.color=BarGold;
                    Art(name,"ui-nav-state",16,16);
                    string stateName=labelsByState.TryGetValue(id,out string labelName)?labelName:(string)row["name"];
                    groups.Add((stateName,group));
                    var state=ReportCopy(name,stateName,13,true);
                    state.style.flexShrink=1;
                    state.pickingMode=PickingMode.Position;
                    BarAction(state,"Open "+stateName,()=>Navigate("state",id,2));
                    var famine=row["famine"];
                    bool starving=(double?)famine["share"]>0,declared=(bool?)famine["famine"]==true;
                    string severity=(declared?"Famine · ":"")+ReportRate(famine["share"])+" starving, "+ReportRate(famine["severe"])+" severely";
                    if(starving||declared){
                        var warning=Art(name,"ui-ic-warning",14,14);
                        warning.pickingMode=PickingMode.Position;
                        warning.tooltip=severity;
                    }
                    foreach(var (key,title) in fields.Skip(1))
                    {
                        string value=key=="living"?N(row[key]):key=="people"||key=="jobless"?ReportHeads(row[key]):ReportRate(row[key]);
                        var cell=ReportCopy(line,value,13);
                        cell.style.width=Length.Percent(17.5f);
                        if(key=="fed"&&(double?)row[key]<.95){
                            bool low=(double)row[key]<.8;
                            cell.style.color=low?BarRed:BarGold;
                            cell.text=(low?"! ":"▼ ")+value;
                            cell.pickingMode=PickingMode.Position;
                            cell.tooltip=low?"Under 80% of food needs met":"Short of food, under 95% of needs met";
                        }
                        if(key=="living"||key=="jobless"){
                            cell.pickingMode=PickingMode.Position;
                        }
                    }
                    void ToggleState(){if(!opened.Add(id))opened.Remove(id);Draw();}
                    BarAction(line,"Show or hide details for "+stateName,ToggleState);
                    Submit(line,ToggleState);
                    if(!opened.Contains(id))continue;
                    var facts=ReportLine(group);facts.style.flexWrap=Wrap.Wrap;
                    foreach(var (key,title) in new[]{("literacy","Literacy"),("city","In cities"),("disease","Disease"),("fed","Fed")})
                    {
                        string reading=key=="disease"?(double?)row[key] is double disease?disease>0?"cholera":"none":"—":ReportRate(row[key]);
                        var fact=ReportCopy(facts,title+"   "+reading);
                        if(reading=="cholera")fact.style.color=BarRed;
                        fact.style.width=Length.Percent(50);
                    }
                    if(starving||declared){
                        var alert=ReportCopy(group,severity,13,true);
                        alert.style.color=declared?BarRed:BarGold;
                        alert.style.backgroundImage=Binding("summary");
                    }
                    var stack=ReportLine(group,12);
                    foreach(var prof in row["profs"] as JArray??new JArray())
                    {
                        if((double)prof["heads"]<=0)continue;
                        var bit=new VisualElement();stack.Add(bit);
                        bit.style.width=Length.Percent(100*(float)prof["heads"]/(float)row["people"]);
                        bit.style.height=9;
                        ColorUtility.TryParseHtmlString((string)report["palette"][(int)prof["p"]],out var tint);
                        bit.style.backgroundColor=tint;
                        bit.tooltip=prof["name"]+" "+ReportHeads(prof["heads"]);
                    }
                    var jobs=ReportLine(group);jobs.style.flexWrap=Wrap.Wrap;
                    foreach(var prof in row["profs"].Where(p=>(double)p["heads"]>0).OrderByDescending(p=>(double)p["heads"]))
                    {
                        string profId=(string)prof["id"];
                        var key=ReportLine(jobs);key.style.width=Length.Percent(50);key.style.minHeight=24;
                        key.name="population-state-profession-"+id+"-"+profId;
                        void ShowProfession()
                        {
                            if(session!=null)workforceVisits.GetValue(session,_=>new WorkforceVisit()).State=id;
                            Open("workforce","profession:"+profId);
                        }
                        BarAction(key,prof["name"]+" in "+stateName+" · Open Workforce",ShowProfession);
                        Submit(key,ShowProfession);
                        var swatch=new VisualElement();key.Add(swatch);
                        ColorUtility.TryParseHtmlString((string)report["palette"][(int)prof["p"]],out var tint);
                        swatch.style.width=swatch.style.height=10;swatch.style.backgroundColor=tint;
                        swatch.style.marginRight=5;
                        if(Painting("pf-"+profId)!=null)Art(key,"pf-"+profId,16,16).style.marginRight=3;
                        var job=ReportCopy(key,(string)prof["name"],12);
                        job.style.flexGrow=job.style.flexShrink=1;
                        job.style.color=BarBlue;
                        ReportCopy(key,ReportHeads(prof["heads"]),12,true).style.marginRight=6;
                    }
                    var details=ReportLine(group);details.style.flexWrap=Wrap.Wrap;
                    details.style.marginTop=details.style.marginBottom=6;
                    details.style.backgroundImage=Binding("summary");
                    foreach(var (key,title,icon,why) in new[]{("onPlot","On plots","plot","plots"),("housing","Housing","building",null),
                        ("rent","Rent","coin","rent"),("births","Births a month","people",null),("deaths","Deaths a month","cross","deaths"),
                        ("migIn","Moved in","migration","migration"),("migOut","Moved out","migration","migration")}){
                        var item=ReportLine(details);item.style.width=Length.Percent(50);item.style.minHeight=25;
                        Art(item,icon=="building"?"ui-rail-building":"ui-ic-"+icon,14,14);
                        var caption=ReportCopy(item,title,12);caption.style.flexGrow=caption.style.flexShrink=1;
                        string quantity=key=="rent"?ReportMoney(row[key]):ReportHeads(row[key]);
                        if(key=="migOut"&&(bool?)row["outCapped"]==true)quantity+=" capped";
                        var value=ReportCopy(item,quantity,12,true);value.style.marginRight=6;
                        if(why!=null){
                            value.style.color=BarBlue;
                        }
                    }
                    var links=Row(group);
                    ReportLink(links,"See workers",()=>Open("workforce",id));
                    if((double?)row["famine"]["share"]>0||(bool?)row["famine"]["famine"]==true)
                        ReportLink(links,"Food Security: causes and relief",()=>{tab=3;Draw();});
                    Relief(links,id);
                }
                FilterStates();
                search.RegisterValueChangedCallback(e=>{visit.stateSearch=e.newValue;FilterStates();});
            }
            void Food()
            {
                Color copper=new Color32(239,190,139,255);
                Color rim=new Color32(139,112,73,255);
                Color shadow=new Color32(21,20,19,255);
                var stripArt=Painting("bn-directory-building-title",true)??Binding("tab");
                var sortRest=Painting("bn-directory-sort-normal")??Binding("tab");
                var sortActive=Painting("bn-directory-sort-selected")??stripArt;
                void Band(VisualElement strip)
                {
                    strip.style.backgroundImage=stripArt;
                    strip.style.height=25;strip.style.marginTop=6;
                    strip.style.borderTopWidth=strip.style.borderBottomWidth=.75f;
                    strip.style.borderTopColor=rim;
                    strip.style.borderBottomColor=(Color)new Color32(101,82,57,255);
                    if(strip is Label heading)heading.style.color=copper;
                }
                void Recess(VisualElement box)
                {
                    box.style.backgroundImage=Binding("inset");
                    Edge(box,new Color32(75,65,51,255),.8f,3);
                    box.style.borderTopColor=shadow;
                    box.style.borderBottomColor=(Color)new Color32(106,92,69,255);
                }
                void Picker(DropdownField pick)
                {
                    StyleReportPicker(pick);
                    pick.style.flexBasis=0;pick.style.flexGrow=1;pick.style.minWidth=0;
                    pick.style.marginLeft=pick.style.marginRight=3;
                    var input=pick.Q<VisualElement>(className:"unity-base-field__input");
                    if(input==null)return;
                    input.style.minWidth=0;
                    input.style.unityBackgroundImageTintColor=new Color(.76f,.81f,.94f,1);
                    Edge(input,shadow,1,3);
                    input.style.borderBottomColor=rim;
                    input.Query<TextElement>().ForEach(label=>{
                        label.style.height=28;label.style.whiteSpace=WhiteSpace.Normal;
                        label.style.unityTextAlign=TextAnchor.MiddleCenter;
                        label.style.color=BarIvory;
                    });
                }
                var filter=food["filter"];
                var nations=food["nations"].Where(x=>(int)x["n"]!=(int)food["me"]).ToArray();
                var scopes=new[]{"own","all"}.Concat(nations.Select(x=>x["n"].ToString())).ToList();
                string scope=(string)filter["country"];
                string Qty(double a)=>a<.05?a==0?"0":"<0.1":a<10?a.ToString("0.0"):a<10000?a.ToString("N0"):a<1e6?(a/1000).ToString(a<1e5?"0.0":"0")+"k":(a/1e6).ToString(a<1e7?"0.0":"0")+"M";
                bool famine=food["famineNames"].Any();
                var notice=WelcomeLine(body,famine?"ui-ic-warning":"ui-ic-check",26);
                notice.style.minHeight=66;notice.style.marginTop=5;
                notice.style.paddingLeft=12;
                var harvestArt=Painting("bn-harvest",true);
                notice.style.backgroundImage=harvestArt!=null?harvestArt:Lacquer(true);
                if(harvestArt!=null)
                {
                    notice.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                    notice.style.unityBackgroundImageTintColor=new Color(.74f,.75f,.77f,1);
                }
                Edge(notice,shadow,.8f,3);
                notice.style.borderBottomColor=rim;
                notice.style.borderLeftWidth=2;notice.style.borderLeftColor=famine?BarRed:BarGold;
                var title=ReportCopy(notice,famine?"Famine in "+string.Join(", ",food["famineNames"].Values<string>()):"No Ongoing Famines",21,true);
                title.style.flexShrink=1;title.style.flexGrow=1;
                Art(notice,"ui-ic-info",16,16);
                notice.tooltip="A famine is declared when at least 35% of people in a state are starving and at least 15% are severely starving.";
                var staple=ReportStrip(body,"STAPLE FOOD POP NEED","g-"+report["staple"]);
                Band(staple);
                staple.style.justifyContent=Justify.Center;
                staple.Q<Label>().style.color=copper;
                var tools=ReportLine(body,39);
                Recess(tools);
                tools.style.paddingLeft=tools.style.paddingRight=4;
                tools.style.marginBottom=5;
                var own=(string)food["nations"].FirstOrDefault(x=>(int)x["n"]==(int)food["me"])?["name"]??"Your nation";
                Art(tools,"ui-population",15,15);
                var country=new DropdownField(new[]{own,"All Countries"}.Concat(nations.Select(x=>(string)x["name"])).ToList(),Math.Max(0,scopes.IndexOf(scope)));
                tools.Add(country);
                country.tooltip="Show one country or all countries";
                country.RegisterValueChangedCallback(_=>FoodScope(scopes[country.index],null,visit));
                var places=food["pool"].ToArray();
                var foodNames=scope=="own"?labelsByState:ReportStateNames(places.Select(x=>(string)x["id"]));
                string PlaceName(JToken place)=>foodNames.TryGetValue((string)place["id"],out var name)?name:(string)place["name"];
                Art(tools,"ui-nav-state",15,15);
                var state=new DropdownField(new[]{"All States"}.Concat(places.Select(PlaceName)).ToList(),1+Array.FindIndex(places,x=>(string)x["id"]==(string)filter["state"]));
                tools.Add(state);
                state.tooltip="Show one state of the chosen country or all its states";
                Picker(country);
                Picker(state);
                state.RegisterValueChangedCallback(_=>FoodScope(scope,state.index==0?null:(string)places[state.index-1]["id"],visit));
                ReportCopy(body,"Staple Food consists of the following substitutable goods",12).style.unityTextAlign=TextAnchor.MiddleLeft;
                var head=ReportLine(body,27);
                float[] widths={23,18,19,16,12,12};
                Label FoodCell(VisualElement row,int column,string text,string hint,bool heading=false)
                {
                    var cell=ReportCopy(row,text,heading?11:12,heading);
                    cell.style.width=Length.Percent(widths[column]);
                    cell.pickingMode=PickingMode.Position;
                    cell.tooltip=hint;
                    return cell;
                }
                const string sellHint="Sell orders · goods offered for sale a week";
                const string buyHint="Buy orders · goods wanted a week";
                void FoodHeader(int column,string text,string hint,string key,bool numeric=true)
                {
                    var label=FoodCell(head,column,text,hint,true);
                    bool selected=foodOrder.Key==key;
                    label.style.backgroundImage=selected?sortActive:sortRest;
                    label.style.height=23;
                    label.style.color=selected?BarIvory:copper;
                    label.style.unityTextAlign=TextAnchor.MiddleCenter;
                    foodOrder.Bind(label,key,numeric,Draw);
                }
                FoodHeader(0,"Good","Staple good","name",false);
                FoodHeader(1,"Avg price","Average price per unit weighted by demand","price");
                FoodHeader(2,"Shortage","Whether buyers can fill their orders","short");
                FoodHeader(3,"Balance","Sell minus buy orders","balance");
                FoodHeader(4,"Sell",sellHint,"sell");
                FoodHeader(5,"Buy",buyHint,"buy");
                if(!food["rows"].Any())ReportCopy(body,"No staple goods.");
                double peak=Math.Max(.00001,food["rows"].Select(g=>Math.Abs((double)g["balance"])).DefaultIfEmpty().Max());
                foreach(var good in foodOrder.Apply(food["rows"],(x,k)=>(string)x[k],
                    (x,k)=>k=="short"?((bool)x["short"]?2:(bool)x["priced"]?1:0):(double?)x[k]??double.NaN))
                {
                    string id=(string)good["id"];
                    var line=ReportLine(body);line.style.minHeight=36;
                    line.style.backgroundImage=Lacquer();line.style.marginBottom=1;
                    line.style.unityBackgroundImageTintColor=new Color(.74f,.77f,.92f,1);
                    Edge(line,shadow,.75f,3);
                    line.style.borderTopColor=(Color)new Color32(89,89,86,255);
                    var label=ReportLine(line);label.style.width=Length.Percent(widths[0]);
                    Art(label,"g-"+id,19,19);
                    ReportCopy(label,(string)good["name"],12,true).style.flexShrink=1;
                    string selectedState=(string)filter["state"];
                    void ShowGood()=>Navigate("good",string.IsNullOrEmpty(selectedState)?id:id+"|"+selectedState);
                    BarAction(line,"Open "+good["name"],ShowGood);
                    Submit(line,ShowGood);
                    var average=ReportCopy(line,ReportMoney(good["price"]),13);
                    average.style.width=Length.Percent(widths[1]);
                    average.pickingMode=PickingMode.Position;
                    average.tooltip="Average price across these states, weighted by demand. See Local Prices for changes against each local base price.";
                    var shortage=ReportCopy(line,(bool)good["short"]?"Shortage":(bool)good["priced"]?"Priced out":"No Shortage");
                    shortage.style.width=Length.Percent(widths[2]);
                    if((bool)good["short"])shortage.style.color=BarRed;
                    else if((bool)good["priced"])shortage.style.color=BarGold;
                    shortage.pickingMode=PickingMode.Position;
                    shortage.tooltip=(bool)good["short"]?"At least one state has unmet demand at the +75% price ceiling.":(bool)good["priced"]?$"Orders unfilled below the price ceiling. {Qty((double)good["sell"])} offered against {Qty((double)good["buy"])} wanted a week.":"Every order is filled.";
                    double balance=(double)good["balance"];
                    var meter=new VisualElement();line.Add(meter);meter.style.width=Length.Percent(widths[3]);
                    meter.tooltip=$"Sell {Qty((double)good["sell"])} minus buy {Qty((double)good["buy"])} a week";
                    var colour=balance<0?BarRed:BarGreen;
                    ReportCopy(meter,(balance<0?"▼ ":balance>0?"▲ ":"")+Qty(Math.Abs(balance)),12).style.color=balance==0?Paper:colour;
                    var rail=new VisualElement();meter.Add(rail);rail.style.height=4;rail.style.backgroundColor=Dark;
                    var fill=new VisualElement();rail.Add(fill);
                    float width=(float)(Math.Abs(balance)*50/peak);
                    fill.style.marginLeft=Length.Percent(balance>=0?50:50-width);fill.style.width=Length.Percent(width);
                    fill.style.height=4;fill.style.backgroundColor=colour;
                    FoodCell(line,4,Qty((double)good["sell"]),sellHint);
                    FoodCell(line,5,Qty((double)good["buy"]),buyHint);
                }
                var purchaseTitle=ReportCopy(body,"Staple purchases by quantity",14,true);
                purchaseTitle.style.marginTop=7;purchaseTitle.style.color=copper;
                var mix=ReportLine(body,37);
                Recess(mix);
                mix.style.justifyContent=Justify.Center;
                if(!(bool)food["haveBought"])
                {
                    var noticeText=ReportCopy(mix,"No staple purchases recorded.");
                    noticeText.style.color=BarIvory;
                    noticeText.pickingMode=PickingMode.Position;
                    noticeText.tooltip="No staple purchase quantities were recorded for this selection. Household accounts may still show spending.";
                }
                foreach(var item in food["contribution"].Where(x=>(double)x["share"]>0))
                {
                    var part=ReportLine(mix,34);part.style.justifyContent=Justify.Center;
                    part.style.flexBasis=0;part.style.minWidth=22;part.style.flexGrow=(float)item["share"]*100;
                    part.style.backgroundImage=Lacquer();part.style.overflow=Overflow.Hidden;
                    Edge(part,Dark,.5f);
                    Art(part,"g-"+item["id"],20,20);
                    part.tooltip=item["name"]+" · "+ReportRate(item["share"])+" of recorded staple purchases by quantity · "+Qty((double)item["qty"])+" bought last week";
                }
                var pair=ReportLine(body);pair.style.alignItems=Align.FlexStart;
                var harvest=new VisualElement();pair.Add(harvest);harvest.style.width=Length.Percent(49);
                Band(ReportCopy(harvest,"Harvest Conditions",14,true));
                if(!food["harvest"].Any())
                {
                    var emptyHarvest=ReportCopy(harvest,"No harvest conditions",14);
                    Recess(emptyHarvest);
                    emptyHarvest.style.height=56;emptyHarvest.style.marginTop=5;
                    emptyHarvest.style.marginRight=4;emptyHarvest.style.color=BarIvory;
                }
                if(food["harvest"].Count()>1)harvestOrder.Strip(harvest,Draw,("name","Harvest",false),("intensity","Yield",true));
                foreach(var h in harvestOrder.Apply(food["harvest"], (x,k)=>(string)x[k], (x,k)=>(double?)x[k]??double.NaN))
                {
                    var item=WelcomeLine(harvest,"ui-ic-"+h["icon"],16);
                    item.style.backgroundImage=Lacquer();
                    double yieldChange=Math.Floor((double)h["intensity"]+.5);
                    item.tooltip=h["name"]+" in "+h["states"]+((int)h["states"]==1?" state":" states")
                        +"\nAverage harvest yield change "+yieldChange.ToString("+0;-0;0")+"%";
                    ReportCopy(item,(string)h["name"]).style.flexGrow=1;
                    var down=(double)h["intensity"]<0;
                    ReportCopy(item,(down?"▼ ":"▲ ")+Math.Abs(yieldChange).ToString("0")+"%").style.color=down?BarRed:BarGreen;
                }
                var hunger=new VisualElement();pair.Add(hunger);hunger.style.width=Length.Percent(51);
                Band(ReportCopy(hunger,"Starvation",14,true));
                var stack=new VisualElement();hunger.Add(stack);
                stack.style.width=stack.style.height=110;stack.style.alignSelf=Align.Center;
                stack.style.backgroundImage=Binding("inset");stack.style.overflow=Overflow.Hidden;
                stack.style.marginTop=stack.style.marginBottom=4;
                Edge(stack,rim,1.5f,5);
                stack.style.borderTopColor=(Color)new Color32(188,157,106,255);
                stack.style.borderBottomColor=(Color)new Color32(85,68,47,255);
                var d=food["donut"];
                double totalPeople=(double)d["people"];
                double starving=(double)d["mild"]+(double)d["severe"];
                var segments=new[]{("none","No starvation",(Color)new Color32(137,137,131,255)),
                    ("mild","Mild starvation",(Color)new Color32(193,140,60,255)),
                    ("severe","Severe starvation",(Color)new Color32(124,51,45,255))};
                foreach(var (key,name,color) in segments)
                {
                    var entry=ReportLine(hunger,20);
                    entry.tooltip=key=="none"?"Food security of 40% or more.":key=="mild"?"Food security under 40% lowers births and raises deaths.":"Food security under 20% sharply lowers births and raises deaths.";
                    var swatch=new VisualElement();entry.Add(swatch);
                    entry.style.paddingLeft=entry.style.paddingRight=4;
                    swatch.style.width=swatch.style.height=11;swatch.style.marginRight=4;swatch.style.backgroundColor=color;
                    Edge(swatch,shadow,.75f,2);
                    swatch.style.borderTopColor=FineRule;
                    string rate=totalPeople>0?ReportRate((double)d[key]/totalPeople):"—";
                    if(totalPeople>0&&(double)d[key]>0)
                    {
                        var segment=new VisualElement{tooltip=name+" · "+rate+"\n"+entry.tooltip};
                        // Split the starvation band by severity, keeping each area proportional to headcount.
                        bool healthy=key=="none";
                        segment.style.position=Position.Absolute;
                        segment.style.left=Length.Percent(key=="severe"?(float)(100*(double)d["mild"]/starving):0);
                        segment.style.top=Length.Percent(healthy?0:(float)(100*(double)d["none"]/totalPeople));
                        segment.style.width=Length.Percent(healthy?100:(float)(100*(double)d[key]/starving));
                        segment.style.height=Length.Percent((float)(100*(healthy?(double)d[key]:starving)/totalPeople));
                        segment.style.backgroundColor=color;
                        segment.style.backgroundImage=Binding("stratum");
                        segment.style.unityBackgroundImageTintColor=new Color(1,1,1,.19f);
                        stack.Add(segment);
                    }
                    var category=ReportCopy(entry,name,11);
                    category.style.color=copper;category.style.flexGrow=1;
                    category.style.unityTextAlign=TextAnchor.MiddleLeft;
                    var count=ReportCopy(entry,ReportHeads(d[key]),11,true);
                    count.style.color=BarIvory;count.style.unityTextAlign=TextAnchor.MiddleRight;
                    var fraction=ReportCopy(entry,rate,11);
                    fraction.style.width=42;fraction.style.unityTextAlign=TextAnchor.MiddleRight;
                }
                if(food["starving"].Any())ReportStrip(body,"Starving states","ui-ic-warning");
                if(food["starving"].Count()>1)hungerOrder.Strip(body,Draw,("name","State",false),("starve","Starving",true),("severe","Severe",true));
                foreach(var x in hungerOrder.Apply(food["starving"],(s,k)=>PlaceName(s),(s,k)=>(double)s[k]))
                {
                    string id=(string)x["id"];
                    var row=ReportLine(body);row.style.minHeight=35;
                    bool selected=id==(string)filter["state"];
                    row.style.backgroundImage=Binding(selected?"middle":"row");
                    if(selected)Edge(row,Brass,1,3);
                    Art(row,"ui-nav-state",15,15);
                    var link=ReportCopy(row,PlaceName(x),13,true);
                    link.style.color=BarBlue;link.style.flexShrink=1;
                    link.pickingMode=PickingMode.Position;
                    BarAction(link,"Open "+PlaceName(x),()=>Navigate("state",id));
                    var ratio=ReportCopy(row,ReportRate(x["starve"])+" starving",12,true);
                    ratio.style.flexGrow=1;ratio.style.color=(double)x["starve"]>=.35?BarRed:BarGold;
                    ReportCopy(row,ReportRate(x["severe"])+" severe",12,true).style.color=(double)x["severe"]>=.15?BarRed:BarGold;
                    if((int)x["famine"]>0)ReportCopy(row,"   Famine",12,true).style.color=BarRed;
                    BarAction(row,$"Show only {PlaceName(x)} · {ReportRate(x["starve"])} of {ReportHeads(x["people"])} starving, {ReportRate(x["severe"])} severely",()=>FoodScope(scope,id,visit));
                    Submit(row,()=>FoodScope(scope,id,visit));
                }
                if(food["targetTriage"] is JObject triage)
                {
                    ReportStrip(body,"What you can do in "+triage["name"],"ui-ic-crane");
                    var reason=Text(body,$"{ReportRate(triage["share"])} starving, {ReportRate(triage["severe"])} severely. {triage["text"]}",14);
                    reason.pickingMode=PickingMode.Position;
                    reason.tooltip=$"Need {Qty((double)triage["need"])} {triage["goodName"]} a week · Short {Qty((double)triage["short"])} a week";
                    int count=0;
                    foreach(var action in new[]{triage["best"]}.Concat(triage["also"] as JArray??new JArray()).OfType<JObject>())
                    {
                        var label=(string)action["label"]??(string)action["kind"];
                        Action choose;
                        if((string)action["kind"]=="laws")choose=()=>Open("laws");
                        else if(action["cmd"] is JObject cmd&&cmd["args"] is JObject args)
                        {
                            if((string)cmd["kind"]=="state_build")
                                choose=()=>DirectBuild((string)args["type"],(string)args["state"],(int?)args["size"]??1);
                            else choose=()=>Order((string)cmd["kind"],args,label);
                        }
                        else continue;
                        var card=new VisualElement();body.Add(card);
                        bool best=count++==0;
                        card.style.backgroundImage=Binding(best?"lower":"summary");
                        card.style.marginBottom=5;
                        card.style.paddingLeft=card.style.paddingRight=8;
                        card.style.paddingTop=card.style.paddingBottom=5;
                        Edge(card,best?BarGold:FineRule,1,3);
                        if(best)ReportCopy(card,"Recommended",13,true).style.color=BarGold;
                        var button=ReportLink(card,label,choose);
                        if((string)action["cmd"]?["kind"]=="override"&&action["cmd"]["args"] is JObject guarantee&&
                           (string)guarantee["kind"]=="guarantee")
                            reliefLinks.Add((button,label,button.tooltip,"override",guarantee));
                        if(!string.IsNullOrEmpty((string)action["note"]))ReportCopy(card,(string)action["note"]);
                        foreach(var (field,icon) in new[]{("cost","coin"),("time","timer"),("side","warning")}){
                            var detail=(string)action[field];
                            if(string.IsNullOrEmpty(detail)||detail=="-")continue;
                            var line=ReportLine(card);line.style.minHeight=19;
                            Art(line,"ui-ic-"+icon,14,14).style.marginRight=4;
                            var copy=ReportCopy(line,detail,12);copy.style.flexShrink=1;
                            copy.style.unityTextAlign=TextAnchor.MiddleLeft;
                            copy.style.color=field=="side"?BarGold:MutedInk;
                        }
                    }
                    foreach(var note in triage["notes"] as JArray??new JArray()){
                        if(!System.Text.RegularExpressions.Regex.IsMatch((string)note,"(?i)not available|no .*lever|not a button|not offered|not yet"))continue;
                        var locked=WelcomeLine(body,"ui-ic-lock",14);locked.style.minHeight=26;
                        var copy=ReportCopy(locked,(string)note,13);copy.style.flexShrink=1;copy.style.color=MutedInk;
                        count++;
                    }
                    if(count==0)ReportCopy(body,"No order available.");
                }
                else
                {
                    ReportStrip(body,"What you can do","ui-ic-check");
                    ReportCopy(body,"Nothing to do: no relief orders are listed here.");
                }
            }
            void Draw()
            {
                panel.userData=(tab,visit);
                banner.style.display=tab==0?DisplayStyle.Flex:DisplayStyle.None;
                footer.style.display=tab==0||tab==1?DisplayStyle.Flex:DisplayStyle.None;
                reliefLinks.Clear();
                tabs.Clear();body.Clear();
                var labels=new[]{"Overview","Charts","States","Food Security"+((int)food["ownFamine"]>0?" "+food["ownFamine"]:"")};
                for(int i=0;i<labels.Length;i++)
                {
                    int index=i;
                    var button=ReportLink(tabs,labels[i],()=>{tab=index;Draw();panel.scrollOffset=Vector2.zero;});
                    button.style.flexGrow=1;button.style.flexBasis=0;
                    button.style.marginTop=button.style.marginBottom=0;
                    button.style.height=32;button.style.fontSize=13;
                    ReportTab(button,i==tab);
                }
                switch(tab){case 0:Overview();break;case 1:Charts();break;case 2:States();break;case 3:Food();break;}
                RefreshRelief();
                Decorate(body);
            }
            Draw();
        }
    }
}
