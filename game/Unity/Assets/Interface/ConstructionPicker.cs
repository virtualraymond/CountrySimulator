using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.UIElements;

namespace Ledger.Player
{
    public sealed partial class CampaignScreen
    {
        static readonly Color PickerPaint=new Color(.80f,.82f,.90f);
        static readonly EventCallback<PointerLeaveEvent> RestorePickerPaint=e=>
            ((Button)e.currentTarget).style.unityBackgroundImageTintColor=PickerPaint;

        // Paint over the existing control so its caption, hit target and modifier bindings survive.
        static void PickerOrderArt(TextElement control,bool available)
        {
            var face=Painting(available?"cq-face-normal":"cq-face-disabled");
            var rim=Painting(available?"cq-rim-normal":"cq-rim-disabled");
            var mark=Painting(available?"cq-plus":"cq-cross");
            if(face==null || rim==null || mark==null)return;
            var surface=new VisualElement {pickingMode=PickingMode.Ignore};
            surface.style.position=Position.Absolute;
            surface.style.left=surface.style.right=0;
            surface.style.top=surface.style.bottom=0;
            surface.style.alignItems=Align.Center;
            surface.style.justifyContent=Justify.Center;
            surface.style.backgroundImage=face;
            control.Add(surface);
            var frame=new VisualElement {pickingMode=PickingMode.Ignore};
            frame.style.position=Position.Absolute;
            frame.style.left=frame.style.right=frame.style.top=frame.style.bottom=0;
            frame.style.backgroundImage=rim;
            surface.Add(frame);
            var icon=new Image {image=mark,scaleMode=ScaleMode.ScaleToFit,pickingMode=PickingMode.Ignore};
            icon.style.width=icon.style.height=available?14:11;
            surface.Add(icon);
            control.style.color=Color.clear;
            control.style.textShadow=new TextShadow();
            if(!available)return;
            Edge(control,Color.clear,0,3);
            control.style.backgroundImage=StyleKeyword.None;
            control.style.backgroundColor=Color.clear;
            var hover=Painting("cq-face-hover")??face;
            var pressed=Painting("cq-face-pressed")??face;
            var focus=Painting("cq-rim-focus")??rim;
            var selected=Painting("cq-rim-selected")??focus;
            bool inside=false,down=false;
            void Refresh()
            {
                surface.style.backgroundImage=inside?(down?pressed:hover):face;
                frame.style.backgroundImage=inside?(down?selected:focus):rim;
            }
            control.RegisterCallback<PointerEnterEvent>(_=>{inside=true;Refresh();});
            control.RegisterCallback<PointerLeaveEvent>(_=>{inside=false;Refresh();});
            control.RegisterCallback<PointerDownEvent>(e=>{if(e.button==0){down=true;Refresh();}},TrickleDown.TrickleDown);
            control.RegisterCallback<PointerUpEvent>(_=>{down=false;Refresh();},TrickleDown.TrickleDown);
            control.RegisterCallback<PointerCaptureOutEvent>(_=>{down=false;Refresh();});
        }

        // The outline appends new levels only. Picker totals also subtract removed published rows.
        readonly Dictionary<(string type,string state),double> levelChanges=new Dictionary<(string,string),double>();
        JArray publishedWaiting;
        string pickerNation;
        readonly Dictionary<(string type,string state),double> submittedLevels = new Dictionary<(string,string),double>();
        readonly Dictionary<(string group,string state),double> pendingRoom = new Dictionary<(string,string),double>();
        readonly Dictionary<(string type,string state),double> knownRoom = new Dictionary<(string,string),double>();
        string[] quotedStates=Array.Empty<string>();
        int pickerOrders=-1;
        CampaignSession pickerSession;
        int pickerWeek;

        void SyncBuildOrders(int week,JArray waiting=null)
        {
            if(pickerSession!=session || pickerWeek!=week || pickerNation!=nation)
            {
                knownRoom.Clear();
                quotedStates=Array.Empty<string>();
                pickerSession=session;
                pickerWeek=week;
                pickerNation=nation;
                publishedWaiting=null;
                pickerOrders=-1;
            }
            // Detach just the national waiting list, never retain its full report or mutate it.
            if(publishedWaiting==null && waiting!=null)
            {
                publishedWaiting=(JArray)waiting.DeepClone();
                pickerOrders=-1;
            }
            if(pickerOrders==session.OrderVersion)return;
            pickerOrders=session.OrderVersion;
            submittedLevels.Clear();
            levelChanges.Clear();
            pendingRoom.Clear();

            void Count(JToken row,double count)
            {
                string id=(string)row["state"],type=(string)row["type"];
                if(count>0)
                {
                    submittedLevels.TryGetValue((type,id),out double sent);
                    submittedLevels[(type,id)]=sent+count;
                }
                levelChanges.TryGetValue((type,id),out double change);
                levelChanges[(type,id)]=change+count;
                if((int?)row["leg"]>=0)return;
                var key=(Ledger.Simulation.BuildingViews.RoomGroup(type),id);
                pendingRoom.TryGetValue(key,out double occupied);
                pendingRoom[key]=occupied+count;
            }

            // An index identifies a row only after all earlier moves, front inserts and removals.
            // Without a published baseline, reserve additions but never infer a cancellation size.
            bool replay=publishedWaiting!=null && session.PendingOrders.Any(cmd=>
                (string)cmd["nation"]==nation && (string)cmd["kind"]=="state_build_cancel");
            var rows=replay?publishedWaiting.OfType<JObject>().ToList():null;
            foreach(var order in session.PendingOrders)
            {
                if((string)order["nation"]!=nation || !(order["args"] is JObject args))continue;
                string kind=(string)order["kind"];
                if(!replay)
                {
                    if(kind=="state_build" && args["type"]?.Type==JTokenType.String && args["state"]?.Type==JTokenType.String)
                        Count(args,(double?)args["size"]??1);
                    continue;
                }
                if(kind!="state_build" && kind!="state_build_cancel" && !(kind=="state_build_move" && args["site"]==null))continue;
                var removed=kind=="state_build_cancel" && (int?)args["index"] is int index && (uint)index<(uint)rows.Count
                    ?rows[index]:null;
                int before=rows.Count;
                ApplyConstructionEdit(null,rows,order);
                // Only a validated removal of a published row frees already-quoted capacity.
                if(rows.Count<before && removed?.Parent==publishedWaiting && (double?)removed["size"] is double size && size>0)
                    Count(removed,-size);
            }
            if(replay)foreach(var row in rows)if(row.Parent==null)Count(row,(double)row["size"]);
        }

        double ChangedLevels(string type)=>levelChanges.Where(x=>x.Key.type==type).Sum(x=>x.Value);

        double PendingRoom(string type,string state)
        {
            pendingRoom.TryGetValue((Ledger.Simulation.BuildingViews.RoomGroup(type),state),out double sent);
            return sent;
        }

        static string RoomReason(string reason,JToken estimate,double? room,double reserved)
        {
            if(reason!=null && reason!="no_room")return reason;
            if((double?)estimate?["cap"]==0 || room<1)return "no_room";
            // A previously full quote can reopen only with a proven net release and a whole free level.
            if(reserved<0 && room>=1)return null;
            return (string)estimate?["hold"]=="limit"?"no_room":reason;
        }

        internal void RememberBuildRoom(JObject q)
        {
            if((int?)q["week"]!=session.DisplayDay.Week)return;
            SyncBuildOrders(session.DisplayDay.Week,q["queue"] as JArray);
            if(!(q["states"] is JArray states))return;
            quotedStates=states.Select(s=>(string)s["state"]).ToArray();
            foreach(var state in states)
            {
                if(state["choices"] is JArray choices)
                    foreach(var quote in choices)Remember(quote);
                else if(state["type"]!=null)Remember(state);
                void Remember(JToken quote)
                {
                    if((double?)quote["room"] is double room)
                        knownRoom[((string)quote["type"],(string)state["state"])]=room;
                }
            }
        }

        void CheckBuildRoom(Button button,string type,string state)
        {
            bool Full(string id)=>knownRoom.TryGetValue((type,id),out double room) && room-PendingRoom(type,id)+1e-9<1;
            // National orders can use another state. An unknown or uncapped location stays available.
            if(state!=null)
            {
                if(!Full(state))return;
                button.tooltip="No room for another level here. Existing and queued projects count toward the limit.";
            }
            else
            {
                if(quotedStates.Length==0)return;
                foreach(string id in quotedStates)if(!Full(id))return;
                button.tooltip="No room for another level in any state. Existing and queued projects count toward the limit.";
            }
            button.style.backgroundImage=Painting("action-unavailable");
            button.SetEnabled(false);
        }

        void RefreshBuildRoom()
        {
            page.Query<Button>(className:"state-build-seal").ForEach(b=>{
                if(b.enabledSelf && b.userData is ValueTuple<string,string> key)CheckBuildRoom(b,key.Item1,key.Item2);
            });
        }

        static string WeeklyEstimate(JToken quote)
        {
            if(!((double?)quote?["cost"] is double cost) || !((double?)quote["weeks"] is double weeks) || weeks<=0)return null;
            return $"About £{cost/weeks:N2} per week for one "+((int?)quote["leg"]!=null?"rail project":"level")+" at full pace";
        }

        static double? ExpansionEarnings(JObject expansion,double existing)
        {
            if(!((double?)expansion?["bal"] is double balance))return null;
            double drop=-(double?)expansion["impact"]??Math.Max(0,((double?)expansion["balNo"]??balance)-balance)*existing;
            return balance-drop;
        }

        Button BuildSeal(VisualElement row,string type,string state,string hint,int diameter)
        {
            bool ten=false,front=false;
            var button=Seal(row,session.Ended?"action-unavailable":"action-build",hint+" · Ctrl for ten levels · Alt for first in queue",diameter,()=>{
                DirectBuild(type,state,ten?10:1,front);
                ten=front=false;
            });
            // Clickable matches the complete modifier set before invoking the build action.
            void Allow(EventModifiers modifiers)=>button.clickable.activators.Add(
                new ManipulatorActivationFilter {button=MouseButton.LeftMouse,modifiers=modifiers});
            Allow(EventModifiers.Control);
            Allow(EventModifiers.Alt);
            Allow(EventModifiers.Control|EventModifiers.Alt);
            button.RegisterCallback<PointerDownEvent>(e=>{
                if(e.button==0){ten=e.ctrlKey;front=e.altKey;}
            },TrickleDown.TrickleDown);
            button.RegisterCallback<NavigationSubmitEvent>(_=>{ten=front=false;},TrickleDown.TrickleDown);
            button.RegisterCallback<KeyDownEvent>(_=>{ten=front=false;});
            button.SetEnabled(!session.Ended);
            if(!session.Ended)
            {
                SyncBuildOrders(session.DisplayDay.Week);
                button.AddToClassList("state-build-seal");
                button.userData=(type,state);
                CheckBuildRoom(button,type,state);
            }
            return button;
        }

        static string PickerMineral(string id)=>id switch {
                "rubberp"=>"rubber","coalmine"=>"coal","ironmine"=>"iron","goldmine"=>"gold",
                "silvermine"=>"silver","sulfurpit"=>"sulphur","derrick"=>"oil","coppermine"=>"copper",_=>null};

