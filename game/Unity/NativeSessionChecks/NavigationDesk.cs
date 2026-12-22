#if QUEUE_CHECK && !SLOTS_ONLY
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Ledger.Player;
using Newtonsoft.Json.Linq;

partial class NavigationDesk
{
    sealed class Pump : SynchronizationContext
    {
        readonly ConcurrentQueue<(SendOrPostCallback callback,object state)> work=new();
        internal readonly Queue<TaskCompletionSource<bool>> frames=new();
        public override void Post(SendOrPostCallback callback,object state)=>work.Enqueue((callback,state));
        internal void Tick()
        {
            Time.frameCount++;
            int count=frames.Count;
            while(count-->0)frames.Dequeue().SetResult(true);
            while(work.TryDequeue(out var item))item.callback(item.state);
        }
    }

    static class Awaitable
    {
        internal static Task NextFrameAsync()
        {
            var next=new TaskCompletionSource<bool>();
            ((Pump)SynchronizationContext.Current).frames.Enqueue(next);
            return next.Task;
        }
    }

    static class Time
    {
        internal static int frameCount;
        internal const float unscaledDeltaTime=.004f;
    }

    sealed class Element
    {
        internal string name,text;
        internal Element parent;
        internal object panel=>null;
        internal IEnumerable<Element> Children()=>Array.Empty<Element>();
        internal void Add(Element child)=>child.parent=this;
    }

    sealed class PaintingBatch : IDisposable
    {
        internal void Start(bool buildings){}
        internal void Directory(JObject view){}
        public void Dispose(){}
    }

    sealed class Visit
    {
        internal string route;
        internal int week,orders;
        internal Action reopen;
    }

    sealed class Log
    {
        internal Exception error;
        internal void LogException(Exception e)=>error=e;
    }

    readonly Pump pump=new();
    readonly Log Debug=new();
    readonly Element feedback=new(),page=new();
    readonly Queue<Action> queuedActions=new();
    readonly HashSet<string> preparedRoutes=new();
    static readonly HashSet<string> ExtraPages=new(){"freight","overseas","radicals","log","gazette"};
    readonly List<Visit> visits=new();
    readonly List<string> openings=new();
    readonly List<int> issued=new();
    readonly Dictionary<string,int> issuedLevels=new(StringComparer.Ordinal);
    readonly List<(string route,int week,int orders,long day,int version,bool early,double ms)> mounts=new();
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly List<(string scenario,double mount,double handler)> measurements=new();
    CampaignSession session;
    PaintingBatch mountingArt;
    bool repaying=>false;
    Visit activeVisit,refreshVisit;
    PendingEarlyReport pendingEarlyReport;
    ReportSnapshot[] reportCache=new ReportSnapshot[4];
    Task activeStep=Task.CompletedTask;
    Action nextAction;
    volatile bool stopPlayback;
    bool busy,stepping,readingReport,automaticStep,goingBack,orderDebug;
    bool goodsHitPending;
    bool measure;
    int stepOrders,stepPending,navigationVersion,shownOrders,alertIndex,lastBudgetTab;
    double speed=1,credit;
    string pending,opening;
    double clicked;
    int clickId;
    Exception failure;
    const string Nation="usa";

    static void Require(bool ok,string message)
    {
        if(!ok)throw new InvalidDataException(message);
    }

    PaintingBatch PreparePaintings(string source,int version)=>null;
    void Opening(string source){opening="Opening "+source;openings.Add(opening);}
    void DrawAtlas(){}
    void Refresh(){}
    void RefreshLesson(){}
    void ReceiveAlerts(bool initial){}
    void NotifyDesk(int previous){}
    void Pause()=>speed=0;
    Element Panel()=>page;
    void Failed(Element panel,Exception error)=>failure=error;
    void Desk(){CancelNavigation();activeVisit=null;visits.Clear();}
    void CampaignMenu(){}
    void Decorate(Element element){}
    void SaveMenu(){}
    void NewGame(){}
    void Plan(string type){}
    void Alerts(){}
    void Frame(string route){}
    void Navigate(string route)=>Open(route);
    bool NeedsReport()=>activeVisit!=null &&
        (activeVisit.week!=session.DisplayDay.Week || activeVisit.orders!=session.OrderVersion);

