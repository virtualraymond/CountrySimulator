using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly (string id,string title,string question)[] MapModes={
            ("confidence","Confidence","Each nation’s credit phase. Panic and depression stop lending."),
            ("flows","Flows","Which states trade the most? Wider arrows show more goods shipped."),
            ("foreign","Foreign capital","How much of each state’s industry foreigners own."),
            ("freight","Freight","What moving goods costs in each state. Dear freight makes everything dearer."),
            ("bottlenecks","Freight bottlenecks","Where goods are turned away for lack of freight, and what to build."),
            ("health","Health and housing","Disease pressure from crowding and slums. Housing and food lower it."),
            ("industry","Industry","Where your industry stands, and where it sits idle."),
            ("literacy","Literacy","Who can read? The Schools institution raises literacy."),
            ("migration","Migration","Where people are arriving and leaving."),
            ("output","Output","Where are your goods made? Output is valued at local prices this week."),
            ("cottagers","Peasant share","How much of the farm population is still peasants. The land law decides who may leave."),
            ("political","Political","Who owns each state? Click a state to open its report."),
            ("orbits","Power Blocs","Which Power Bloc each nation belongs to, and how much leverage its leader holds over it."),
            ("prices","Prices","Where is this good expensive? Check supply and its producers."),
            ("railways","Railways","Your railway lines and the traffic they carry."),
            ("relations","Relations","How each nation feels about you. Hostile neighbours block pacts and trade."),
            ("resources","Resources","Which mines and plantations each state can hold: they can only go where the land allows."),
            ("room","Room and return","Where this building pays best and has room to grow."),
            ("shortages","Shortages","Where goods ran out this week. Food or fuel short means hunger and cold."),
            ("living","Standard of Living","How well people live. Falling below expectations can turn people radical."),
            ("terrain","Terrain","What can each state farm or mine on its land?"),
            ("unrest","Turmoil","Where are at least a quarter of people radical? Taxes are wasted, building slows, migrants stay away."),
            ("jobless","Unemployment","Where wage workers have no job. Build where idle hands are."),
            ("wages","Wages","What this profession earns against the continent."),
            ("weather","Weather and harvest","How this year’s harvest compares with a normal year."),
            ("workers","Workers","The biggest profession in each state."),
        };

        void MapMenu()
        {
            if(Defer(MapMenu))return;
            if(openPanel=="lens" && visits.Count>0 && visits[visits.Count-1].route=="map"){Previous();return;}
            navigationVersion++;
            var panel=Panel();
            foreach(var mode in MapModes)
            {
                var button=Control(panel,mode.title,()=>MapReport(mode.id));
                button.name="map-"+mode.id;
                button.tooltip=mode.question;
                button.style.flexShrink=0;
                Enamel(button);
                button.style.unityTextAlign=TextAnchor.MiddleLeft;
            }
            Frame("map",MapMenu);
        }

        void MapReport(string id,string selected="",string reference="median")
        {
            ReadReport($"map/{id}/{selected}/{reference}",view=>{
                var data=(JObject)view["mapMode"];
                var mode=MapModes.First(m=>m.id==id);
                var panel=Panel();
                panel.name="map-card-"+id;
                var heading=Row(panel);
                Text(heading,mode.title,21,true).style.flexGrow=1;
                Control(heading,"Modes",MapMenu).name="map-switch";
                Text(panel,mode.question,15);
                var choice=(string)data["selected"]??"";
                if(id is "prices" or "room")
                {
                    bool price=id=="prices";
                    var options=setup.Tables.Rows(price?"goods":"buildings").OrderBy(o=>(string)o["name"]).ToArray();
                    var labels=options.Select(o=>(string)o["name"]??(string)o["id"]).ToArray();
                    if(labels.Distinct().Count()!=labels.Length)
                        for(int i=0;i<labels.Length;i++)labels[i]+=" · "+options[i]["id"];
                    void MapPicker(DropdownField picker,string name)
                    {
                        picker.name=name;
                        picker.style.flexShrink=0;
                        picker.style.minWidth=0;
                        var arrow=picker.Q<VisualElement>(className:"unity-base-popup-field__arrow");
                        if(arrow!=null)arrow.style.unityBackgroundImageTintColor=BarGold;
                    }
                    MapPicker(Choice(panel,price?"Good":"Building",labels,Array.FindIndex(options,o=>(string)o["id"]==choice),
                        i=>MapReport(id,(string)options[i]["id"],reference)),"map-picker");
                    if(price)MapPicker(Choice(panel,"Compare with",new[]{"Continent median","Your capital"},reference=="capital"?1:0,
                        i=>MapReport(id,choice,i==1?"capital":"median")),"map-reference");
                }
                if(!string.IsNullOrEmpty((string)data["note"]))Text(panel,(string)data["note"],14);
                var fixes=Row(panel);
                void Fix(string title,Action action)=>Control(fixes,title,action);
                switch(id)
                {
                    case "political": case "relations": case "orbits": Fix("Diplomacy",()=>Open("diplomacy"));break;
                    case "prices": Fix("Open good",()=>Navigate("good",choice));Fix("Trade",()=>Open("trade"));break;
                    case "shortages": Fix("Market",()=>Open("markets"));break;
                    case "flows": Fix("Trade",()=>Open("trade"));break;
                    case "freight": case "bottlenecks": case "railways":
                        Fix("Freight",()=>Navigate("freight"));Fix("Plan railway",()=>Plan("railway"));break;
                    case "confidence": case "foreign": case "literacy": Fix("Budget",()=>Open("budget"));break;
                    case "output": case "industry": Fix("Buildings",()=>Open("buildings"));break;
                    case "room": Fix("Plan construction",()=>Plan(choice));break;
                    case "resources": case "terrain": Fix("Construction",()=>Plan(null));break;
                    case "jobless": case "wages": case "workers": Fix("Workforce",()=>Open("workforce"));break;
                    case "unrest": Fix("Radicals",()=>Navigate("radicals"));goto case "cottagers";
                    case "cottagers": Fix("Laws",()=>Open("laws","overview"));break;
                    default: Fix("Population",()=>Open("population"));break;
                }
                var states=(JArray)data["states"];
                bool nations=id is "relations" or "orbits" or "confidence";
                var all=Enumerable.Range(0,states.Count);
                if(nations)all=all.Where(i=>!string.IsNullOrEmpty((string)states[i]["nation"]))
                    .GroupBy(i=>(string)states[i]["nation"]).Select(g=>g.First());
                var counts=all.GroupBy(i=>(string)states[i]["band"]??"").ToDictionary(g=>g.Key,g=>g.Count());
                var colors=new Dictionary<string,Color32>();
                if(id=="political" && terrain!=null)
                    for(int i=0;i<states.Count;i++)
                        if(states[i]["band"] is JValue key && (string)states[i]["nation"]==terrain.Geography.Owners[i])
                            colors[(string)key]=terrain.PoliticalSwatch(i);
                bool awaitingFlows=id=="flows" && (int?)view["week"]==0 &&
                    !(data["links"] is JArray links && links.Count>0) &&
                    states.All(state=>(double?)state["value"]==0);
                var neutral=new Color32(110,116,115,255);
                Text(panel,nations?"Key · nations":"Key · states",16,true);
                if(awaitingFlows)
                {
                    var pendingRow=Row(panel);
                    Text(pendingRow,"Trade flows available after week 1",14).style.flexGrow=1;
                    Text(pendingRow,states.Count.ToString("N0"),14,true).name="map-count-pending";
                }
                else foreach(var entry in data["legend"])
                {
                    var band=(string)entry["band"]??"";
                    Color color;
                    if(colors.TryGetValue(band,out var cached))color=cached;
                    else
                    {
                        ColorUtility.TryParseHtmlString((string)entry["color"],out color);
                        colors[band]=color;
                    }
                    counts.TryGetValue(band,out int count);
                    var line=Row(panel);
                    line.style.marginBottom=0;
                    var swatch=new VisualElement{name="map-swatch-"+band};
                    swatch.style.width=swatch.style.height=14;
                    swatch.style.marginRight=9;
                    swatch.style.backgroundColor=color;
                    line.Add(swatch);
                    var word=Text(line,(string)entry["word"],14);
                    word.style.flexGrow=1;
                    word.style.maxWidth=320;
                    Text(line,count.ToString("N0"),14,true).name="map-count-"+band;
                }
                var palette=new Color32[states.Count];
                var values=new string[states.Count];
                for(int i=0;i<states.Count;i++)
                {
                    palette[i]=colors.TryGetValue((string)states[i]["band"]??"",out var c)?c:neutral;
                    values[i]=awaitingFlows?"Awaiting report":(string)states[i]["text"];
                }
                MapLayer(panel,id,palette,values,data["links"] as JArray);
                var ranked=all.Where(i=>nations || (bool)states[i]["mine"]);
                if(id=="shortages")ranked=ranked.Where(i=>(double?)states[i]["value"]>0);
                double sign=(bool)data["descending"]?-1:1;
                Text(panel,nations?"Nations":"Your states",17,true);
                int rank=0;
                foreach(int i in ranked.OrderBy(i=>sign*(double?)states[i]["value"]??double.PositiveInfinity))
                {
                    var state=setup.Tables["states"][i];
                    var sid=(string)state["id"];
                    var name=nations?(string)states[i]["nationName"]:(string)state["name"];
                    var line=Row(panel);
                    line.style.marginBottom=3;
                    line.style.borderLeftWidth=5;
                    line.style.borderLeftColor=(Color)palette[i];
                    string country=(string)states[i]["nation"];
                    void InspectRow()
                    {
                        if(!nations)Navigate("state",sid);
                        else if(country==nation)OpenOverview("budget");
                        else Open("diplomacy",country);
                    }
                    var inspect=Control(line,$"{++rank}.  {name}    {values[i]}",InspectRow);
                    inspect.name=nations?"map-country-"+country:"map-state-"+sid;
                    inspect.style.flexGrow=1;
                    inspect.style.flexBasis=205;
                    inspect.style.whiteSpace=WhiteSpace.Normal;
                    inspect.style.height=StyleKeyword.Auto;
                    inspect.style.minHeight=36;
                    Enamel(inspect);
                    inspect.style.unityTextAlign=TextAnchor.MiddleLeft;
                    if(id is "room" or "resources" or "jobless" or "health" or "freight" or "railways")
                        Control(line,"Plan",()=>Plan(id switch{"room"=>choice,"health"=>"tenements","railways" or "freight"=>"railway",_=>null},sid));
                    else if(id=="literacy")Control(line,"Schools",()=>Open("budget"));
                    else if(nations)Control(line,country==nation?"Overview":"Diplomacy",InspectRow);
                    else if(id is "shortages" or "prices")
                    {
                        string good=id=="prices"?choice:(string)states[i]["good"];
                        if(!string.IsNullOrEmpty(good) && (id=="shortages" || (string)states[i]["band"] is "3" or "4" || (string)states[i]["mark"]=="ceiling"))
                        {
                            var week=session.DisplayDay.Week;
                            var item=(string)setup.Tables.Find("goods",good)?["name"]??good;
                            bool Queued()
                            {
                                foreach(var order in session.PendingOrders)
                                {
                                    if((string)order["kind"]!="override" || (string)order["nation"]!=nation)continue;
                                    var args=order["args"];
                                    if((string)args?["kind"]=="guarantee" && (string)args["state"]==sid &&
                                        (string)args["good"]==good)return true;
                                }
                                return false;
                            }
                            Button guarantee=null;
                            var receipt=new Label{name="map-guarantee-receipt-"+sid};
                            receipt.style.whiteSpace=WhiteSpace.Normal;
                            receipt.style.width=Length.Percent(100);
                            receipt.style.fontSize=14;
                            receipt.style.color=Paper;
                            receipt.style.display=DisplayStyle.None;
                            void Received()
                            {
                                guarantee.SetEnabled(false);
                                guarantee.text="Queued";
                                receipt.text=$"{item} guarantee in {name} · 26 weeks · Pending settlement";
                                receipt.style.display=DisplayStyle.Flex;
                            }
                            guarantee=Control(line,"Guarantee",()=>{
                                if(Queued()){Received();return;}
                                if(session.Ended || week!=session.DisplayDay.Week)return;
                                try{
                                    session.Issue(JObject.FromObject(new {kind="override",nation,args=new {kind="guarantee",state=sid,good,weeks=26}}));
                                    Received();
                                    pending=feedback.text=receipt.text;
                                }catch(Exception e){
                                    receipt.text=orderDebug?e.Message:$"Could not queue the {item} guarantee in {name}.";
                                    receipt.style.display=DisplayStyle.Flex;
                                }
                            });
                            guarantee.name="map-guarantee-"+sid;
                            guarantee.tooltip=$"Treasury guarantee for {item} in {name} for 26 weeks";
                            line.Add(receipt);
                            if(Queued())Received();
                            else guarantee.SetEnabled(!session.Ended);
                        }
                    }
                }
                if(rank==0)Text(panel,id=="shortages"?"No shortages in your states this week.":"No states to show.",14);
                Frame("lens",()=>MapReport(id,choice,reference));
            });
        }

        string[] lensValues;
        Action projectLens;

        const int MapFlowLimit=18;

        // Keep directions distinct. The reported flows are quantities, not currency.
        static List<(int from,int to,double amount,int lanes)> DirectedFlows(JArray links)
        {
            var totals=new Dictionary<(int from,int to),(double amount,int lanes)>();
            foreach(var link in links)
            {
                var key=((int)link["from"],(int)link["to"]);
                totals.TryGetValue(key,out var current);
                int lane=(bool?)link["sea"]==true?2:1;
                totals[key]=(current.amount+(double)link["value"],current.lanes|lane);
            }
            var ranked=new List<(int from,int to,double amount,int lanes)>(totals.Count);
            foreach(var pair in totals)
                ranked.Add((pair.Key.from,pair.Key.to,pair.Value.amount,pair.Value.lanes));
            ranked.Sort((a,b)=>{
                int order=b.amount.CompareTo(a.amount);
                if(order==0)order=a.from.CompareTo(b.from);
                return order!=0?order:a.to.CompareTo(b.to);
            });
            return ranked;
        }

        void MapLayer(VisualElement panel,string mode,Color32[] palette,string[] values,JArray links)
        {
            // The visit owns its overlay. Back reattaches the same card and picker.
            if(setup.Map!="earth1836")return;
            var layer=new VisualElement{name="map-values",pickingMode=PickingMode.Ignore};
            layer.StretchToParentSize();
            var labels=new List<Label>();
            // Cache the measured footprint per state for the lifetime of this report.
            // Adjacent 24-unit rows contain every possible vertical collision.
            var widths=new float[values.Length];
            var occupied=new List<List<Rect>>();
            Label measure=null;
            void MeasureReady(GeometryChangedEvent ev)
            {
                measure.UnregisterCallback<GeometryChangedEvent>(MeasureReady);
                if(lensValues==values)Project();
            }
            var routes=new List<(int from,int to,float width,Color color)>();
            var flows=mode=="flows" && links?.Count>0?DirectedFlows(links):null;
            var ports=flows!=null?new Vector2[values.Length]:null;
            if(flows!=null)
            {
                Text(panel,$"Up to {MapFlowLimit} busiest directions with both ends in view. Goods are combined by state pair. Totals include all routes.",14).name="map-flow-limit";
                Text(panel,"Gold · land     Blue · sea     Ivory · mixed",13);
            }
            else if(links!=null)
            {
                double max=links.Select(l=>(double)l["value"]).DefaultIfEmpty(0).Max();
                foreach(var l in links)
                {
                    float width=1+4*Mathf.Sqrt((float)Math.Max(0,(double)l["value"]/Math.Max(max,.001)));
                    Color color=(bool?)l["closed"]==true?new Color32(192,78,52,255):
                        (bool?)l["sea"]==true?new Color32(92,204,235,255):new Color32(255,210,111,255);
                    routes.Add(((int)l["from"],(int)l["to"],width,color));
                }
            }
            Vector2 PositionOf(int i)
            {
                var p=terrain.Camera.Project(terrain.Geography.Centers[i]);
                return new Vector2((float)p.X,(float)p.Y);
            }
            void ProjectFlows()
            {
                routes.Clear();
                var camera=terrain.Camera;
                float right=outline?.layout.x>0?outline.layout.x:(float)camera.Width;
                bool Visible(Vector2 p)=>p.x>=490 && p.x<right && p.y>=78 && p.y<camera.Height-66;
                // Project each endpoint once per camera update, not once per commodity.
                for(int i=0;i<ports.Length;i++)ports[i]=PositionOf(i);
                double largest=0;
                foreach(var pair in flows)
                {
                    var a=ports[pair.from];
                    var b=ports[pair.to];
                    if(!Visible(a) || !Visible(b) || Math.Abs(a.x-b.x)>180*camera.Scale ||
                        (b-a).sqrMagnitude<=400)continue;
                    if(routes.Count==0)largest=pair.amount;
                    float width=1+3*Mathf.Sqrt((float)(pair.amount/largest));
                    Color color=pair.lanes==1?new Color32(255,210,111,225):
                        pair.lanes==2?new Color32(92,204,235,225):new Color32(247,240,217,225);
                    routes.Add((pair.from,pair.to,width,color));
                    if(routes.Count==MapFlowLimit)break;
                }
            }
            layer.generateVisualContent+=ctx=>{
                if(terrain==null)return;
                var pen=ctx.painter2D;
                foreach(var r in routes)
                {
                    var a=ports==null?PositionOf(r.from):ports[r.from];
                    var b=ports==null?PositionOf(r.to):ports[r.to];
                    if(Math.Abs(a.x-b.x)>180*terrain.Camera.Scale)continue;
                    if(ports!=null)
                    {
                        // Opposing arrows follow parallel tracks instead of hiding one another.
                        var unit=(b-a).normalized;
                        var offset=new Vector2(-unit.y,unit.x)*2.5f;
                        a+=offset;b+=offset;
                    }
                    pen.strokeColor=r.color;
                    pen.lineWidth=r.width;
                    pen.BeginPath();pen.MoveTo(a);pen.LineTo(b);
                    if(mode=="flows" && (b-a).sqrMagnitude>400)
                    {
                        var v=(b-a).normalized;
                        var tip=Vector2.Lerp(a,b,.7f);
                        var side=new Vector2(-v.y,v.x)*5;
                        pen.MoveTo(tip-v*9+side);pen.LineTo(tip);pen.LineTo(tip-v*9-side);
                    }
                    pen.Stroke();
                }
            };
            void Project()
            {
                if(flows!=null)ProjectFlows();
                if(flows!=null || routes.Count>0)layer.MarkDirtyRepaint();
                int count=0;
                foreach(var row in occupied)row.Clear();
                float right=(float)terrain.Camera.Width-278;
                if(outline?.layout.x>0)right=Mathf.Min(right,outline.layout.x-4);
                const float left=485; // 41 rail + 440 report + 4 gap
                bool canMeasure=measure!=null && measure.layout.width>0;
                var camera=terrain.Camera;
                // EarthLabels.StateName prints at LabelCenter on paper. Reserve the
                // larger hover/selection face so moving the pointer never shifts figures.
                // Terrain uses a separate town anchor. World zoom has no state names.
                float paper=1-(float)camera.TerrainMix;
                float unit=Mathf.Clamp((float)camera.Height/1080,.8f,3);
                float fade=paper*Mathf.InverseLerp(4,10,(float)camera.Zoom);
                float offset=paper>=.5f && .88f*fade>=.025f ? 11+3+Mathf.Ceil(22*unit*.65f) : 0;
                for(int i=0;i<values.Length;i++)
                {
                    if(string.IsNullOrEmpty(values[i]))continue;
                    // Route endpoints remain at ports, while text uses the atlas interior anchors.
                    var center=camera.Project(terrain.LabelCenter(i));
                    var pos=new Vector2((float)center.X,(float)center.Y);
                    if(pos.x<left || pos.x>right || pos.y<89 || pos.y>camera.Height-77)continue;
                    // Prefer the space above the name, away from the hover card.
                    pos.y+=pos.y-offset>=89?-offset:offset;
                    if(pos.y>camera.Height-77)continue;
                    if(widths[i]==0 && canMeasure)
                    {
                        float textWidth=measure.MeasureTextSize(values[i],0,VisualElement.MeasureMode.Undefined,
                            0,VisualElement.MeasureMode.Undefined).x;
                        if(textWidth>0)widths[i]=Mathf.Ceil(textWidth)+14;
                    }
                    float width=Mathf.Min(212,widths[i]>0?widths[i]:14+10*values[i].Length);
                    if(width>right-left)continue;
                    pos.x=Mathf.Clamp(pos.x,left+width*.5f,right-width*.5f);
                    var bounds=new Rect(pos.x-width*.5f-2,pos.y-12,width+4,24);
                    int y=(int)(pos.y/24);
                    bool blocked=false;
                    for(int j=y-1;j<=y+1 && j<occupied.Count && !blocked;j++)
                        foreach(var prior in occupied[j])
                            if(bounds.Overlaps(prior)){blocked=true;break;}
                    if(blocked)continue;
                    while(occupied.Count<=y)occupied.Add(new List<Rect>());
                    occupied[y].Add(bounds);
                    if(count==labels.Count)
                    {
                        var label=new Label{pickingMode=PickingMode.Ignore};
                        label.style.position=Position.Absolute;
                        label.style.maxWidth=212;
                        label.style.paddingLeft=label.style.paddingRight=5;
                        label.style.marginLeft=label.style.marginRight=0;
                        label.style.marginTop=label.style.marginBottom=0;
                        label.style.translate=new Translate(Length.Percent(-50),0,0);
                        label.style.overflow=Overflow.Hidden;
                        label.style.textOverflow=TextOverflow.Ellipsis;
                        label.style.whiteSpace=WhiteSpace.NoWrap;
                        label.style.height=22;
                        label.style.fontSize=13;
                        label.style.unityTextAlign=TextAnchor.MiddleCenter;
                        label.style.color=Paper;
                        label.style.backgroundColor=(Color)new Color32(21,31,37,210);
                        if(measure==null)
                        {
                            measure=label;
                            measure.RegisterCallback<GeometryChangedEvent>(MeasureReady);
                        }
                        layer.Add(label);
                        labels.Add(label);
                    }
                    var value=labels[count++];
                    value.style.width=width;
                    value.text=values[i];
                    value.style.display=DisplayStyle.Flex;
                    value.style.left=pos.x;
                    value.style.top=pos.y-11;
                }
                for(int i=count;i<labels.Count;i++)labels[i].style.display=DisplayStyle.None;
            }
            panel.RegisterCallback<AttachToPanelEvent>(_=>{
                if(terrain==null || mapSurface?.panel==null)return;
                mapSurface.Insert(0,layer);
                lensValues=values;
                projectLens=Project;
                if(mode!="political")terrain.SetOverlay(palette);
                // Invalidate the cached draw, retaining the player's camera position and zoom.
                lastFrame=default;
                Project();
            });
            panel.RegisterCallback<DetachFromPanelEvent>(_=>{
                if(lensValues!=values)return;
                layer.RemoveFromHierarchy();
                lensValues=null;
                projectLens=null;
                if(mode!="political")terrain?.SetOverlay(null);
                lastFrame=default;
            });
        }

        async Task CheckHudMapDetails(string path)
        {
            RequirePausedUsa();
            if(Screen.width!=3840 || Screen.height!=2160 || busy)
                throw new InvalidOperationException("Map details require an idle 3840 x 2160 player");
            var campaign=session;
            var orders=session.OrderVersion;
            var day=session.Clock.Next.Index;
            void Verify(string route)
            {
                RequirePausedUsa();
                if(session!=campaign || orders!=session.OrderVersion || day!=session.Clock.Next.Index ||
                    busy || openPanel!=route)throw new InvalidDataException($"Map details expected {route}, found {openPanel}, or campaign changed");
            }
            async Task Shot(string route,string stage,Func<bool> ready=null)
            {
                double until=Time.realtimeSinceStartupAsDouble+30;
                do {await Awaitable.NextFrameAsync();}
                while((busy || openPanel!=route || ready?.Invoke()==false) && Time.realtimeSinceStartupAsDouble<until);
                await Awaitable.EndOfFrameAsync();
                Verify(route);
                if(ready?.Invoke()==false)throw new InvalidDataException("Missing map detail "+stage);
                await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"hud-map-details-"+stage+".png"));
                Verify(route);
            }
            async Task Press(Button button)
            {
                if(button==null || !button.enabledInHierarchy)throw new InvalidDataException("Missing map details button");
                button.GetFirstAncestorOfType<ScrollView>()?.ScrollTo(button);
                await Awaitable.NextFrameAsync();
                await Awaitable.EndOfFrameAsync();
                ClickControl(button,page.panel.Pick(button.worldBound.center));
            }
            Task Return()=>Press(actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Back" && b.enabledInHierarchy));
            bool ActiveMap()=>page.Q<Button>("map-menu")?.ClassListContains("current-seal")==true;
            Desk();
            await Shot("desk","dock");
            if(toolsVisible)await Press(page.Q<Button>("atlas-back"));
            var camera=terrain.Camera;
            // Use the same interior land point as the atlas state-click regression.
            var point=new Ledger.RealEarth.EarthCamera.Point(-77.7,-40.9);
            int state=terrain.Geography.Pick(point);
            camera.Focus(point,14,0);
            DrawAtlas();
            await Awaitable.NextFrameAsync();
            var position=mapSurface.worldBound.center;
            if(state<0 || page.panel.Pick(position)!=mapSurface)throw new InvalidDataException("Map centre blocked");
            var mouse=new Event{type=EventType.MouseDown,button=0,mousePosition=position,clickCount=1};
            using(var down=PointerDownEvent.GetPooled(mouse)){down.target=mapSurface;mapSurface.SendEvent(down);}
            mouse.type=EventType.MouseUp;
            using(var up=PointerUpEvent.GetPooled(mouse)){up.target=mapSurface;mapSurface.SendEvent(up);}
            await Shot("state","selected",()=>atlasSelection==state);
            string expected=(string)setup.Tables["states"][state]["name"];
            if(!page.Query<DropdownField>().ToList().Any(f=>f.value==expected || f.value==expected+" · "+setup.Tables["states"][state]["id"]))
                throw new InvalidDataException("Wrong selected state "+expected);
            await Return();
            await Shot("desk","state-return",()=>page.Q<DropdownField>("atlas-state")?.index==state);
            await Press(page.Q<Button>("map-menu"));
            await Shot("map","modes",ActiveMap);
            await Press(page.Q<Button>("map-unrest"));
            await Shot("lens","turmoil",()=>ActiveMap() && page.Q("map-card-unrest")!=null && lensValues!=null);
            if(page.panel.Pick(position)!=mapSurface)throw new InvalidDataException("Lens blocks map input");
            using(var move=PointerMoveEvent.GetPooled(new Event{type=EventType.MouseMove,mousePosition=position}))
            {
                move.target=mapSurface;
                mapSurface.SendEvent(move);
            }
            await Shot("lens","hover",()=>cardState==state && hoverPeople.text==lensValues[state] &&
                hoverCard.resolvedStyle.display==DisplayStyle.Flex);
            var anchor=camera.Project(terrain.LabelCenter(state));
            var nameCenter=mapSurface.LocalToWorld(new Vector2((float)anchor.X,(float)anchor.Y));
            var figure=page.Q("map-values").Query<Label>().ToList().FirstOrDefault(l=>
                l.resolvedStyle.display==DisplayStyle.Flex && l.text==lensValues[state] &&
                Math.Abs(l.worldBound.center.x-nameCenter.x)<2 && Math.Abs(l.worldBound.center.y-nameCenter.y)<48);
            float halfName=11*Mathf.Clamp((float)camera.Height/1080,.8f,3);
            if(figure==null || figure.worldBound.yMax>nameCenter.y-halfName && figure.worldBound.yMin<nameCenter.y+halfName)
                throw new InvalidDataException("Missing map figure or overlapping selected state name "+expected);
            if(hoverCard.worldBound.Overlaps(outline.worldBound) || page.panel.Pick(hoverCard.worldBound.center)!=mapSurface)
                throw new InvalidDataException("Lens hint blocks the map or outliner");
            using(var leave=PointerLeaveEvent.GetPooled()){leave.target=mapSurface;mapSurface.SendEvent(leave);}
            await Shot("lens","dismissed",()=>cardState<0 && hoverCard.resolvedStyle.display==DisplayStyle.None);
            await Press(page.Q<Button>("map-switch"));
            await Shot("map","switch",()=>lensValues==null && ActiveMap());
            await Press(page.Q<Button>("map-prices"));
            await Shot("lens","prices",()=>page.Q<DropdownField>("map-picker")!=null && lensValues!=null);
            var picker=page.Q<DropdownField>("map-picker");
            if(picker.choices.Count<2 || !picker.enabledInHierarchy)throw new InvalidDataException("No second price good");
            int next=(picker.index+1)%picker.choices.Count;
            picker.index=next;
            await Shot("lens","price-choice",()=>picker.panel==null && page.Q<DropdownField>("map-picker")?.index==next && lensValues!=null);
            await Press(page.Q<Button>("map-switch"));
            await Shot("map","price-return",()=>lensValues==null);
            await Return();
            await Shot("desk","dock-return",()=>!ActiveMap() && page.Q("map-values")==null);
            await Press(page.Q<Button>("world-map"));
            await Shot("desk","world-tools",()=>toolsVisible);
            if(camera.Zoom<=1)throw new InvalidDataException("Already at World zoom");
            await Press(mapTools.Query<Button>().ToList().FirstOrDefault(b=>b.text=="World"));
            await Shot("desk","world",()=>Math.Abs(camera.Zoom-1)<.001);
            await Press(page.Q<Button>("atlas-back"));
            await Shot("desk","world-return",()=>!toolsVisible);
            Debug.Log("Paused HUD map details passed, unchanged orders and day");
        }

        async Task CheckMapModes(string reviewPath=null)
        {
            Pause();
            Desk();
            var day=session.Clock.Next.Index;
            var orders=session.OrderVersion;
            async Task Ready(Func<bool> done,string label)
            {
                double until=Time.realtimeSinceStartupAsDouble+20;
                while(busy || !done()){
                    if(Time.realtimeSinceStartupAsDouble>until)throw new TimeoutException("Map check "+label);
                    await Task.Yield();
                }
                await Task.Yield();
                await Task.Yield();
            }
            async Task Click(Button button)
            {
                if(button==null)throw new InvalidDataException("Missing map control");
                button.GetFirstAncestorOfType<ScrollView>()?.ScrollTo(button);
                await Task.Yield();await Task.Yield();
                ClickControl(button,page.panel.Pick(button.worldBound.center));
            }
            await Ready(()=>page.Q("map-menu")!=null,"dock");
            if(reviewPath!=null)
            {
                int w=Screen.width,h=Screen.height;
                if(!(w==3840 && h==2160 || w==1024 && h==768))
                    throw new InvalidDataException($"Unexpected map review size {w} x {h}");
                Task Save(string stage)=>CaptureInterface(Path.Combine(Path.GetDirectoryName(reviewPath),
                    $"hud-map-review-{w}x{h}-{stage}.png"));
                void ClearOf(VisualElement a,VisualElement b,string stage)
                {
                    if(a==null || b==null || !(a.worldBound.width>0 && a.worldBound.height>0 &&
                        b.worldBound.width>0 && b.worldBound.height>0) || a.worldBound.Overlaps(b.worldBound))
                        throw new InvalidDataException($"Missing or overlapping map controls: {stage}");
                }
                if(toolsVisible)await Click(page.Q<Button>("atlas-back"));
                await Click(page.Q<Button>("world-map"));
                await Ready(()=>toolsVisible && mapTools.layout.height>0,"tools");
                ClearOf(mapTools,outline,"tools and outliner");
                foreach(var control in mapTools.Children())
                    ClearOf(control,outline,"tool and outliner "+control.name);
                ClearOf(page.Q("world-map"),page.Q("map-menu").parent,"tools button and dock");
                await Save("tools");
                await Click(page.Q<Button>("atlas-back"));
                await Ready(()=>!toolsVisible,"hide tools");
                await Click(page.Q<Button>("map-menu"));
                await Ready(()=>openPanel=="map" && page.Q("map-unrest")!=null,"menu");
                var menu=page.Q<Button>("map-unrest").GetFirstAncestorOfType<ScrollView>();
                ClearOf(menu,page.Q("map-menu").parent,"menu and dock");
                await Save("menu");
                if(page.Q("map-famine")!=null)throw new InvalidDataException("Retired map mode");
                await Click(page.Q<Button>("map-living"));
                await Ready(()=>page.Q("map-card-living")!=null && lensValues!=null,"Standard of Living");
                await Save("living");
                Back();
                await Ready(()=>openPanel=="map" && lensValues==null && page.Q("map-unrest")!=null,"return from living standards");
                await Click(page.Q<Button>("map-unrest"));
                await Ready(()=>page.Q("map-card-unrest")!=null && lensValues!=null,"Turmoil");
                await Save("turmoil");
                var layer=page.Q("map-values");
                var figures=layer.Query<Label>().ToList().Where(l=>l.resolvedStyle.display==DisplayStyle.Flex &&
                    l.visible && l.worldBound.width>0 && l.worldBound.height>0).ToList();
                if(figures.Count==0)throw new InvalidDataException("No visible Turmoil figures");
                foreach(var figure in figures)
                {
                    ClearOf(figure,outline,"Turmoil and outliner");
                    ClearOf(figure,page.Q("map-card-unrest"),"Turmoil and report");
                    if(!lensValues.Contains(figure.text) || !mapSurface.worldBound.Contains(figure.worldBound.center))
                        throw new InvalidDataException("Stale or offscreen Turmoil figure");
                }
                Back();
                await Ready(()=>openPanel=="map" && lensValues==null && layer.panel==null,"return to menu");
                await Save("back");
                Back();
                await Ready(()=>openPanel=="desk" && page.Q("world-map")!=null,"return to desk");
                if(Environment.GetEnvironmentVariable("LEDGER_UI_DESK_HOVER")=="1")
                {
                    var campaign=session;
                    var camera=terrain.Camera;
                    var opening=(camera.X,camera.South,camera.Zoom);
                    void VerifyDesk()
                    {
                        if(session!=campaign || day!=session.Clock.Next.Index || orders!=session.OrderVersion ||
                            speed!=0 || busy || openPanel!="desk" || toolsVisible || lensValues!=null ||
                            projectLens!=null || page.Q("map-values")!=null || (camera.X,camera.South,camera.Zoom)!=opening)
                            throw new InvalidDataException("Plain desk hover changed campaign, camera or map mode");
                    }
                    VerifyDesk();
                    var point=new Ledger.RealEarth.EarthCamera.Point(-79,-35.6);
                    int nc=terrain.Geography.Pick(point);
                    if(nc<0 || (string)setup.Tables["states"][nc]["name"]!="North Carolina" ||
                        atlasOwners[nc]<0 || (string)setup.Tables["nations"][atlasOwners[nc]]["id"]!="usa")
                        throw new InvalidDataException("Expected USA North Carolina at desk review point");
                    var projected=camera.Project(point);
                    var position=mapSurface.LocalToWorld(new Vector2((float)projected.X,(float)projected.Y));
                    if(!mapSurface.worldBound.Contains(position) || page.panel.Pick(position)!=mapSurface)
                        throw new InvalidDataException($"North Carolina blocked at {position} on {w} x {h} desk");
                    using(var move=PointerMoveEvent.GetPooled(new Event{type=EventType.MouseMove,mousePosition=position}))
                    {
                        move.target=mapSurface;
                        mapSurface.SendEvent(move);
                    }
                    await Ready(()=>terrain.HoveredState==nc && cardState==nc &&
                        hoverCard.resolvedStyle.display==DisplayStyle.Flex && hoverCard.layout.height>0,"plain North Carolina hover");
                    await Save("desk-NC");
                    VerifyDesk();
                    var bounds=hoverCard.worldBound;
                    var words=hoverCard.Query<Label>().ToList().Where(l=>l.visible && l.resolvedStyle.display==DisplayStyle.Flex &&
                        l.resolvedStyle.opacity>0 && l.worldBound.width>0 && l.worldBound.height>0 && bounds.Overlaps(l.worldBound))
                        .Select(l=>l.text??"").ToArray();
                    string country=AtlasCountry(atlasOwners[nc]);
                    if(terrain.HoveredState!=nc || cardState!=nc || !hoverCard.visible || hoverCard.resolvedStyle.opacity<=0 ||
                        !words.Any(text=>text.Contains("North Carolina")) || !words.Any(text=>text.Contains(country)) ||
                        hoverCard.pickingMode!=PickingMode.Ignore || hoverCard.Query<VisualElement>().ToList().Any(e=>e.pickingMode!=PickingMode.Ignore) ||
                        page.panel.Pick(bounds.center)!=mapSurface || bounds.Contains(position) ||
                        !mapSurface.worldBound.Contains(bounds.min) || !mapSurface.worldBound.Contains(bounds.max) ||
                        bounds.yMin<Mathf.Max(barMetrics.parent.worldBound.yMax,barWheel.parent.worldBound.yMax)-.5f)
                        throw new InvalidDataException($"Invalid plain hover at {position}, card {bounds}, text {string.Join(" / ",words)}");
                    ClearOf(hoverCard,outline,"plain hover and outliner");
                    ClearOf(hoverCard,page.Q("map-menu").parent,"plain hover and dock");
                    using(var leave=PointerLeaveEvent.GetPooled()){leave.target=mapSurface;mapSurface.SendEvent(leave);}
                    await Ready(()=>cardState<0 && hoverCard.resolvedStyle.display==DisplayStyle.None,"plain hover dismissal");
                    VerifyDesk();
                    Debug.Log($"Plain desk hover North Carolina, {country}, pointer {position}, card {bounds}, dismissed on leave");
                }
                if(Environment.GetEnvironmentVariable("LEDGER_UI_LENS_HOVERS")=="1")
                {
                    var dock=page.Q<Button>("map-menu").parent;
                    var seals=dock.Children().OfType<Button>().ToArray();
                    string[] titles={"Map","National paths","Construction","Politics","Diplomacy","Trade"};
                    if(toolsVisible || seals.Length!=titles.Length)throw new InvalidDataException("Expected six lenses with map tools hidden");
                    void MoveLens(VisualElement target)
                    {
                        using var move=PointerMoveEvent.GetPooled();
                        move.target=target;
                        target.SendEvent(move);
                    }
                    async Task DismissLens(string label)
                    {
                        MoveLens(dock);
                        double deadline=Time.realtimeSinceStartupAsDouble+2;
                        while(page.Q("native-hint")!=null && Time.realtimeSinceStartupAsDouble<deadline)await Task.Yield();
                        if(page.Q("native-hint")!=null)throw new InvalidDataException("Lens hint stayed open "+label);
                    }
                    await DismissLens("before first lens");
                    for(int slot=0;slot<titles.Length;slot++)
                    {
                        var seal=seals[slot];
                        string title=titles[slot];
                        var icon=seal.Q<Image>();
                        if(seal.tooltip!=title || !seal.enabledInHierarchy || icon?.image==null || !icon.visible)
                            throw new InvalidDataException("Missing lens or icon "+title);
                        var rect=seal.worldBound;
                        var rim=new Vector2(rect.xMin+rect.width*.07f,rect.center.y);
                        foreach(bool center in new[]{true,false})
                        {
                            var point=center?icon.worldBound.center:rim;
                            var hit=page.panel.Pick(point);
                            string probe=title+(center?" icon":" rim");
                            if(hit==null || hit!=seal && !seal.Contains(hit) || !center && icon.worldBound.Contains(point))
                                throw new InvalidDataException($"Blocked lens {probe} at {point}");
                            double start=Time.realtimeSinceStartupAsDouble;
                            MoveLens(hit);
                            await Awaitable.NextFrameAsync();
                            await Awaitable.EndOfFrameAsync();
                            var hint=page.Q("native-hint");
                            ClearOf(hint,dock,probe+" hint and dock");
                            if(!hint.visible || hint.resolvedStyle.opacity<=0 ||
                                !page.worldBound.Contains(hint.worldBound.min) || !page.worldBound.Contains(hint.worldBound.max) ||
                                !hint.Query<Label>().ToList().Any(l=>l.visible && l.text==title && l.worldBound.width>0 && l.worldBound.height>0))
                                throw new InvalidDataException("Missing or clipped lens hint "+probe);
                            Debug.Log($"Lens {probe} at {point}, hint {hint.worldBound}, dock {dock.worldBound}, checked after {(Time.realtimeSinceStartupAsDouble-start)*1000:F1} ms");
                            if(center)await Save("lens-"+title.ToLowerInvariant().Replace(' ','-'));
                            await DismissLens(probe);
                            if(toolsVisible || openPanel!="desk" || speed!=0 || day!=session.Clock.Next.Index || orders!=session.OrderVersion)
                                throw new InvalidDataException("Lens hover changed campaign "+probe);
                        }
                    }
                }
                if(Environment.GetEnvironmentVariable("LEDGER_UI_LENS_LINKS")=="1")
                {
                    var campaign=session;
                    var links=new[]{("Map","map"),("National paths","paths"),("Construction","planner"),
                        ("Politics","laws"),("Diplomacy","diplomacy"),("Trade","trade")};
                    void VerifyLink(string route,string title)
                    {
                        if(session!=campaign || busy || openPanel!=route || speed!=0 || day!=session.Clock.Next.Index ||
                            orders!=session.OrderVersion || (route=="desk" && page.Q("atlas-state")==null))
                            throw new InvalidDataException($"Lens expected paused {route}, found {openPanel} or campaign changed");
                        var dock=page.Q<Button>("map-menu")?.parent;
                        // The planner replaces the lenses with its own controls. Laws uses the wide report.
                        if(route=="planner" && page.Q("plans")==null)
                            throw new InvalidDataException("Missing construction planner controls");
                        if(dock==null && (route=="planner" || route=="laws"))return;
                        if(dock==null || !dock.visible || dock.resolvedStyle.display==DisplayStyle.None)
                            throw new InvalidDataException("Missing lens dock on "+route);
                        var seals=dock.Children().OfType<Button>().ToArray();
                        if(!seals.Select(b=>b.tooltip).SequenceEqual(links.Select(link=>link.Item1)) ||
                            seals.Any(b=>b.ClassListContains("current-seal")!=(b.tooltip==title)))
                            throw new InvalidDataException("Unexpected lens selection on "+route);
                    }
                    VerifyLink("desk",null);
                    foreach(var (title,route) in links)
                    {
                        var seal=page.Q<Button>("map-menu").parent.Children().OfType<Button>().Single(b=>b.tooltip==title);
                        await Click(seal);
                        await Ready(()=>openPanel==route && activeVisit?.route==route,"open "+title);
                        if(route=="planner")await WaitForForecast();
                        VerifyLink(route,title);
                        await Save("link-"+route);
                        VerifyLink(route,title);
                        await Click(actions.Query<Button>().ToList().FirstOrDefault(b=>b.tooltip=="Back" && b.enabledInHierarchy));
                        await Ready(()=>openPanel=="desk" && page.Q("map-menu")!=null,"return from "+title);
                        VerifyLink("desk",null);
                        Debug.Log($"Lens {title} opened {route} and returned to desk with unchanged day and orders");
                    }
                }
                await Save("desk");
                if(speed!=0 || day!=session.Clock.Next.Index || orders!=session.OrderVersion ||
                    projectLens!=null || page.Q("map-values")!=null)
                    throw new InvalidDataException("Map review changed campaign or retained overlay");
                Debug.Log($"Map review passed at {w} x {h}, {figures.Count} Turmoil figures");
                return;
            }
            await Click(page.Q<Button>("map-menu"));
            await Ready(()=>openPanel=="map","menu");
            if(terrain==null)
            {
                await Click(page.Q<Button>("map-prices"));
                await Ready(()=>page.Q("map-card-prices")!=null,"prices without Earth");
                if(lensValues!=null || page.Q("map-values")!=null || page.Q("map-picker")==null)
                    throw new InvalidDataException("Expected a price card without an Earth overlay");
                Desk();
                await Ready(()=>openPanel=="desk","return without Earth");
                return;
            }
            if(MapModes.Length!=27 || MapModes.Any(m=>page.Q<Button>("map-"+m.id)==null))
                throw new InvalidDataException("Incomplete map menu");
            var path=Environment.GetEnvironmentVariable("LEDGER_UI_CAPTURE");
            async Task Capture(string mode)
            {
                if(string.IsNullOrEmpty(path))return;
                if(Screen.width!=3840 || Screen.height!=2160)
                    throw new InvalidDataException($"Map capture needs 3840 x 2160, got {Screen.width} x {Screen.height}");
                await CaptureInterface(Path.Combine(Path.GetDirectoryName(path),"map-"+mode+".png"));
            }
            void CheckLayer(string mode)
            {
                var card=page.Q("map-card-"+mode);
                var layer=page.Q("map-values");
                if(card==null || layer==null || page.Query<VisualElement>("map-values").ToList().Count!=1 ||
                    lensValues.Length!=terrain.Geography.Ids.Count || lensValues.Any(string.IsNullOrWhiteSpace))
                    throw new InvalidDataException("Missing map values or wrong state count for "+mode);
                var legend=card.Query<Label>().ToList().Where(l=>l.name?.StartsWith("map-count-")==true).ToList();
                int total=legend.Sum(l=>int.Parse(l.text,System.Globalization.NumberStyles.Integer|System.Globalization.NumberStyles.AllowThousands));
                bool nations=mode is "relations" or "confidence" or "orbits";
                int expected=nations?atlasOwners.Where(n=>n>=0).Distinct().Count():lensValues.Length;
                if(legend.Count==0 || total!=expected)
                    throw new InvalidDataException($"Map key for {mode} counted {total} of {expected}");
                var labels=layer.Query<Label>().ToList().Where(l=>l.style.display.value==DisplayStyle.Flex).ToList();
                var values=new HashSet<string>(lensValues);
                if(labels.Count==0 || labels.Any(l=>!values.Contains(l.text)))
                    throw new InvalidDataException("Map labels missing or stale for "+mode);
            }
            foreach(var mode in MapModes)
            {
                await Click(page.Q<Button>("map-"+mode.id));
                await Ready(()=>openPanel=="lens" && lensValues!=null,mode.id);
                CheckLayer(mode.id);
                if(mode.id is "prices" or "railways" or "flows")await Capture(mode.id);
                if(mode.id=="relations")
                {
                    const string prefix="map-country-";
                    var foreign=page.Query<Button>().ToList().First(b=>b.name?.StartsWith(prefix)==true && b.name!=prefix+nation);
                    string target=foreign.name.Substring(prefix.Length);
                    string expectedName=(string)setup.Tables.Find("nations",target)["name"];
                    await Click(foreign);
                    await Ready(()=>openPanel=="diplomacy" && lensValues==null,"foreign nation");
                    if(!page.Query<DropdownField>().ToList().Any(f=>f.value?.StartsWith(expectedName+"   ",StringComparison.Ordinal)==true))
                        throw new InvalidDataException("Wrong diplomacy target for "+expectedName);
                    Back();
                    await Ready(()=>openPanel=="lens" && lensValues!=null,"relations return");
                    await Click(page.Q<Button>(prefix+nation));
                    await Ready(()=>page.Q("national-overview")!=null && lensValues==null,"home nation");
                    Back();
                    await Ready(()=>openPanel=="lens" && lensValues!=null,"home return");
                    CheckLayer(mode.id);
                }
                var previousLayer=page.Q("map-values");
                await Click(page.Q<Button>("map-switch"));
                await Ready(()=>openPanel=="map","clear "+mode.id);
                if(lensValues!=null || projectLens!=null || previousLayer.panel!=null || page.Q("map-values")!=null)
                    throw new InvalidDataException("Stale map layer after "+mode.id);
            }
            await Click(page.Q<Button>("map-prices"));
            await Ready(()=>lensValues!=null,"prices");
            var picker=page.Q<DropdownField>("map-picker");
            int index=(picker.index+1)%picker.choices.Count;
            picker.index=index;
            await Ready(()=>picker.panel==null && lensValues!=null,"good");
            var comparison=page.Q<DropdownField>("map-reference");
            comparison.index=1;
            await Ready(()=>comparison.panel==null && lensValues!=null,"capital");
            await Click(page.Query<Button>().ToList().First(b=>b.name?.StartsWith("map-state-")==true));
            await Ready(()=>openPanel=="state" && lensValues==null,"state");
            Back();
            await Ready(()=>openPanel=="lens" && lensValues!=null,"restore");
            if(page.Q<DropdownField>("map-picker").index!=index || page.Q<DropdownField>("map-reference").index!=1)
                throw new InvalidDataException("Map selection lost");
            await Click(page.Q<Button>("map-switch"));
            await Ready(()=>openPanel=="map" && lensValues==null,"switch");
            await Click(page.Q<Button>("map-room"));
            await Ready(()=>openPanel=="lens" && lensValues!=null && page.Q("map-reference")==null,"room");
            Desk();
            await Ready(()=>page.Q("atlas-state")!=null && lensValues==null,"desk");
            if(day!=session.Clock.Next.Index || orders!=session.OrderVersion || page.Q("map-values")!=null)
                throw new InvalidDataException("Map check changed campaign or retained overlay");
            Debug.Log("All 27 map legends, labels, state counts, overlay cleanup, prices, comparison, state, Back, room and political reset passed while paused");
        }
    }
}