        static string DepositLevels(string type,JToken investor,double built,double queued,bool compact=false)
        {
            if(!(investor?["deposit"] is JObject deposit) || !(PickerMineral(type) is string good) ||
                (string)deposit["good"]!=good || !((double?)investor["cap"] is double cap) || cap<=0)return null;
            string levels=$"{built:0.##}"+(queued>0?$" +{queued:0.##}":"");
            string denominator="/"+cap.ToString("G");
            return levels+(compact && levels.Length+denominator.Length>9?"\n":"")+denominator;
        }

        string MissingBuildingResource(string id,JObject[] states)
        {
            if(states.Length==0)return null;
            string mineral=PickerMineral(id);
            if(mineral!=null)
            {
                if(states.Any(s=>s["deposits"]?.Any(d=>(string)d["good"]==mineral && (double?)d["known"]>0)==true))return null;
                return "a "+((string)setup.Tables.Find("goods",mineral)?["name"]??mineral)+" deposit";
            }
            string crop=id switch {
                "cottonp"=>"cotton","sugarp"=>"sugar","tobaccop"=>"tobacco","teap"=>"tea",
                "coffeep"=>"coffee","silkp"=>"silk","vineyard"=>"vine","stock"=>"pasture",_=>null};
            string slot=crop!=null?"arable":id switch {
                "farm" or "opiump" or "orchard"=>"arable","timbercamp"=>"forest","fishery"=>"fish",_=>null};
            if(slot==null || states.Any(s=>(double?)s["slots"]?[slot]>0 &&
                (crop==null || s["crops"]?.Values<string>().Contains(crop)==true)))return null;
            if(crop!=null)return crop=="pasture"?crop:"land and climate for "+crop;
            return slot=="fish"?"fishing waters":slot=="arable"?"arable land":slot;
        }

        static string FixedBuildingNote(string id)=>id switch {
            "school"=>"Schools cannot be built or demolished. The Schools institution sets each state’s teaching staff monthly according to its number of children.",
            "trade_centre"=>"Every state has one trade centre. Its size changes monthly with the goods its routes carry. It cannot be built or demolished.",
            _=>null};

        // Same one-level quote and ordering as the browser's directbuild and stateRows.
        async void DirectBuild(string type,string state=null,int size=1,bool front=false,bool received=false,VisualElement receipt=null)
        {
            string title=(string)setup.Tables.Find("buildings",type)?["name"]??type;
            void Note(string message,bool blocked,bool receiving=false)
            {
                page.Q("build-notice")?.RemoveFromHierarchy();
                var toast=new VisualElement{name="build-notice"};
                toast.style.position=Position.Absolute;
                toast.style.right=24;
                toast.style.bottom=24;
                toast.style.width=370;
                toast.style.backgroundColor=(Color)new Color32(31,46,53,255);
                toast.style.paddingLeft=toast.style.paddingRight=10;
                Edge(toast,Brass);
                Text(toast,title,16,true);
                Text(toast,message,14);
                var links=Row(toast);
                if(receiving)receipt=toast;
                else if(blocked)Control(links,"Choose a state",()=>{Plan(type);});
                else Control(links,"Construction queue",()=>Open("construction"));
                Control(links,"Close",toast.RemoveFromHierarchy);
                Decorate(toast);
                page.Add(toast);
                toast.schedule.Execute(toast.RemoveFromHierarchy).StartingIn(8000);
            }
            if(!received && !session.Ended && FixedBuildingNote(type)==null)
            {
                int ahead=queuedActions.Count;
                string message=state==null?"Order received. Choosing a site…":"Order received.";
                if(ahead>0)message+=ahead==1?" 1 order ahead.":$" {ahead} orders ahead.";
                Note(message,false,true);
            }
            if(QueueAction(()=>DirectBuild(type,state,size,front,true,receipt)))return;
            if(session.Ended){Note("Construction orders are unavailable right now.",true);return;}
            if(FixedBuildingNote(type)!=null){receipt?.RemoveFromHierarchy();Plan(type,state);return;}
            var active=session;
            busy=true;
            try
            {
                SyncBuildOrders(active.Clock.Next.Week);
                JToken plan=null;
                JToken choices;
                if(type=="construction")
                    choices=await System.Threading.Tasks.Task.Run(()=>active.SectorChoices(state));
                else
                {
                    plan=await System.Threading.Tasks.Task.Run(()=>active.DirectPlan(type,state));
                    choices=plan["states"];
                }
                if(this==null || session!=active || active.Ended || active.Clock.Next.Week!=pickerWeek)return;
                SyncBuildOrders(pickerWeek,plan?["queue"] as JArray);
                var investors=(plan?["investors"] as JObject)?["states"] as JArray??new JArray();
                var estimates=investors.ToDictionary(x=>(string)x["state"]);
                if(type!="construction" && state==null && quotedStates.Length==0)quotedStates=choices.Select(x=>(string)x["state"]).ToArray();
                var rows=choices.Select(x=>{
                    string id=(string)x["state"];
                    estimates.TryGetValue(id,out var estimate);
                    levelChanges.TryGetValue((type,id),out var sent);
                    double? capacity=(double?)estimate?["room"]??(double?)x["room"];
                    if(capacity.HasValue)knownRoom[(type,id)]=capacity.Value;
                    double reserved=PendingRoom(type,id);
                    double room=Math.Floor((capacity??double.PositiveInfinity)-reserved+1e-9);
                    double existing=((double?)x["built"]??0)+((double?)x["queued"]??0)+((double?)x["building"]??0)+sent;
                    double earn=ExpansionEarnings(estimate?["expand"] as JObject,existing)??(double?)estimate?["bal"]??double.NegativeInfinity;
                    string why=(string)x["reason"];
                    why=RoomReason(why,estimate,capacity.HasValue?room:(double?)null,reserved);
                    return new {id,name=(string)setup.Tables.Find("states",id)?["name"]??id,why,earn,room,leg=(int?)x["leg"]};
                }).Where(x=>state==null||x.id==state).OrderByDescending(x=>x.why==null).ThenByDescending(x=>x.earn).ThenBy(x=>x.name);
                var best=rows.FirstOrDefault();
                if(best==null||best.why!=null)
                {
                    RefreshBuildRoom();
                    Note(best==null?"No eligible state.":best.name+" · "+best.why.Replace('_',' '),true);
                    return;
                }
                double count=Math.Min(Math.Max(1,size),best.room);
                var args=new JObject {["type"]=type,["state"]=best.id,["size"]=count};
                if(best.leg.HasValue)args["leg"]=best.leg.Value;
                if(front)args["front"]=true;
                session.Issue(JObject.FromObject(new {kind="state_build",nation,args}));
                SyncBuildOrders(active.Clock.Next.Week);
                RefreshBuildRoom();
                BuildSubmitted?.Invoke();
                lastOutline=null;UpdateOutline();
                pending=$"Added {title} × {count:0} in {best.name} to the queue.";
                Note(pending,false);
            }
            catch(Exception error){if(this!=null && session==active)Note(error.Message,true);}
            finally
            {
                receipt?.RemoveFromHierarchy();
                Ready();
            }
        }

        Action<int> plannerPreview;

        VisualElement ExpansionCard(string type,string name,string place,JToken quote,JToken investor,
            string reason,double built,double queued,double size,double? room,double? earnings)
        {
            var tip=new VisualElement {name="expansion-forecast",pickingMode=PickingMode.Ignore};
            var s=tip.style;
            s.position=Position.Absolute;
            s.width=354;
            s.paddingLeft=s.paddingRight=14;
            s.paddingTop=s.paddingBottom=11;
            s.backgroundColor=(Color)new Color32(39,34,33,253);
            Edge(tip,new Color32(146,117,72,255),1,3);
            Color green=new Color32(147,211,140,255),red=new Color32(237,133,109,255),
                cream=new Color32(233,222,195,255),muted=new Color32(181,173,157,255);
            string Money(double v)=>Math.Abs(v)<.005?"£0.00":(v<0?"−£":"+£")+Math.Abs(v).ToString("N2");
            void Fact(string key,string caption,Color color,int font=13,bool section=false)
            {
                var band=new VisualElement{pickingMode=PickingMode.Ignore};
                band.style.flexDirection=FlexDirection.Row;
                band.style.alignItems=Align.Center;
                band.style.marginTop=section?6:1;
                if(section){band.style.paddingTop=4;band.style.borderTopWidth=1;band.style.borderTopColor=(Color)new Color32(103,87,68,255);}
                tip.Add(band);
                if(key!=null)Art(band,key,font>14?25:16,font>14?25:16).pickingMode=PickingMode.Ignore;
                var text=Text(band,caption,font);
                text.style.marginTop=text.style.marginBottom=0;
                text.style.marginLeft=key==null?0:4;
                text.style.flexGrow=1;
                text.style.flexBasis=0;
                text.style.minWidth=0;
                text.style.color=color;
                text.style.whiteSpace=WhiteSpace.Normal;
                text.pickingMode=PickingMode.Ignore;
            }
            var expansion=investor?["expand"] as JObject;
            string depositSize=DepositLevels(type,investor,built,queued);
            void ShowDeposit()=>Fact(null,"Size "+depositSize+(room.HasValue?$" · {room:0} free":""),muted);
            if(reason!=null)
            {
                Fact("ui-ic-warning","Cannot build "+name+" in "+place,red,16);
                if(depositSize!=null)ShowDeposit();
                Fact(null,reason switch {
                    "locked"=>"Research the required technology first.",
                    "no_room" or "limit" when (double?)investor?["cap"]==0=>place+" cannot support "+name+".",
                    "no_room" or "limit"=>"No free levels remain here. Existing and queued projects count toward the limit.",
                    "no_leg"=>"There is no eligible rail link in this state.",
                    "law"=>"The economic system reserves this industry for private investment.",
                    "law_share"=>"Government construction has reached its permitted share.",
                    "full"=>"The construction queue is full.",
                    "no_fiscal"=>"Government construction is unavailable.",
                    "not_own"=>"The government cannot build in a foreign state.",
                    _=>reason.Replace('_',' ')
                },cream,14,true);
            }
            else
            {
                Fact(BuildingPaintingKey(type),(built+queued>0?"Expand ":"Build ")+name+" in "+place,cream,16);
                if(depositSize!=null)ShowDeposit();
                else Fact(null,$"Size {built:0}"+(queued>0?$" + {queued:0} in progress or queued":"")+(room.HasValue?$" · {room:0} free":""),muted);
                Fact("ui-ic-crane",$"Order total · {size:0} "+(size==1?"level":"levels")+$" · £{size*(double?)quote["cost"]:N2}",cream,15,true);
                if(earnings.HasValue)
                {
                    Fact(null,"Forecast for the next level only",muted,13,true);
                    Fact("ui-ic-coin",Money(earnings.Value)+" change in weekly earnings",Math.Abs(earnings.Value)<.005?cream:earnings>0?green:red);
                    double delta=earnings.Value-(double)expansion["bal"];
                    if((double?)expansion["run"]==0)Fact(null,"No additional sales expected. The new level is forecast to sit idle, with no production or hiring.",muted);
                    else if(built+queued>0 && Math.Abs(delta)>=.005)
                        Fact(null,$"New level {Money((double)expansion["bal"])}. Price changes on existing and queued levels {Money(delta)}.",muted,12);
                    if((double?)expansion["prod"] is double productivity)
                    {
                        string change=built>0 && (double?)expansion["prodNow"] is double current?" ("+Money(productivity-current)+" from current)":"";
                        Fact("ui-ic-coin",$"£{productivity:N2} predicted productivity"+change,cream);
                        Fact(null,"Annual value added per 1,000 workers",muted,12);
                    }
                }
                if((double?)quote["cost"] is double cost)
                    Fact("ui-ic-crane",$"£{cost:N2} construction per level · {quote["weeks"]} weeks",cream,13,true);
                if(WeeklyEstimate(quote) is string weekly)Fact(null,weekly,muted);
                bool idle=(double?)expansion?["run"]==0;
                if(!idle)foreach(string side in new[]{"out","in"})
                {
                    if(!(expansion?[side] is JArray flows) || flows.Count==0)continue;
                    Fact(null,side=="out"?"Goods produced per level":"Goods consumed per level",muted,13,true);
                    foreach(var g in flows)
                        Fact((string)g["kind"]=="good"?"g-"+g["id"]:"ui-ic-coin",$"{g["name"]}   {(double)g["qty"]:N2}   (£{(double)g["value"]:N2})",side=="out"?green:red);
                }
                if(!idle && expansion?["jobs"] is JArray jobs && jobs.Count>0)
                {
                    Fact(null,"Employment per level",muted,13,true);
                    foreach(var job in jobs)
                        Fact("ui-ic-people",$"{job["prof"]}   +{(double)job["n"]*1000:N0}   (£{(double)job["wage"]:N2} /wk)",green);
                }
                if((double?)investor?["jobless"] is double jobless)
                    Fact("ui-ic-people",$"{jobless*1000:N0} jobless in this state · all occupations",cream,13,true);
                if((double?)investor?["staffFree"] is double free && (double?)investor["staffPerUnit"] is double need && need>0)
                {
                    Fact("ui-ic-people",$"{investor["staffProf"]??"Main occupation"} · {free*1000:N0} available to hire · {need*1000:N0} needed per level",free>=need?green:red,13,true);
                    if((double?)investor["staffPool"] is double pool && pool>0)
                        Fact(null,$"Includes {pool*1000:N0} peasants who can change jobs. They are already working.",muted,12);
                }
                if((string)investor?["hold"] is string hold)
                    Fact(null,"Private investors · "+hold.Replace('_',' '),muted);
                else if((bool?)investor?["candidate"]==true && (double?)expansion?["run"]!=0)
                    Fact(null,"Private investors are willing to build here.",muted);
                Fact(null,$"Click + in the state list to queue {size:0} "+(size==1?"level":"levels"),cream,13,true);
                Fact(null,"Ctrl for 10 · Alt for 1 first · Ctrl+Alt for 10 first · Shift for 5 · Shift+Alt for 5 first",new Color32(141,192,192,255),12);
            }
            return tip;
        }