    void ReloadReport()
    {
        refreshVisit=activeVisit;
        try{activeVisit.reopen();}
        finally{refreshVisit=null;}
    }

    void Open(string name,string state=null)
    {
        var owner=session;
        string source=ReportSource(name,state);
        int id=clickId;
        double start=clicked;
        var reload=refreshVisit;
        ReadReport(source,view=>{
            try
            {
                Require(owner==session,"old session mounted");
                Require(id==clickId,"superseded click mounted");
                Require((int)view["week"]==session.DisplayDay.Week,"wrong mounted week");
                Require((string)view["nation"]==Nation,"wrong mounted nation");
                if(reload!=null)Require(activeVisit==reload && refreshVisit==reload,"refresh replaced visit");
                if(stepping)
                {
                    var p=pendingEarlyReport;
                    Require(p!=null && p.owner==owner && p.step==activeStep,"wrong early owner");
                    Require(p.version==navigationVersion && p.orders==owner.OrderVersion &&
                        p.request.day==owner.DisplayDay.Index,"stale early report");
                }
                if(reload==null && activeVisit!=null)visits.Add(activeVisit);
                var visit=reload??new Visit();
                visit.route=name;
                visit.week=(int)view["week"];
                visit.orders=owner.OrderVersion;
                visit.reopen=()=>Open(name,state);
                activeVisit=visit;
                mounts.Add((name,visit.week,visit.orders,owner.DisplayDay.Index,navigationVersion,
                    stepping,clock.Elapsed.TotalMilliseconds-start));
            }
            catch(Exception e){failure=e;}
        },readOnlyReport:(name is "buildings" or "workforce") && state==null && reload==null,
            omitHouseholds:name=="population",
            budgetOverview:name=="budget" && reload==null &&
                (state is "overview" or "budget" or "states" or "assets" or "debt"));
    }

    void Click(string route)
    {
        clickId++;
        clicked=clock.Elapsed.TotalMilliseconds;
        Go(route);
    }

    void Check()
    {
        if(failure!=null)throw new InvalidDataException("desk failure",failure);
        if(Debug.error!=null)throw new InvalidDataException("worker failure",Debug.error);
    }

    void Tick()
    {
        Thread.Sleep(4);
        pump.Tick();
        Update();
        Check();
    }

    void Until(Func<bool> done,string label)
    {
        long start=clock.ElapsedMilliseconds;
        while(!done())
        {
            if(clock.ElapsedMilliseconds-start>60000)throw new TimeoutException(label);
            Tick();
        }
        Check();
    }

    void Idle()=>Until(()=>!busy && nextAction==null && queuedActions.Count==0 &&
        pendingEarlyReport==null && !NeedsReport(),"desk idle");

    void WeekStart()
    {
        while(session.DisplayDay.DayOfWeek!=0)
        {
            Step(false,7-session.DisplayDay.DayOfWeek);
            Idle();
        }
    }

    void StartDay()
    {
        Require(!busy && !session.DisplayDay.WeekEnd,"expected non-final idle day");
        credit=0;
        Step(false,1);
        // Defer requests a stop. Give PlayDays a chance to enter the first day.
        Require(SpinWait.SpinUntil(()=>session.earlyWindow || activeStep.IsCompleted,10000),"start day");
        Require(session.earlyWindow && !activeStep.IsCompleted,"missed opening window");
    }

    void StartTab(string route)
    {
        Console.Error.WriteLine("queue step-start "+route);
        Desk();
        WeekStart();
        int before=mounts.Count;
        long day=session.DisplayDay.Index;
        int orders=session.OrderVersion;
        StartDay();
        var step=activeStep;
        Click(route);
        bool eligible=EarlyReport(ReportSource(route,null));
        int version=navigationVersion;
        Until(()=>mounts.Count>before,route+" mount");
        var mount=mounts[before];
        Console.Error.WriteLine($"queue step-start {route} {mount.ms:F2} ms early={mount.early}");
        Require(mount.route==route && mount.orders==orders,"wrong step-start report");
        if(eligible && !measure)Require(mount.early && mount.day==day && mount.version==version &&
            activeStep==step,"eligible tab missed active step "+route);
        measurements.Add((route,mount.ms,double.NaN));
        Idle();
        Require(mounts.Count==before+1,"duplicate step-start mount");
    }