        // Hover cards live outside the ScrollView, so the list cannot clip
        // forecasts at its right edge. They never intercept pointer input.
        VisualElement rowForecast;

        void BindExpansion(VisualElement line,string type,string name,string place,
            JToken quote,JToken investor,string reason,double built,double queued,double size,double? room,double? earnings)
        {
            VisualElement card=null;
            void Close()
            {
                if(card==null || rowForecast!=card)return;
                var closing=card;
                rowForecast=card=null;
                // A page clear sends PointerLeave and Detach while the tip still
                // has a parent but is no longer in that parent's child list.
                if(closing!=null&&closing.parent==page&&page.hierarchy.IndexOf(closing)>=0)
                    closing.RemoveFromHierarchy();
            }
            line.RegisterCallback<DetachFromPanelEvent>(_=>Close());
            line.RegisterCallback<PointerLeaveEvent>(_=>Close());
            line.RegisterCallback<PointerEnterEvent>(_=>{
                if(line.panel==null || (card!=null && rowForecast==card))return;
                // Scrolling can enter the next row before the old row receives its leave.
                var previous=rowForecast;
                if(previous!=null && previous.parent==page && page.hierarchy.IndexOf(previous)>=0)
                    previous.RemoveFromHierarchy();
                var tip=rowForecast=card=ExpansionCard(type,name,place,quote,investor,reason,built,queued,size,room,earnings);
                tip.RegisterCallback<DetachFromPanelEvent>(_=>{
                    if(rowForecast==tip)rowForecast=null;
                    if(card==tip)card=null;
                });
                var s=tip.style;
                var anchor=page.WorldToLocal(line.worldBound.position);
                s.left=Mathf.Max(0,Mathf.Min(page.layout.width-358,anchor.x+line.worldBound.width+8));
                // Keep layout anchored. Moving top changes pixel rounding of the measured
                // height at fractional panel scales and can repeatedly relayout the forecast.
                const float inset=4;
                s.top=inset;
                tip.RegisterCallback<GeometryChangedEvent>(e=>{
                    float h=e.newRect.height;
                    if(h<=0)return;
                    float available=page.layout.height-8;
                    float scale=Mathf.Min(1,available/h);
                    tip.style.transformOrigin=new TransformOrigin(Length.Percent(0),Length.Percent(0));
                    tip.style.scale=new Scale(new Vector3(scale,scale,1));
                    float top=Mathf.Clamp(anchor.y-h*scale*.42f,inset,Mathf.Max(inset,available-h*scale));
                    tip.style.translate=new Translate(0,top-inset,0);
                });
                page.Add(tip);
            });
        }

        // Exercise the same category and state-selection controls as the player.
        // PaintDock replaces its buttons on every selection, so query each tab anew.
        async System.Threading.Tasks.Task CheckPlannerControls(
            Func<Button,System.Threading.Tasks.Task> activate, Func<string,System.Threading.Tasks.Task> pass)
        {
            var dock=page.Q("plans") ?? throw new InvalidOperationException("Planner dock missing.");
            Button Tile(string name)=>dock.Query<Button>().ToList()
                .FirstOrDefault(b=>b.Query<Label>().ToList().Any(x=>x.text==name));
            foreach(var (tab,building) in new[]{("Mines","Coal mine"),("Public","School"),("Town services","Tenements"),
                ("Transport","Wagon yard"),("Works","Clothing works"),("Land","Grain farm")})
            {
                await activate(dock.Query<Button>().ToList().FirstOrDefault(b=>b.text==tab));
                if(Tile(building)==null)
                    throw new InvalidOperationException($"{tab} did not show {building} in the planner.");
                if(tab!="Land")await pass("planner-"+tab.ToLowerInvariant().Replace(' ','-'));
            }

            await activate(Tile("Grain farm"));
            await WaitForForecast();
            if(!page.Query<Label>().ToList().Any(x=>x.text=="Select in which State to build Grain farm"))
                throw new InvalidOperationException("Grain farm did not open state selection.");
            var filter=page.Query<Button>().ToList().First(b=>b.tooltip=="Toggle between every state and eligible states only");
            var list=page.Query<Button>().ToList().First(b=>b.tooltip=="Sort by state" && b.text=="State").parent.parent;
            string[] States(bool eligible)=>list.Query<Button>().ToList()
                .Where(b=>!string.IsNullOrEmpty(b.text) && b.tooltip?.Split('\n')[0]==b.text)
                .Where(b=>!eligible || b.parent.Children().OfType<Button>().Any(x=>x.text=="+"))
                .Select(b=>b.text).ToArray();
            var states=States(false);
            var available=States(true);
            if(states.Length==0 || filter.text!="All states")
                throw new InvalidOperationException("Planner did not list all states.");
            await pass("planner-state");
            await activate(filter);
            if(filter.text!="Eligible only" || !States(false).SequenceEqual(available))
                throw new InvalidOperationException("Planner eligibility filter does not match buildable rows.");
            await activate(filter);
            if(filter.text!="All states" || !States(false).SequenceEqual(states))
                throw new InvalidOperationException("Planner failed to restore the state list.");
        }

        async System.Threading.Tasks.Task WaitForForecast()
        {
            double deadline=Time.realtimeSinceStartupAsDouble+60;
            while(page.Q("forecast-loading")!=null)
            {
                if(Time.realtimeSinceStartupAsDouble>deadline)throw new TimeoutException("Construction forecast");
                await System.Threading.Tasks.Task.Yield();
            }
            await System.Threading.Tasks.Task.Yield();
        }

        sealed class ConstructionVisit
        {
            public string type,group,sort="gdp",ranking;
            public bool reverse;
            public int levels=1;
            public bool availableOnly,descending=true;
        }

        void ConstructionPicker(JObject view)
        {
            var panel = Panel();
            var expandedStates=ReportMemory<HashSet<(string type,string state)>>(panel);
            if (!(view["construction"] is JObject plan) || plan["states"]?.First==null ||
                !(plan["types"] is JArray plannerTypes) || plannerTypes.Count==0)
            {
                Text(panel,"No government construction is available.",14);
                Control(panel,"Construction queue",()=>Open("construction"));
                return;
            }
            RememberBuildRoom(plan);
            // Rebuilding the planner discards its controls. The most recent national
            // request survives in PendingOrders until the session drains the inbox.
            bool SubsidyQueued(string type,bool on)
            {
                var requests=session.PendingOrders;
                for(int i=requests.Count-1;i>=0;i--)
                {
                    var command=requests[i];
                    if((string)command["kind"]!="nudge" || (string)command["nation"]!=nation ||
                        command["args"] is not JObject args || (string)args["kind"]!="subsidy" ||
                        args["building"]!=null || args["cancel"]!=null || (string)args["type"]!=type ||
                        args["on"]?.Type!=JTokenType.Boolean)continue;
                    return (bool)args["on"]==on;
                }
                return false;
            }
            var types=plannerTypes.Values<string>().ToArray();
            var lockedTypes=plan["lockedTypes"].Values<string>().ToHashSet();
            JObject Building(string id)=>setup.Tables.Find("buildings",id);
            string Name(string id)=>(string)Building(id)?["name"] ?? id;
            string Group(string id)=>((string)Building(id)?["group"] ?? "Other").Split(':',',','(')[0].Split(new[]{" and "},StringSplitOptions.None)[0].Trim();
            var placeNames=ReportStateNames(plan["states"].Select(x=>(string)x["state"]));
            string State(string id)=>placeNames.TryGetValue(id,out string label)?label:(string)setup.Tables.Find("states",id)?["name"]??id;
            string Icon(string id)=>BuildingPaintingKey(id);
            string Heads(double? v)=>!v.HasValue?"—":v>=10000?$"{v/1000:N1}M":v>=1000?$"{v/1000:N2}M":
                v>=10?$"{v:N0}k":v>=1?$"{v:N1}k":$"{v*1000:N0}";
            string Tech(string id)=>(string)setup.Tables.Find("techs",id)?["name"]??id;
            var visit=refreshVisit?.content?.userData as ConstructionVisit??new ConstructionVisit();
            panel.userData=visit;
            string selected=visit.type??(string)view["pickedType"];
            selected=Environment.GetEnvironmentVariable("LEDGER_UI_ROUTE") switch
            {
                "planner-grain" or "planner-ohio" or "planner-ohio-five"=>"farm",
                "planner-ohio-coal" or "planner-ohio-coal-five"=>"coalmine",
                "planner-ohio-cotton"=>"cottonp",
                _=>selected
            };
            // Directory and context links also target institutions with no order quote.
            string fixedType=FixedBuildingNote(selected)!=null?selected:null;
            bool overview=fixedType!=null || !types.Contains(selected);
            if(overview)selected=types[0];
            string group=visit.group??Group(fixedType??selected);
            int levels=visit.levels;
            bool availableOnly=visit.availableOnly;
            int forecastRequest=0;
            JObject forecast=null;
            var dock=new VisualElement { name="plans" };
            page.Add(dock);
            // Use the same local caps, queued levels and quotes as the state list.
            Color32[] palette=null;
            Func<string,VisualElement> makeCard=null;
            Label mapReadout=null;
            string defaultEstimate=null;
            VisualElement preview=null;
            int prior=-1;
            void Preview(int index)
            {
                var cursor=terrain?.Pointer;
                if(!cursor.HasValue || session!=pickerSession || session.DisplayDay.Week!=pickerWeek)index=-1;
                if(index!=prior)
                {
                    prior=index;
                    preview?.RemoveFromHierarchy();
                    preview=null;
                    if(index<0 && mapReadout!=null)mapReadout.text=defaultEstimate;
                    if(index>=0)
                    {
                        preview=makeCard(terrain.Geography.Ids[index]);
                        preview.name="planner-map-forecast";
                        preview.style.transformOrigin=new TransformOrigin(Length.Percent(0),Length.Percent(0));
                        dock.parent.Add(preview);
                    }
                }
                if(preview==null)return;
                float h=preview.layout.height;
                if(!(h>0))return;
                float space=Mathf.Max(1,dock.layout.y-80);
                float scale=Mathf.Min(1,space/h);
                float x=(float)cursor.Value.X,y=(float)cursor.Value.Y,w=354*scale;
                float right=outline.layout.x-6;
                float left=x+18+w<=right?x+18:x-18-w;
                if(right-w<490)right=page.layout.width-8;
                left=Mathf.Clamp(left,490,Mathf.Max(490,right-w));
                float top=Mathf.Clamp(y-h*scale*.42f,74,74+Mathf.Max(0,space-h*scale));
                if(preview.resolvedStyle.scale.value.x!=scale)preview.style.scale=new Scale(new Vector3(scale,scale,1));
                if(preview.style.left.value.value!=left)preview.style.left=left;
                if(preview.style.top.value.value!=top)preview.style.top=top;
            }
            Action<int> handler=Preview;
            void HideLens()
            {
                if(plannerPreview!=handler)return;
                Preview(-1);
                plannerPreview=null;
                terrain?.SetOverlay(null);
            }
            void ShowLens()
            {
                if(palette==null || terrain==null || dock.panel==null)return;
                plannerPreview=handler;
                terrain.SetOverlay(palette);
            }
            dock.RegisterCallback<DetachFromPanelEvent>(_=>HideLens());
            dock.RegisterCallback<AttachToPanelEvent>(_=>ShowLens());
            dock.style.backgroundImage=Lacquer(true);
            dock.style.borderTopWidth=2;
            dock.style.borderTopColor=Brass;
            var tabs=Row(dock);
            tabs.style.flexWrap=Wrap.NoWrap;
            tabs.style.flexShrink=0;
            tabs.style.borderBottomWidth=1;
            tabs.style.borderBottomColor=Brass;
            tabs.style.marginBottom=3;
            tabs.style.justifyContent=Justify.Center;
            var tiles=new ScrollView(ScrollViewMode.Horizontal);
            tiles.style.flexGrow=1;
            tiles.style.minHeight=0;
            tiles.horizontalScrollerVisibility=ScrollerVisibility.Auto;
            // The 140-unit dock must fit the 30-unit tab row, rim, 91-unit cards and scrollbar.
            var bar=tiles.horizontalScroller;
            bar.style.marginTop=bar.style.marginBottom=0;
            bar.style.paddingTop=bar.style.paddingBottom=0;
            bar.style.minHeight=bar.style.height=bar.style.maxHeight=14;
            // Native arrows and slider parts default to a taller row. Keep their target widths.
            bar.Query<VisualElement>().ForEach(part=>{
                part.style.top=part.style.bottom=0;
                part.style.paddingTop=part.style.paddingBottom=0;
                part.style.marginTop=part.style.marginBottom=0;
                part.style.minHeight=part.style.height=part.style.maxHeight=14;
            });
            // Retain the native arrow glyphs and hit regions on dark plates.
            bar.style.backgroundImage=StyleKeyword.None;
            bar.style.backgroundColor=(Color)new Color32(25,22,19,255);
            bar.lowButton.style.backgroundColor=bar.highButton.style.backgroundColor=(Color)new Color32(46,39,31,255);
            bar.lowButton.style.unityBackgroundImageTintColor=bar.highButton.style.unityBackgroundImageTintColor=Brass;
            var groove=bar.Q("unity-tracker");
            if(groove!=null)
            {
                groove.style.backgroundImage=StyleKeyword.None;
                groove.style.backgroundColor=(Color)new Color32(32,29,26,255);
                groove.style.borderTopColor=(Color)new Color32(13,12,11,255);
                groove.style.borderBottomColor=(Color)new Color32(99,82,55,255);
            }
            var grip=bar.Q("unity-dragger");
            if(grip!=null)
            {
                grip.style.backgroundImage=StyleKeyword.None;
                bool held=false,hovered=false;
                int finish=-1;
                void PaintGrip(bool over)
                {
                    hovered=over;
                    int next=held?2:over?1:0;
                    if(finish==next)return;
                    finish=next;
                    Color face=held?new Color32(113,86,52,255):over?new Color32(202,166,104,255):new Color32(157,126,81,255);
                    Color light=over && !held?new Color32(248,222,164,255):new Color32(213,184,131,255);
                    Color shade=new Color32(66,48,30,255);
                    grip.style.backgroundColor=face;
                    grip.style.borderTopColor=grip.style.borderLeftColor=held?shade:light;
                    grip.style.borderBottomColor=grip.style.borderRightColor=held?light:shade;
                }
                PaintGrip(false);
                // The slider may capture the pointer on its drag container instead of the thumb.
                bar.RegisterCallback<PointerEnterEvent>(ev=>PaintGrip(grip.worldBound.Contains(ev.position)));
                bar.RegisterCallback<PointerMoveEvent>(ev=>PaintGrip(grip.worldBound.Contains(ev.position)),TrickleDown.TrickleDown);
                bar.RegisterCallback<PointerLeaveEvent>(_=>PaintGrip(false));
                bar.RegisterCallback<PointerDownEvent>(ev=>{
                    if(ev.button!=0 || !grip.worldBound.Contains(ev.position))return;
                    held=true;
                    PaintGrip(true);
                },TrickleDown.TrickleDown);
                bar.RegisterCallback<PointerUpEvent>(ev=>{
                    if(ev.button!=0)return;
                    held=false;
                    PaintGrip(grip.worldBound.Contains(ev.position));
                },TrickleDown.TrickleDown);
                bar.RegisterCallback<PointerCaptureOutEvent>(_=>{held=false;PaintGrip(hovered);},TrickleDown.TrickleDown);
            }
            tiles.contentContainer.style.flexDirection=FlexDirection.Row;
            void AlignTiles(float width)
            {
                // Each card is 86 units wide with a one-unit margin on either side.
                tiles.contentContainer.style.justifyContent=tiles.contentContainer.childCount*88<=width
                    ? Justify.Center : Justify.FlexStart;
            }
            tiles.contentViewport.RegisterCallback<GeometryChangedEvent>(ev=>AlignTiles(ev.newRect.width));
            tiles.RegisterCallback<WheelEvent>(ev=>{
                if(ev.delta.x!=0 || ev.delta.y==0 || bar.highValue<=0 || tiles.contentContainer.childCount*88<=tiles.contentViewport.contentRect.width)return;
                bar.value=Mathf.Clamp(bar.value+ev.delta.y*(88f/3f),0,bar.highValue);
                ev.StopImmediatePropagation();
            },TrickleDown.TrickleDown);
            dock.Add(tiles);

            var sortIdle=Painting("bn-directory-sort-normal");
            var sortActive=Painting("bn-directory-sort-selected");
            void Strip(Button button,bool active)
            {
                var strip=active?sortActive:sortIdle;
                if(strip==null)return;
                Edge(button,Color.clear,0,0);
                button.style.backgroundImage=strip;
                button.style.unitySliceLeft=button.style.unitySliceRight=10;
                button.style.unitySliceTop=button.style.unitySliceBottom=8;
                button.style.unitySliceScale=24f/52f;
                if(active)button.style.color=(Color)new Color32(247,222,161,255);
            }
            Button ButtonAt(VisualElement root,string text,Action click,bool active=false)
            {
                var button=Control(root,text,click);
                button.style.paddingLeft=button.style.paddingRight=7;
                button.style.fontSize=13;
                button.style.height=24;
                button.style.marginTop=button.style.marginBottom=0;
                button.style.marginRight=2;
                Enamel(button);
                if(active)Edge(button,Brass,1,3);
                if(root==tabs)Strip(button,active);
                else if(!string.IsNullOrEmpty(text))
                {
                    // Enamel restores white on pointer exit. Restore the muted paint after it.
                    button.style.unityBackgroundImageTintColor=PickerPaint;
                    button.RegisterCallback(RestorePickerPaint);
                }
                return button;
            }
            var overviewBody=new VisualElement();
            panel.Add(overviewBody);
            string sortBy=visit.sort;
            bool descending=visit.descending;
            void PaintDock()
            {
                page.Q("planner-fixed")?.RemoveFromHierarchy();
                tabs.Clear();
                tiles.Clear();
                foreach (string category in types.Select(Group).Distinct())
                {
                    bool current=group==category;
                    var tab=ButtonAt(tabs,category,()=>{ visit.group=group=category; tiles.scrollOffset=Vector2.zero; PaintDock(); if(overview)PaintOverview(); },current);
                    tab.style.marginLeft=tab.style.marginRight=0;
                    tab.style.flexGrow=1;
                    tab.style.maxWidth=156;
                    tab.style.height=26;
                    tab.style.fontSize=14;
                    tab.style.whiteSpace=WhiteSpace.NoWrap;
                    tab.style.paddingLeft=tab.style.paddingRight=4;
                    var symbol=category switch
                    {
                        "Land"=>"farms","Mines"=>"extraction","Works"=>"factories",
                        "Transport"=>"transport","Town services"=>"town-services","Public"=>"public",_=>null
                    };
                    var mark=symbol==null?null:Art(tab,"action-filter-"+symbol,15,15);
                    if(mark?.image!=null)
                    {
                        // Keep Button.text live for navigation. Centre the symbol and title as a pair.
                        tab.style.paddingLeft=23;
                        mark.style.position=Position.Absolute;
                        mark.style.top=5;
                        tab.RegisterCallback<GeometryChangedEvent>(ev=>{
                            float width=tab.MeasureTextSize(category,0,VisualElement.MeasureMode.Undefined,
                                0,VisualElement.MeasureMode.Undefined).x;
                            mark.style.left=Mathf.Max(1,Mathf.Round((ev.newRect.width-width-19)/2));
                        });
                    }
                    else mark?.RemoveFromHierarchy();
                    void Highlight(bool hover)
                    {
                        tab.style.color=current?(Color)new Color32(255,231,173,255):hover?(Color)new Color32(245,237,209,255):(Color)new Color32(207,198,178,255);
                        tab.style.borderBottomWidth=2;
                        tab.style.borderBottomColor=current?Brass:hover?(Color)new Color32(146,120,77,255):Color.clear;
                        if(mark!=null)mark.style.opacity=(current || hover)?1f:.68f;
                    }
                    Highlight(false);
                    tab.RegisterCallback<PointerEnterEvent>(_=>Highlight(true));
                    tab.RegisterCallback<PointerLeaveEvent>(_=>Highlight(false));
                }
                // These two state institutions appear on Chrome's dock but have no order quote.
                var catalog=setup.Tables.Rows("buildings").Select(b=>(string)b["id"])
                    .Where(id=>(types.Contains(id) || FixedBuildingNote(id)!=null) && Group(id)==group).ToList();
                void ExplainFixed(string id,string reason)
                {
                    page.Q("planner-fixed")?.RemoveFromHierarchy();
                    var note=new VisualElement{name="planner-fixed"};
                    note.style.position=Position.Absolute;
                    note.style.right=24;
                    note.style.bottom=164;
                    note.style.width=370;
                    note.style.backgroundImage=Lacquer(true);
                    note.style.paddingLeft=note.style.paddingRight=10;
                    note.style.paddingTop=note.style.paddingBottom=6;
                    Edge(note,Brass);
                    Text(note,Name(id),16,true);
                    Text(note,reason,14).style.whiteSpace=WhiteSpace.Normal;
                    BindBack(note,note.RemoveFromHierarchy);
                    ButtonAt(note,"Back",note.RemoveFromHierarchy);
                    page.Add(note);
                }
                // Chrome's absentNote describes geography, not remaining capacity. A
                // full state still has its land or deposit and should not dim the tile.
                var states=plan["states"].Select(x=>setup.Tables.Find("states",(string)x["state"]))
                    .Where(x=>x!=null).ToArray();
                var methods=setup.Tables.Rows("methods").ToLookup(x=>(string)x["building"]);
                foreach (string id in catalog)
                {
                    string fixedNote=FixedBuildingNote(id);
                    var item=ButtonAt(tiles,"",()=>{
                        if(session!=pickerSession || session.DisplayDay.Week!=pickerWeek)return;
                        if(fixedNote!=null){ExplainFixed(id,fixedNote);return;}
                        Choose(id);
                    },!overview && id==selected);
                    item.style.flexDirection=FlexDirection.Column;
                    item.style.flexShrink=0;
                    item.style.paddingLeft=item.style.paddingRight=2;
                    item.style.width=86;
                    item.style.marginLeft=item.style.marginRight=1;
                    if(!overview && id==selected)Edge(item,Brass,2,3);
                    item.style.height=91;
                    item.style.paddingTop=item.style.paddingBottom=0;
                    item.style.alignItems=Align.Center;
                    item.style.justifyContent=Justify.Center;
                    // Leave room for two lines and a common price baseline inside the selected rim.
                    Art(item,Icon(id),36,36);
                    double built=(double?)plan["builtByType"]?[id]??0;
                    double queued=plan["queue"].Concat(plan["sites"]).Where(x=>(string)x["type"]==id)
                        .Sum(x=>(double?)x["size"]??1)+ChangedLevels(id);
                    void Corner(string text,bool right)
                    {
                        var tag=Text(item,text,13,true);
                        tag.style.paddingLeft=tag.style.paddingRight=2;
                        tag.style.marginLeft=tag.style.marginRight=0;
                        tag.style.position=Position.Absolute;
                        tag.style.top=0;
                        tag.style.marginTop=0;
                        if(right) tag.style.right=1;else tag.style.left=1;
                        tag.style.backgroundColor=(Color)new Color32(18,29,25,210);
                        tag.style.color=(Color)(right?new Color32(244,203,122,255):new Color32(159,218,137,255));
                        tag.pickingMode=PickingMode.Ignore;
                    }
                    if(built>0)Corner(built.ToString("0.#"),false);
                    var missing=plan["missing"]?[id]?.Values<string>().ToArray()??Array.Empty<string>();
                    var later=plan["later"]?[id]?.Values<string>().ToHashSet()??new HashSet<string>();
                    var blockers=methods[id].Select(m=>m["needs"]?.Values<string>().FirstOrDefault(later.Contains)).ToArray();
                    bool locked=lockedTypes.Contains(id);
                    string absent=locked?null:MissingBuildingResource(id,states);
                    string hint=Name(id);
                    if(fixedNote!=null)
                    {
                        hint+=" · "+fixedNote;
                        if(built>0)hint+=$" · {built:N0} built";
                    }
                    else if(locked)
                    {
                        var icon=Art(item,"ui-ic-lock",16,16);
                        icon.style.position=Position.Absolute;
                        icon.style.right=2; icon.style.top=2;
                        item.style.opacity=.65f;
                        string tech=missing.FirstOrDefault()??blockers.FirstOrDefault(x=>x!=null);
                        hint+=tech==null?" · Locked. Check requirements.":$" · Locked. Research {Tech(tech)} ({tech}) first.";
                    }
                    else
                    {
                        if(queued>0)Corner("+"+queued.ToString("0.#"),true);
                        if(absent!=null)
                        {
                            item.style.opacity=.6f;
                            hint+=" · None of your states has "+absent+".";
                        }
                        if(built>0)hint+=$" · {built:N0} built";
                        if(queued>0)hint+=$" · {queued:N0} queued or under construction";
                    }
                    var title=Text(item,Name(id),11);
                    title.style.marginTop=title.style.marginBottom=0;
                    title.style.paddingTop=title.style.paddingBottom=0;
                    title.style.height=32;
                    title.style.flexShrink=0;
                    title.style.whiteSpace=WhiteSpace.Normal;
                    title.style.overflow=Overflow.Hidden;
                    title.style.width=80;
                    title.style.unityTextAlign=TextAnchor.MiddleCenter;
                    title.pickingMode=PickingMode.Ignore;
                    // The card shows standard prices. Local quotes belong to the state comparison.
                    if ((double?)Building(id)?["build"]?["cost"] is double cost)
                    {
                        var price=Text(item,"Base "+ConstructionScreen.DisplayMoney(cost),11,true);
                        price.style.width=76;
                        price.style.marginLeft=price.style.marginRight=0;
                        price.style.backgroundColor=new Color(.04f,.08f,.12f,.8f);
                        price.style.paddingLeft=price.style.paddingRight=1;
                        price.style.marginTop=price.style.marginBottom=0;
                        price.style.paddingTop=price.style.paddingBottom=0;
                        price.style.height=17;
                        price.style.flexShrink=0;
                        price.style.whiteSpace=WhiteSpace.NoWrap;
                        price.style.unityTextAlign=TextAnchor.MiddleCenter;
                        price.pickingMode=PickingMode.Position;
                        price.tooltip=$"Base cost per level at standard prices · £{cost:N2}. Local costs vary by state.";
                    }
                    item.tooltip=fixedNote!=null?hint:hint+" · Select to compare state estimates";
                }
                AlignTiles(tiles.contentViewport.contentRect.width);
            }
            var hero=WelcomeLine(panel,Icon(selected),30);
            hero.style.justifyContent=Justify.Center;
            var picture=hero.Q<Image>();
            var heading=Text(hero,"",16,true);
            heading.style.flexShrink=1;
            heading.style.unityTextAlign=TextAnchor.MiddleCenter;
            var priceBand=WelcomeLine(panel,"ui-ic-crane",19);
            priceBand.style.justifyContent=Justify.Center;
            var estimate=Text(priceBand,"",15,true);
            estimate.style.flexShrink=1;
            estimate.style.whiteSpace=WhiteSpace.Normal;
            estimate.style.unityTextAlign=TextAnchor.MiddleCenter;
            estimate.style.marginTop=1;
            estimate.style.marginBottom=2;
            var links=Row(panel);
            links.style.marginBottom=1;
            links.style.justifyContent=Justify.Center;
            ButtonAt(links,"Queue",()=>Open("construction"));
            ButtonAt(links,"Technology",()=>Open("research"));
            var filter=ButtonAt(links,"All states",()=>{});
            foreach(var child in links.Children())child.style.height=21;
            filter.tooltip="Toggle between every state and eligible states only";
            var sizes=Row(panel);
            sizes.style.marginBottom=1;
            sizes.style.justifyContent=Justify.Center;
            string sort=visit.ranking;
            bool reverse=visit.reverse;
            var orders=new List<(string id,double? room,JObject args)>();
            const string shortcuts="Ctrl+click queues 10. Alt+click puts 1 first. Ctrl+Alt+click puts 10 first. Shift+click queues 5. Shift+Alt+click puts 5 first.";
            Button Order(VisualElement root,string caption,string target)
            {
                EventModifiers pressed=EventModifiers.None;
                var button=ButtonAt(root,caption,()=>{
                    var modifiers=pressed;
                    pressed=EventModifiers.None;
                    Queue(target,modifiers);
                });
                button.AddToClassList("construction-side-hint");
                // Extend the default primary click so every gesture uses the same order callback.
                void Allow(EventModifiers modifiers)=>button.clickable.activators.Add(
                    new ManipulatorActivationFilter {button=MouseButton.LeftMouse,modifiers=modifiers});
                Allow(EventModifiers.Control);
                Allow(EventModifiers.Shift);
                Allow(EventModifiers.Alt);
                Allow(EventModifiers.Control|EventModifiers.Alt);
                Allow(EventModifiers.Shift|EventModifiers.Alt);
                button.RegisterCallback<PointerDownEvent>(e=>{
                    if(e.button==0)pressed=e.modifiers;
                },TrickleDown.TrickleDown);
                button.RegisterCallback<NavigationSubmitEvent>(_=>pressed=EventModifiers.None,TrickleDown.TrickleDown);
                button.tooltip=shortcuts;
                return button;
            }
            Button all=null;
            Label status=null;
            VisualElement list=null;
            all=Order(panel,"Build All",null);
            status=Text(panel,(string)view["result"]??"",13,true);
            status.style.marginTop=status.style.marginBottom=1;
            status.style.minHeight=0;
            list=new VisualElement();
            panel.Add(list);
            void Choose(string id)
            {
                HideLens();
                palette=null;
                makeCard=null;
                overview=false;
                selected=id;
                visit.type=id;
                forecast=null;
                orders.Clear();
                sizes.Clear();
                estimate.text="";
                picture.image=Painting(Icon(id));
                filter.SetEnabled(false);
                PaintDock();
                list.Clear();
                all.SetEnabled(false);
                heading.text="Reading estimates for "+Name(id)+"…";
                foreach(var child in panel.contentContainer.Children())child.style.display=child==overviewBody?DisplayStyle.None:DisplayStyle.Flex;
                panel.scrollOffset=Vector2.zero;
                LoadForecast();
            }
            bool resumeForecast=false;
            panel.RegisterCallback<DetachFromPanelEvent>(_=>{
                if(heading.name!="forecast-loading")return;
                System.Threading.Interlocked.Increment(ref forecastRequest);
                resumeForecast=true;
            });
            panel.RegisterCallback<AttachToPanelEvent>(_=>{
                if(!resumeForecast)return;
                resumeForecast=false;
                if(!overview)LoadForecast();
            });
            async void LoadForecast()
            {
                if(session!=pickerSession || session.DisplayDay.Week!=pickerWeek)
                {
                    status.text="Refresh construction to see the current estimates.";
                    return;
                }
                heading.name="forecast-loading";
                var type=selected;
                var active=session;
                int request=System.Threading.Interlocked.Increment(ref forecastRequest);
                bool Superseded()=>System.Threading.Volatile.Read(ref forecastRequest)!=request;
                bool Current()=>this!=null && panel.panel!=null && session==active && request==forecastRequest &&
                    session.DisplayDay.Week==pickerWeek && !overview;
                try
                {
                    var report=await System.Threading.Tasks.Task.Run(()=>active.PlannerForecast(type,Superseded));
                    if(!Current())return;
                    if((string)report?["type"]!=selected || (int?)report?["week"]!=pickerWeek ||
                        !(report["states"] is JArray rows) || rows.Count!=plan["states"].Count())
                        throw new InvalidOperationException("Missing construction forecast.");
                    forecast=report;
                    RememberBuildRoom(report);
                }
                catch(Exception e)
                {
                    if(!Current())return;
                    status.text="Forecast unavailable. "+e.Message;
                    if(forecast==null)
                    {
                        heading.text=Name(type);
                        list.Clear();
                        ButtonAt(list,"Retry forecast",()=>Choose(type));
                        return;
                    }
                }
                finally
                {
                    if(request==forecastRequest)heading.name=null;
                }
                SyncBuildOrders(pickerWeek);
                filter.SetEnabled(true);
                PaintDock();
                PaintRows();
            }
            void Queue(string target,EventModifiers modifiers)
            {
                bool front=(modifiers&EventModifiers.Alt)!=0;
                int overrideSize=(modifiers&EventModifiers.Control)!=0?10:(modifiers&EventModifiers.Shift)!=0?5:front?1:0;
                if(session!=pickerSession || session.DisplayDay.Week!=pickerWeek || session.Ended)
                {
                    status.text="Refresh the construction panel before ordering.";
                    return;
                }
                SyncBuildOrders(pickerWeek);
                double total=0;
                int count=0;
                string error=null;
                var lines=orders.Where(x=>target==null||x.id==target);
                foreach(var pair in front?lines.Reverse():lines)
                {
                    // A second click may arrive before the asynchronous forecast repaints the row.
                    double remaining=knownRoom.TryGetValue((selected,pair.id),out double capacity)
                        ? Math.Floor(capacity-PendingRoom(selected,pair.id)+1e-9) : pair.room??double.PositiveInfinity;
                    if(remaining<1)continue;
                    var args=(JObject)pair.args.DeepClone();
                    args["size"]=Math.Min(overrideSize>0?overrideSize:(double)args["size"],remaining);
                    if(front)args["front"]=true;
                    try
                    {
                        IssueLocal(new JObject {["kind"]="state_build",["nation"]=view["nation"],["args"]=args},"planner");
                        double size=(double)args["size"];
                        total+=size;
                        count++;
                    }
                    catch(Exception e){error=e.Message;break;}
                }
                if(count>0)
                {
                    SyncBuildOrders(pickerWeek);
                    BuildSubmitted?.Invoke();
                    HideLens();
                    palette=null;
                    RedrawOutline();
                }
                pending=count==0?"No orders added.":$"Added {Name(selected)} × {total:0.##} in {count} {(count==1?"state":"states")} to the queue.";
                status.text=pending+(error==null?"":" "+error);
                if(count>0)LoadForecast();
            }
            void PaintRows()
            {
                heading.text="Select in which State to build "+Name(selected);
                picture.image=Painting(Icon(selected));
                sizes.Clear();
                Text(sizes,"Levels   ",13);
                foreach(int value in new[]{1,5,10,0})
                {
                    var button=ButtonAt(sizes,value==0?"Max":value.ToString(),()=>{visit.levels=levels=value;PaintRows();},levels==value);
                    button.name="planner-levels-"+value;
                    if(levels==value)button.style.color=(Color)new Color32(255,226,156,255);
                    button.style.height=21;
                    button.style.width=40;
                    button.style.paddingLeft=button.style.paddingRight=3;
                }
                list.Clear();
                orders.Clear();
                filter.text=availableOnly?"Eligible only":"All states";
                var quotes=(JArray)forecast["states"];
                // Pair each state’s cost with its own full-pace duration before taking the median.
                var priced=quotes.Where(x=>(double?)x["cost"] is double cost && cost>=0 && !double.IsInfinity(cost)).ToArray();
                var prices=priced.Select(x=>(double)x["cost"]).OrderBy(x=>x).ToArray();
                var timed=priced.Where(x=>(double?)x["weeks"] is double duration && duration>0 && !double.IsInfinity(duration)).ToArray();
                var weeks=timed.Select(x=>(double)x["weeks"]).OrderBy(x=>x).ToArray();
                var weeklyCosts=timed.Select(x=>(double)x["cost"]/(double)x["weeks"]).OrderBy(x=>x).ToArray();
                static double Median(double[] sorted)=> (sorted[(sorted.Length-1)/2]+sorted[sorted.Length/2])/2;
                static string Figure(double value)=>value>=100000?ConstructionScreen.DisplayMoney(value):$"£{value:N0}";
                string unit=priced.Any(x=>(int?)x["leg"]!=null)?"project":"level";
                estimate.text=prices.Length==0?"No construction estimate":$"{Figure(Median(prices))} per {unit}"+
                    (weeks.Length==0?"":$" · {Median(weeks):0.#} wk · ≈{Figure(Median(weeklyCosts))}/wk");
                defaultEstimate=estimate.text;
                mapReadout=estimate;
                estimate.tooltip=prices.Length==0?"":$"Local prices range from £{prices.First():N2} to £{prices.Last():N2}. "+
                    "The overview shows state medians. Weekly cost estimates divide each local quote by its duration at full pace. Actual spending can vary.";
                var forecasts=((forecast?["investors"] as JObject)?["states"] as JArray ?? new JArray()).ToDictionary(x=>(string)x["state"]);
                var predicted=quotes.ToDictionary(x=>(string)x["state"]);
                var entries=quotes.Select(quote=>{
                    string id=(string)quote["state"];
                    forecasts.TryGetValue(id,out var inv);
                    var detail=quote;
                    string reason=(string)quote["reason"];
                    double? room=(double?)quote["room"],cost=(double?)quote["cost"];
                    levelChanges.TryGetValue((selected,id),out double sent);
                    double reserved=PendingRoom(selected,id);
                    if(room.HasValue)room=Math.Max(0,Math.Floor(room.Value-reserved+1e-9));
                    reason=RoomReason(reason,inv,room,reserved);
                    double size=levels==0?room??1:Math.Min(levels,room??levels);
                    bool allowed=reason==null && cost.HasValue && !session.Ended;
                    double built=(double?)detail?["built"]??0;
                    double queued=Math.Max(0,((double?)detail?["queued"]??0)+((double?)detail?["building"]??0)+sent);
                    var expansion=inv?["expand"] as JObject;
                    double? earn=ExpansionEarnings(expansion,built+queued);
                    return new {id,quote,room,cost,size,reason,allowed,built,queued,inv,earn,
                        workers=(double?)inv?["staffFree"],productivity=(double?)expansion?["prod"]};
                }).ToList();
                if(terrain!=null)
                {
                    Preview(-1);
                    var byState=entries.ToDictionary(r=>r.id);
                    var ids=terrain.Geography.Ids;
                    bool changed=palette==null;
                    palette??=new Color32[ids.Count];
                    for(int i=0;i<ids.Count;i++)
                    {
                        bool allowed=byState.TryGetValue(ids[i],out var item)&&item.allowed;
                        var color=allowed ? new Color32(74,204,112,255) : new Color32(226,223,216,255);
                        changed|=color.r!=palette[i].r;
                        palette[i]=color;
                    }
                    makeCard=id=>{
                        string place=State(id);
                        bool found=byState.TryGetValue(id,out var r);
                        // Follow the map in the header without jumping the player's scroll position.
                        if(found && r.allowed)
                        {
                            string total=$"{place} · {r.size:0} "+(r.size==1?unit:unit+"s")+$" · £{r.size*r.cost:N2} total";
                            if(r.size==1 && (double?)r.quote["weeks"] is double duration && duration>0)
                            {
                                string rate=$" · ≈{Figure(r.cost.Value/duration)}/wk";
                                if(total.Length+rate.Length<=42)total+=rate;
                            }
                            estimate.text=total;
                        }
                        else estimate.text=place+" · Unavailable";
                        return found ? ExpansionCard(selected,Name(selected),place,r.quote,r.inv,
                            r.allowed?null:r.reason??(session.Ended?"Campaign ended":"No construction quote"),
                            r.built,r.queued,r.size,r.room,r.earn)
                            : ExpansionCard(selected,Name(selected),place,null,null,"not_own",0,0,0,null,null);
                    };
                    if(changed)ShowLens();
                }
                if(availableOnly)entries.RemoveAll(r=>!r.allowed);
                var header=WelcomeLine(list,null);
                header.style.flexWrap=Wrap.NoWrap;
                header.style.backgroundImage=Lacquer(true);
                void Column(string name,string caption,int width,string tooltip)
                {
                    var button=ButtonAt(header,caption,()=>{
                        bool reset=sort==name&&reverse;
                        visit.reverse=reverse=sort==name&&!reverse;
                        visit.ranking=sort=reset?null:name;
                        PaintRows();
                    },sort==name);
                    Strip(button,sort==name);
                    button.style.height=28;
                    button.style.marginLeft=button.style.marginRight=0;
                    button.style.paddingLeft=button.style.paddingRight=1;
                    button.style.fontSize=11;
                    button.style.minWidth=0;
                    if(width==0){button.style.flexBasis=0;button.style.flexGrow=1;}
                    else {button.style.width=width;button.style.flexShrink=0;}
                    button.tooltip=tooltip;
                    string symbol=name switch {"Levels"=>"cq-measure","Workers"=>"cq-wheat","Output"=>"cq-productivity",_=>null};
                    if(symbol!=null && Painting(symbol)!=null)
                    {
                        button.style.paddingLeft=18;
                        button.style.fontSize=width==45?9:11;
                        var glyph=Art(button,symbol,13,14);
                        glyph.style.position=Position.Absolute;
                        glyph.style.left=3;
                        glyph.style.top=7;
                    }
                }
                Column("State","State",0,"Sort by state");
                int levelWidth=PickerMineral(selected)!=null?60:45;
                Column("Levels","Size",levelWidth,levelWidth==60
                    ?"Built + queued or underway / known deposit levels":"Levels built, waiting and underway");
                Column("Workers","Workers",68,"Workers available for the largest occupation per level, including eligible peasants. Hover for total state unemployment.");
                Column("Output","Prod.",72,"Predicted annual output less inputs per 1,000 workers");
                Column("Balance","Earnings +1",72,"Forecast weekly change in earnings from one more level");
                Art(header,Painting("cq-edit")!=null?"cq-edit":"ui-ic-crane",32,17);
                var ranking=entries.OrderByDescending(x=>x.allowed).ThenByDescending(x=>x.earn??(double?)x.inv?["bal"]??double.NegativeInfinity).ThenBy(x=>State(x.id));
                var sorted=sort switch {
                    "State"=>entries.OrderBy(x=>State(x.id)),
                    "Levels"=>entries.OrderByDescending(x=>x.built+x.queued),
                    "Workers"=>entries.OrderByDescending(x=>x.workers),
                    "Output"=>entries.OrderByDescending(x=>x.productivity),
                    "Balance"=>entries.OrderByDescending(x=>x.earn),
                    _=>ranking
                };
                Label Cell(VisualElement line,string caption,int width)
                {
                    var label=Text(line,caption,12);
                    label.style.width=width;
                    label.style.flexShrink=0;
                    label.style.marginTop=label.style.marginBottom=1;
                    label.style.marginLeft=label.style.marginRight=0;
                    label.style.unityTextAlign=TextAnchor.MiddleCenter;
                    return label;
                }
                string Qty(double? amount)=>!amount.HasValue?"—":Math.Abs(amount.Value)>=1e6?$"{amount/1e6:0.#}M":
                    Math.Abs(amount.Value)>=1000?$"{amount/1000:0.#}k":$"{amount:0.#}";
                foreach(var r in ranking.Where(x=>x.allowed))
                {
                    var args=new JObject {["state"]=r.id,["type"]=selected,["size"]=r.size};
                    if(r.quote["leg"]?.Type==JTokenType.Integer)args["leg"]=r.quote["leg"];
                    orders.Add((r.id,r.room,args));
                }
                // Keep the originating state visible below the controls. This
                // is presentation only. Build All keeps its economic ranking.
                string origin=(string)view["pickedState"];
                var visible=reverse?sorted.Reverse():sorted.AsEnumerable();
                if(origin!=null){
                    var first=entries.FirstOrDefault(x=>x.id==origin);
                    if(first!=null)visible=visible.Where(x=>x.id!=origin).Prepend(first);
                }
                int rowIndex=0;
                foreach(var r in visible)
                {
                    bool alternate=(rowIndex++&1)!=0;
                    string place=State(r.id);
                    var line=WelcomeLine(list,null);
                    line.style.flexWrap=Wrap.NoWrap;
                    line.style.backgroundColor=(Color)(r.allowed
                        ?alternate?new Color32(30,57,37,255):new Color32(38,68,45,255)
                        :alternate?new Color32(52,43,39,255):new Color32(62,52,45,255));
                    line.style.backgroundImage=Lacquer(true);
                    line.style.unityBackgroundImageTintColor=new Color(1,1,1,.22f);
                    line.style.marginBottom=1;
                    line.style.minHeight=48;
                    line.style.alignItems=Align.Center;
                    var stateLink=ButtonAt(line,place,()=>Navigate("state",r.id));
                    stateLink.style.flexGrow=1;stateLink.style.flexShrink=1;
                    stateLink.style.width=116;stateLink.style.minWidth=0;
                    stateLink.style.paddingLeft=stateLink.style.paddingRight=7;
                    stateLink.style.paddingTop=stateLink.style.paddingBottom=4;
                    stateLink.style.fontSize=12;
                    stateLink.style.whiteSpace=WhiteSpace.Normal;
                    stateLink.style.height=StyleKeyword.Auto;
                    stateLink.style.minHeight=46;
                    stateLink.style.overflow=Overflow.Hidden;
                    stateLink.style.unityTextAlign=TextAnchor.MiddleLeft;
                    stateLink.style.marginLeft=stateLink.style.marginRight=0;
                    stateLink.style.backgroundImage=Lacquer(true);
                    stateLink.tooltip=place;
                    var deposits=setup.Tables.Find("states",r.id)?["deposits"] as JArray;
                    if(deposits!=null)
                    {
                        var knownGoods=deposits.Where(d=>(double?)d["known"]>0).Take(4).ToArray();
                        if(knownGoods.Length>0)
                        {
                            var resources=new VisualElement{pickingMode=PickingMode.Ignore};
                            resources.style.position=Position.Absolute;
                            // A Button with children loses intrinsic text measurement.
                            // Position the icons as a sibling so long names can wrap.
                            resources.style.flexDirection=FlexDirection.Row;
                            line.Add(resources);
                            stateLink.RegisterCallback<GeometryChangedEvent>(ev=>{
                                resources.style.left=ev.newRect.xMax-33;
                                resources.style.top=ev.newRect.center.y-(knownGoods.Length>2?14:7);
                            });
                            resources.style.width=28;
                            resources.style.flexWrap=Wrap.Wrap;
                            stateLink.style.paddingRight=36;
                            foreach(var d in knownGoods)
                            {
                                Art(resources,"g-"+d["good"],14,14);
                                string gid=(string)d["good"];
                                stateLink.tooltip+=$"\n{(string)setup.Tables.Find("goods",gid)?["name"]??gid} · {d["known"]} levels known";
                            }
                        }
                    }

                    if(r.id==origin)Edge(line,BarGold,1,2);
                    string count=Qty(r.built)+(r.queued>0?" +"+Qty(r.queued):"");
                    string depositCount=DepositLevels(selected,r.inv,r.built,r.queued,true);
                    var levelCell=Cell(line,depositCount??count,levelWidth);
                    if(depositCount?.Length==9)levelCell.style.fontSize=10.5f;

                    if(r.allowed)
                    {
                        double? need=(double?)r.inv?["staffPerUnit"];
                        bool known=need>0&&r.workers.HasValue;
                        bool sufficient=known && r.workers>=need;
                        if(sufficient || (known && Painting("cq-cross")!=null))
                        {
                            // Keep the indicator independent of font fallback and inside the Labour column.
                            var labour=new VisualElement{pickingMode=PickingMode.Ignore};
                            labour.style.width=68;
                            labour.style.flexShrink=0;
                            labour.style.flexDirection=FlexDirection.Row;
                            labour.style.alignItems=Align.Center;
                            labour.style.overflow=Overflow.Hidden;
                            line.Add(labour);
                            Cell(labour,Heads(r.workers),52).style.color=(Color)(sufficient
                                ?new Color32(143,211,138,255):new Color32(244,139,116,255));
                            Art(labour,sufficient?(Painting("cq-check")!=null?"cq-check":"ui-ic-check"):"cq-cross",14,14);
                        }
                        else
                        {
                            var staff=Cell(line,Heads(r.workers)+(known?" ×":""),68);
                            if(known)staff.style.color=(Color)new Color32(244,139,116,255);
                        }

                        Cell(line,r.productivity.HasValue?ConstructionScreen.DisplayMoney(r.productivity.Value):"—",72);
                        bool signedGain=r.earn.HasValue && Math.Abs(r.earn.Value)>=.005;
                        var gain=Cell(line,signedGain?(r.earn>0?"▲ +":"▼ ")+ConstructionScreen.DisplayMoney(r.earn.Value):r.earn.HasValue?"£0.00":"—",72);
                        if(signedGain)gain.style.color=(Color)(r.earn>=0?new Color32(155,214,138,255):new Color32(244,139,116,255));
                        var add=Order(line,"+",r.id);
                        add.name="construct-in-"+r.id;
                        add.style.width=32;
                        add.style.fontSize=18;
                        add.style.color=(Color)new Color32(148,224,147,255);
                        add.tooltip="";
                        Edge(add,Brass,1,4);
                        PickerOrderArt(add,true);
                    }
                    else
                    {
                        Cell(line,r.reason switch {
                            "locked"=>"Requires research","no_room"=>"No room","no_leg"=>"No eligible rail link",
                            "no_fiscal"=>"No government construction", _=>r.reason?.Replace('_',' ')??"Unavailable"
                        },220);
                        var unavailable=Cell(line,"×",32);
                        unavailable.style.color=(Color)new Color32(245,138,104,255);
                        unavailable.style.height=24;
                        PickerOrderArt(unavailable,false);
                    }
                    var details=new VisualElement();
                    list.Add(details);
                    details.style.display=DisplayStyle.None;
                    void ToggleDetails()
                    {
                        if(details.childCount==0)
                        {
                            Text(details,place,14,true);
                            if((double?)r.inv?["jobless"] is double jobless)
                                Text(details,$"{jobless*1000:N0} jobless in this state across all occupations.",13);
                            if((double?)r.inv?["staffPerUnit"] is double need && need>0 && r.workers.HasValue)
                            {
                                double peasants=(double?)r.inv["staffPool"]??0;
                                Text(details,$"One level needs {need*1000:N0} {r.inv["staffProf"]??"workers"}. Up to {r.workers*1000:N0} local workers can fill those jobs."+
                                    (peasants>0?$" Includes {peasants*1000:N0} peasants who can switch jobs. Wages and land laws affect how quickly they join.":""),13);
                            }
                            if(r.cost.HasValue)Text(details,$"{r.size:0.##} "+(r.size==1?unit:unit+"s")+
                                $" · £{r.size*r.cost:N2} at today’s prices · {r.quote["weeks"]} weeks per {unit}",13,true);
                            if(WeeklyEstimate(r.quote) is string weekly)Text(details,weekly,13);
                            if((string)r.quote["end"] is string end)Text(details,"Rail to "+State(end),13);
                            if((string)r.inv?["hold"] is string hold)Text(details,"Private investors · "+hold.Replace('_',' '),13);
                            var materials=Row(details);
                            foreach(var m in r.quote["materials"])
                            {
                                string gid=(string)m["good"];
                                string title=(string)setup.Tables.Find("goods",gid)?["name"]??gid;
                                ButtonAt(materials,$"{title} × {(double)m["qty"]*r.size:N2}"+((bool)m["shortage"]?" · short":""),()=>Navigate("good",gid));
                            }
                            if(r.quote["materials"].Any(m=>(bool)m["shortage"]))
                                Text(details,"Rationed materials slow construction to half speed.",13,true);
                            if(predicted.TryGetValue(r.id,out var quote))
                            {
                                foreach(var project in quote["projects"] as JArray??new JArray())
                                {
                                    string funding=(bool)project["public"]?"Government":"Private";
                                    string phase=(bool)project["stalled"]?"stalled":(double?)project["work"] is double done?$"{done:P0} done":"under construction";
                                    int projectLevels=(int?)project["levels"]??1;
                                    Text(details,$"{funding} · {projectLevels} {(projectLevels==1?"level":"levels")} · {phase}",13,true);
                                    if(project["cp"] is JObject points)
                                        Text(details,$"Points this week · {(double?)points["bought"]:N1} from the sector · {(double?)points["own"]:N1} from own crews",12);
                                }
                            }
                            if(r.reason=="locked")ButtonAt(details,"Open Technology",()=>Open("research"));
                            if(r.reason=="law"||r.reason=="law_share")ButtonAt(details,"Open Laws",()=>Open("laws"));
                            if(r.queued>0)ButtonAt(details,"Construction queue",()=>Open("construction"));
                        }
                        details.style.display=details.style.display.value==DisplayStyle.None?DisplayStyle.Flex:DisplayStyle.None;
                    }
                    var detailKey=(selected,r.id);
                    if(expandedStates.Contains(detailKey))ToggleDetails();
                    line.AddToClassList(PressSurface);
                    line.RegisterCallback<ClickEvent>(e=>{
                        if(e.target is Button)return;
                        if(!expandedStates.Add(detailKey))expandedStates.Remove(detailKey);
                        ToggleDetails();
                    });
                    BindExpansion(line,selected,Name(selected),place,r.quote,r.inv,
                        r.allowed?null:r.reason??(session.Ended?"Campaign ended":"No construction quote"),
                        r.built,r.queued,r.size,r.room,r.earn);
                }
                all.text=$"(Build All) Queue {(levels==0?"Max":levels.ToString())} in {orders.Count} valid {(orders.Count==1?"state":"states")}";
                all.SetEnabled(orders.Count>0);
                Text(list,"+ queues government construction, paid from the construction budget. Click a row for materials, funding and staffing.",13);
                if(forecast?["investors"] is JObject investors)
                {
                    string[] locked=plan["missing"]?[selected]?.Values<string>().ToArray()??Array.Empty<string>();
                    var candidates=forecasts.Values.Where(x=>(bool?)x["candidate"]==true).ToList();
                    var go=candidates.Where(x=>(string)x["hold"]==null).ToList();
                    var hold=candidates.GroupBy(x=>(string)x["hold"]).OrderByDescending(g=>g.Count()).FirstOrDefault()?.Key;
                    string info=(bool?)investors["fixed"]==true?"Every state has one":
                        (bool?)investors["public"]==true?"Only the government builds this":
                        locked.Length>0?"Locked · research "+string.Join(", ",locked.Select(Tech)):
                        go.Count>0?"Investors will build in "+(go.Count==1?State((string)go[0]["state"]):go.Count+" states"):
                        hold==null?"No investor figures yet":"Investors won’t build · "+hold.Replace('_',' ');
                    var verdict=Text(list,info,13,true);
                    verdict.style.backgroundImage=Lacquer(true);
                    verdict.style.paddingLeft=6;
                    verdict.tooltip=string.Join("\n",candidates.Select(x=>State((string)x["state"])+" · "+((string)x["hold"]??"eligible").Replace('_',' ')));
                    foreach(string id in locked)ButtonAt(list,Tech(id),()=>Open("research",id));
                }
                if(forecast?["subsidy"] is JObject sb && (bool?)(forecast["investors"] as JObject)?["public"]!=true)
                {
                    string type=selected;
                    bool active=sb["active"].Any(x=>(string)x["type"]==type && (string)x["kind"]=="subsidy");
                    var subsidy=WelcomeLine(list,"ui-ic-coin",22);
                    bool queued=SubsidyQueued(type,!active);
                    string receipt=Name(type)+" · "+(active?"End":"Start")+" nationwide subsidy queued.";
                    var toggle=ButtonAt(subsidy,active?"Stop subsidy":"Subsidise "+Name(type),()=>{
                        if(session!=pickerSession || session.DisplayDay.Week!=pickerWeek || session.Ended ||
                            SubsidyQueued(type,!active))return;
                        try
                        {
                            session.Issue(JObject.FromObject(new {kind="nudge",nation,args=new {kind="subsidy",type,on=!active,buildingName=Name(type)}}));
                            pending=receipt;
                            PaintRows();
                        }
                        catch(Exception e){status.text=e.Message;}
                    });
                    string unavailable=active?null:(string)sb["reason"];
                    toggle.tooltip=queued?receipt:unavailable?.Replace('_',' ')??"The treasury covers this building type's weekly losses.";
                    toggle.SetEnabled(!queued&&!session.Ended&&unavailable==null);
                    if(queued)Text(list,receipt,13,true);
                    if((double?)sb["weekly"]>=.5)Text(subsidy,$"£{(double)sb["weekly"]:N1} losses /wk · {sb["eligible"]} sites",12);
                }
                if(plan["sold"]?.Values<string>().Contains(selected)==true)
                {
                    Text(list,"Laissez-faire · Private owners buy one state-owned building each month at build cost, most profitable first. Change the Economic System law to keep it.",13,true);
                    ButtonAt(list,"Economic System",()=>Open("laws"));
                }
                if(plan["later"]?[selected] is JArray later && later.Count>0)
                {
                    Text(list,"Better production methods to come",13);
                    var linksToTech=Row(list);
                    foreach(string id in later.Values<string>().Take(3))ButtonAt(linksToTech,Tech(id),()=>Open("research",id));
                    if(later.Count>3)Text(linksToTech,"+"+(later.Count-3),13);
                }
                var queueStatus=Row(list);
                int under=predicted.Values.Sum(x=>(x["projects"] as JArray)?.Count??0);
                Text(queueStatus,$"{under} under way · {(forecast?["queue"] as JArray)?.Count??0} waiting",13);
                ButtonAt(queueStatus,"Open queue",()=>Open("construction"));
                ButtonAt(queueStatus,"Construction budget",()=>Open("budget"));
                if(orders.Count==0)Text(list,availableOnly?"No eligible states. Clear the filter to see why.":"No states can build this type now.",13);
            }
            filter.clicked+=()=>{visit.availableOnly=availableOnly=!availableOnly;PaintRows();};
            void PaintOverview()
            {
                overviewBody.Clear();
                if(fixedType!=null && Group(fixedType)==group)
                {
                    Text(overviewBody,Name(fixedType),16,true);
                    Text(overviewBody,FixedBuildingNote(fixedType),14).style.whiteSpace=WhiteSpace.Normal;
                }
                var head=WelcomeLine(overviewBody,"ui-ic-crane",22);
                string destination=(string)view["pickedState"];
                Text(head,destination==null?"Choose a building":"Build in "+State(destination),16,true).style.flexGrow=1;
                ButtonAt(head,"Queue",()=>Open("construction"));
                var categories=Row(overviewBody);
                categories.style.flexWrap=Wrap.Wrap;
                foreach(string category in types.Select(Group).Distinct()){
                    string key=category;
                    var tab=ButtonAt(categories,key,()=>{
                        visit.group=group=key;tiles.scrollOffset=Vector2.zero;PaintDock();PaintOverview();
                    },key==group);
                    Strip(tab,key==group);
                }
                var options=Row(overviewBody);
                options.style.flexWrap=Wrap.Wrap;
                foreach(string id in types){
                    if(Group(id)!=group)continue;
                    var option=ButtonAt(options,"",()=>Choose(id));
                    option.name="choose-building-"+id;
                    option.style.width=Length.Percent(32);
                    option.style.marginLeft=option.style.marginRight=2;
                    option.style.minWidth=0;
                    option.style.flexShrink=0;
                    option.style.height=79;
                    option.style.marginBottom=4;
                    option.style.flexDirection=FlexDirection.Column;
                    option.style.justifyContent=Justify.FlexEnd;
                    option.style.alignItems=Align.Stretch;
                    option.style.backgroundImage=Painting(Icon(id),true);
                    option.style.backgroundSize=new BackgroundSize(BackgroundSizeType.Cover);
                    var label=Text(option,Name(id),13,true);
                    label.style.backgroundColor=new Color(.04f,.08f,.12f,.87f);
                    label.style.whiteSpace=WhiteSpace.Normal;
                    label.style.unityTextAlign=TextAnchor.MiddleCenter;
                    label.pickingMode=PickingMode.Ignore;
                    option.tooltip="Review construction costs for "+Name(id)+(destination==null?"":" in "+State(destination));
                }
                Text(overviewBody,"Production in States",16,true);
                var columns=Row(overviewBody);
                void Sort(string key,string label,int width,string tip)
                {
                    var b=ButtonAt(columns,label+(sortBy==key?(descending?" ↓":" ↑"):""),()=>{
                        visit.descending=descending=key==sortBy?!descending:key!="name";
                        visit.sort=sortBy=key;
                        PaintOverview();
                    },sortBy==key);
                    Strip(b,sortBy==key);
                    b.style.width=width;
                    b.style.paddingLeft=b.style.paddingRight=2;
                    b.style.fontSize=12;
                    b.tooltip=tip;
                }
                Sort("name","State",163,"Sort by name");
                Sort("population","Population",90,"Sort by population");
                Sort("gdp","GDP Contribution",130,"Sales less inputs this week × 52");
                var rows=plan["states"].Children().ToArray();
                var total=rows.Sum(x=>(double?)x["gdp"]??0);
                var ordered=sortBy=="name" ? rows.OrderBy(x=>State((string)x["state"])) :
                    rows.OrderBy(x=>(descending?-1:1)*((double?)x[sortBy]??-1));
                foreach(var state in sortBy=="name" && descending?ordered.Reverse():ordered.AsEnumerable())
                {
                    string sid=(string)state["state"];
                    var row=WelcomeLine(overviewBody,null);
                    row.style.backgroundImage=Lacquer(true);
                    var link=ButtonAt(row,State(sid),()=>Navigate("state",sid));
                    link.style.width=163;
                    link.style.height=StyleKeyword.Auto;
                    link.style.minHeight=25;
                    link.style.paddingLeft=link.style.paddingRight=3;
                    link.style.whiteSpace=WhiteSpace.Normal;
                    link.style.fontSize=12;
                    link.tooltip="Open "+State(sid);
                    double? pop=(double?)state["population"];
                    var count=Text(row,Heads(pop),13);
                    count.style.width=90;
                    count.style.unityTextAlign=TextAnchor.MiddleRight;
                    double gdp=(double)state["gdp"];
                    var value=Text(row,ConstructionScreen.DisplayMoney(gdp),13,true);
                    value.style.width=123;
                    value.style.unityTextAlign=TextAnchor.MiddleRight;
                    var share=new VisualElement();
                    row.Add(share);
                    share.style.width=20*Mathf.Clamp01(total>0?(float)(gdp/total):0);
                    share.style.height=12;
                    share.style.backgroundColor=Brass;
                    value.tooltip=share.tooltip=total>0?$"{gdp/total:P1} of national GDP":"No GDP share yet";
                }
                Text(overviewBody,group,16,true);
                var cards=Row(overviewBody);
                cards.style.flexWrap=Wrap.Wrap;
                var busyLevels=plan["queue"].Concat(plan["sites"]).ToArray();
                foreach(string id in types.Where(t=>Group(t)==group))
                {
                    var card=ButtonAt(cards,"",()=>Choose(id));
                    card.style.width=197;
                    card.style.height=54;
                    card.style.flexDirection=FlexDirection.Row;
                    Art(card,Icon(id),35,35);
                    double built=(double?)plan["builtByType"]?[id]??0;
                    double queued=busyLevels.Where(x=>(string)x["type"]==id).Sum(x=>(double?)x["size"]??1)+ChangedLevels(id);
                    var caption=Text(card,Name(id)+"\n"+$"{built:0.#} built"+(queued>0?$" · {queued:0.#} queued":""),12);
                    caption.style.flexShrink=1;
                    caption.pickingMode=PickingMode.Ignore;
                    bool locked=lockedTypes.Contains(id);
                    card.tooltip=locked?"Locked · check Technology":Name(id)+" · compare states";
                    if(locked)card.style.opacity=.6f;
                }
                Text(overviewBody,$"{busyLevels.Sum(x=>(double?)x["size"]??1)+levelChanges.Values.Sum():0.#} levels queued or under construction. Pick a building to see where it pays best.",13);
            }
            if(overview)
            {
                foreach(var child in panel.contentContainer.Children())child.style.display=child==overviewBody?DisplayStyle.Flex:DisplayStyle.None;
                PaintDock();
                PaintOverview();
            }
            else Choose(selected);
            Decorate(panel);
        }
    }
}