    void Switch()
    {
        Console.Error.WriteLine("queue superseded navigation");
        Desk();
        WeekStart();
        int before=mounts.Count;
        StartDay();
        Click("budget");
        Click("buildings");
        Click("markets");
        Idle();
        Require(mounts.Count==before+1 && mounts[before].route=="markets","switch mounted wrong report");
    }

    void SwitchGoods()
    {
        Console.Error.WriteLine("queue repeated scoped Goods navigation");
        Desk();
        var grain=session.Inspect("ui/good|grain",false,()=>false);
        string state=(string)grain["capital"];
        var goods=(JArray)grain["commodities"];
        string second=(string)goods.First(row=>(string)row["id"]!="grain")["id"];
        Require(!string.IsNullOrEmpty(state) && !string.IsNullOrEmpty(second),"Goods fixture");
        string source="ui/good|grain|"+state;
        var request=new Ledger.Simulation.GoodsRequest("grain",state,2,false);
        var expected=session.Inspect(source,false,()=>false,request);
        int orders=session.OrderVersion;
        int accepted=0;
        JObject result=null;
        void Superseded(JObject view)=>failure=new InvalidDataException("superseded Goods callback");
        void Accept(JObject view){accepted++;result=view;}
        void CheckLocal()
        {
            var report=result?["goodsReport"];
            Require(accepted==1 && opening==null && session.OrderVersion==orders,
                "scoped Goods changed orders, left feedback or mounted incorrectly");
            Require(report!=null && result["goodsFallback"]==null && (bool?)report["complete"]==true &&
                (string)report["requested"]=="grain" && (string)report["good"]=="grain" &&
                (string)report["state"]==state && (int?)report["tab"]==2 && (bool?)report["partners"]==false,
                "wrong scoped Local Prices report or fallback");
        }
        ReadReport(source,Superseded,goodsRequest:new Ledger.Simulation.GoodsRequest("grain",state,1,true));
        Require(readingReport,"first Goods read did not stay pending");
        ReadReport("ui/good|"+second+"|"+state,Superseded,
            goodsRequest:new Ledger.Simulation.GoodsRequest(second,state,1,true));
        ReadReport(source,Accept,goodsRequest:request);
        Idle();
        CheckLocal();
        Require(JToken.DeepEquals(result,expected),"wrong scoped Goods report");

        // Hold the worker at the same stop callback as EarlyReportChecks so that
        // neither admission nor delivery depends on how long a day takes.
        void CheckDetached()
        {
            Console.Error.WriteLine("queue exact scoped Goods before day work");
            var market=new Ledger.Simulation.GoodsRequest("grain",state,1,true);
            string before=session.Snapshot().Serialize();
            long day=session.DisplayDay.Index;
            session.Inspect(source,false,()=>false,market);
            expected=session.Inspect(source,false,()=>false,request);
            orders=stepOrders=session.OrderVersion;
            stepPending=session.PendingOrders.Count;
            Require(!busy && stepPending==0 && !session.DisplayDay.WeekEnd,"expected idle Goods fixture");
            accepted=0;
            result=null;
            using var entered=new ManualResetEventSlim();
            using var release=new ManualResetEventSlim();
            busy=stepping=automaticStep=true;
            stopPlayback=false;
            activeStep=session.StartStep(false,1,()=>{
                entered.Set();
                if(!release.Wait(TimeSpan.FromSeconds(10)))throw new TimeoutException("Blocked Goods desk");
                return true; // Leave the fixture on the same day.
            });
            void Uninterrupted()
            {
                Require(stepping && !activeStep.IsCompleted && session.DisplayDay.Index==day &&
                    !stopPlayback && !readingReport && pendingEarlyReport==null && session.earlyRequest==null &&
                    nextAction==null && queuedActions.Count==0,"exact Goods request deferred or stopped playback");
            }
            try
            {
                Require(entered.Wait(TimeSpan.FromSeconds(10)),"missing held Goods worker");
                ReadReport(source,Superseded,goodsRequest:market);
                Uninterrupted();
                Require(goodsHitPending,"missing Market admission");
                CancelNavigation();
                ReadReport(source,Accept,goodsRequest:request);
                Uninterrupted();
                Require(goodsHitPending && accepted==0,"missing Local Prices admission");
                pump.Tick();
                Check();
                Uninterrupted();
                CheckLocal();
                Require(!goodsHitPending && !ReferenceEquals(result,expected) && JToken.DeepEquals(result,expected),
                    "detached Local Prices payload mismatch");
                result["goodsReport"]["state"]="presenter edit";
                Require((string)expected["goodsReport"]["state"]==state &&
                    !session.TryTakeGoods(source,request,day,orders,out _),"shared or reusable Goods report");
            }
            finally
            {
                release.Set();
                try { activeStep.GetAwaiter().GetResult(); }
                finally { session.AcceptStep();activeStep=Task.CompletedTask;Ready(); }
            }
            pump.Tick();
            Check();
            Require(accepted==1 && session.DisplayDay.Index==day && session.Snapshot().Serialize()==before,
                "detached Goods navigation repeated or changed the campaign");
        }
        WeekStart();
        if(session.ReuseGoods)CheckDetached();

        Console.Error.WriteLine("queue scoped Goods during automatic step");
        orders=session.OrderVersion;
        accepted=0;
        result=null;
        StartDay();
        ReadReport(source,Accept,goodsRequest:request);
        // The worker can finish before admission or delivery. Both paths must retain the slice.
        if(pendingEarlyReport!=null)
            Require(pendingEarlyReport.request.goodsRequest is Ledger.Simulation.GoodsRequest early &&
                early.Good=="grain" && early.State==state && early.Tab==2 && !early.Partners,
                "early Goods request lost scope");
        Idle();
        CheckLocal();
    }

    void Replace(CampaignSession other,bool early)
    {
        Console.Error.WriteLine("queue replace "+(early?"early":"ordinary"));
        Desk();
        if(early)WeekStart();
        int before=mounts.Count;
        var original=session;
        if(early)StartDay();
        Click(early?"markets":"construction");
        Require(early?pendingEarlyReport!=null:readingReport,"replacement missed read");
        session=other;
        reportCache=new ReportSnapshot[4];
        CancelNavigation();
        Idle();
        Require(mounts.Count==before,"replaced session mounted");
        if(early)original.AcceptStep();
        session=original;
        reportCache=new ReportSnapshot[4];
        CancelNavigation();
    }

    void ChangeOrders(JObject command)
    {
        Console.Error.WriteLine("queue issue and cancel during read");
        Desk();
        int before=mounts.Count;
        Click("construction");
        Require(readingReport,"construction read missing");
        int version=session.OrderVersion;
        session.Issue((JObject)command.DeepClone());
        session.Issue(JObject.FromObject(new{kind="state_build_cancel",nation=Nation,args=new{index=0}}));
        Require(session.OrderVersion==version+2,"order version did not advance");
        Idle();
        Require(mounts.Count==before+1 && mounts[before].orders==version+2,"stale order mount");
        Require(activeVisit.orders==session.OrderVersion && !NeedsReport(),"order refresh missing");
    }

    void Boundary()
    {
        Console.Error.WriteLine("queue final day and refresh");
        Desk();
        while(!session.DisplayDay.WeekEnd)
        {
            int remaining=6-session.DisplayDay.DayOfWeek;
            Require(remaining>0,"unexpected final day");
            Step(false,remaining);
            Idle();
        }
        int week=session.DisplayDay.Week;
        int before=mounts.Count;
        // Final days have no early window, so hold the worker in Observe until the click.
        var previousObserve=session.Observe;
        int entered=0,release=0;
        session.Observe=(reasons,alerts)=>{
            Volatile.Write(ref entered,1);
            SpinWait.SpinUntil(()=>Volatile.Read(ref release)!=0);
            previousObserve?.Invoke(reasons,alerts);
        };
        try
        {
            Step(false,1);
            Require(stepping,"final day did not start");
            Require(SpinWait.SpinUntil(()=>Volatile.Read(ref entered)!=0 || activeStep.IsCompleted,10000),"start final day");
            Require(Volatile.Read(ref entered)!=0 && !activeStep.IsCompleted,"missed final day");
            Click("markets");
        }
        finally
        {
            session.Observe=previousObserve;
            Volatile.Write(ref release,1);
        }
        Idle();
        Require(session.DisplayDay.Week==week+1 && mounts.Count==before+1 &&
            mounts[before].week==week+1 && !mounts[before].early,"final-day mount");
        var visit=activeVisit;
        before=mounts.Count;
        Step(false,7);
        Idle();
        Require(session.DisplayDay.Week==week+2 && mounts.Count==before+1 &&
            activeVisit==visit && activeVisit.week==week+2,"weekly refresh lost visit");
    }

    async void Order(int number,string type,double start)
    {
        if(QueueAction(()=>Order(number,type,start)))return;
        measurements.Add(("order-"+(number+1),double.NaN,clock.Elapsed.TotalMilliseconds-start));
        var active=session;
        busy=true;
        try
        {
            var plan=await Task.Run(()=>active.Inspect("plan/"+type));
            Require(active==session,"order session changed");
            var row=EarlyReportChecks.EligibleRow(plan,issuedLevels);
            Require(row!=null,"missing build choice");
            string state=(string)row["state"];
            active.Issue(EarlyReportChecks.Build(Nation,type,row));
            issuedLevels.TryGetValue(state,out int used);
            issuedLevels[state]=used+1;
            issued.Add(number);
        }
        catch(Exception e){failure=e;}
        finally{Ready();}
    }

    void Burst(string type)
    {
        Console.Error.WriteLine("queue construction burst");
        issuedLevels.Clear();
        Desk();
        WeekStart();
        Click("construction");
        Idle();
        var visit=activeVisit;
        int version=session.OrderVersion;
        int before=mounts.Count;
        double start=clock.Elapsed.TotalMilliseconds;
        for(int i=0;i<12;i++)
        {
            double due=start+i*350;
            Until(()=>clock.Elapsed.TotalMilliseconds>=due,"burst click");
            Order(i,type,clock.Elapsed.TotalMilliseconds);
            Console.Error.WriteLine($"queue order {i+1}/12 issued {issued.Count} waiting {queuedActions.Count}");
        }
        Idle();
        Require(issued.SequenceEqual(Enumerable.Range(0,12)),"order FIFO");
        Require(session.OrderVersion==version+12,"missing order");
        Require(activeVisit==visit && activeVisit.orders==session.OrderVersion &&
            mounts.Count>before && !NeedsReport(),"construction refresh lost visit");
    }

    void Exercise(CampaignSession other,bool measure)
    {
        // Keep a nonzero gear without allowing automatic credit to start unrelated steps.
        speed=.0001;
        double gear=speed;
        this.measure=measure;
        var build=EarlyReportChecks.Building(session,Nation);
        for(int i=0;i<(measure?3:1);i++)
        {
            StartTab("buildings");
            StartTab("trade");
            StartTab("markets");
        }
        if(!measure)
        {
            StartTab("laws");
            StartTab("population");
            StartTab("workforce");
            StartTab("research");
            Switch();
            SwitchGoods();
            Replace(other,false);
            Replace(other,true);
            ChangeOrders(build.command);
            Boundary();
        }
        Burst(build.type);
        Require(speed==gear,"playback speed changed");
        Require(openings.Count>0,"no opening feedback");
        if(measure)
        {
            Console.WriteLine("scenario,click_to_mount_ms,order_click_to_handler_ms");
            string Ms(double value)=>double.IsNaN(value)?"":value.ToString("F2",CultureInfo.InvariantCulture);
            foreach(var row in measurements)
                Console.WriteLine($"{row.scenario},{Ms(row.mount)},{Ms(row.handler)}");
        }
        Console.Error.WriteLine($"queue passed in {clock.Elapsed.TotalSeconds:F1}s");
    }

    internal static void Run(string root,string content,bool measure)
    {
        Console.Error.WriteLine("queue loading Earth 1836 USA");
        using var main=EarlyReportChecks.Fresh(Path.Combine(root,"main"),content,"earth1836",Nation);
        using var other=EarlyReportChecks.Fresh(Path.Combine(root,"other"),content,"earth1836",Nation);
        var desk=new NavigationDesk{session=main};
        var prior=SynchronizationContext.Current;
        SynchronizationContext.SetSynchronizationContext(desk.pump);
        try{desk.Exercise(other,measure);}
        finally
        {
            desk.stopPlayback=true;
            try{desk.activeStep.GetAwaiter().GetResult();}
            finally{SynchronizationContext.SetSynchronizationContext(prior);}
        }
    }
}
#endif
