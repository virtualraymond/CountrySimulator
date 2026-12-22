using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Ledger.Simulation;
using Newtonsoft.Json.Linq;

namespace Ledger.Player
{
    public sealed class CampaignSession : IDailySystems, IDailyWork, IDisposable
    {
        readonly SaveSlots slots;
        readonly string map;
        readonly int nation;
        readonly Transactions transaction;
        readonly HashSet<string> commands = new HashSet<string>(NativeOrders.Kinds, StringComparer.Ordinal);
        readonly NativeForecast forecast = new NativeForecast();
        readonly Dictionary<string,int> activityCategories=new Dictionary<string,int>(StringComparer.Ordinal);
        readonly MarketViews markets = new MarketViews();
        readonly ProgressViews progress = new ProgressViews();
        readonly SocietyViews society = new SocietyViews();
        readonly DiplomacyViews diplomacy = new DiplomacyViews();
        readonly ResearchViews research;
        readonly StatusViews status;
        readonly IndustryViews industry;
        readonly LawViews laws = new LawViews();
        readonly TransportViews transport = new TransportViews();
        readonly ConstructionViews construction = new ConstructionViews();
        readonly BuildingViews buildings;
        readonly AlertViews alerts = new AlertViews();
        readonly BudgetViews budget = new BudgetViews();
        readonly TradeViews trade;
        readonly PopulationViews population = new PopulationViews();
        readonly ContextViews context = new ContextViews();
        JObject scratch;
        JArray reasons;
        double nextSequence;
        string result;
        bool disposed;

        public readonly DailyClock Clock;
        public string LastStage { get; private set; }
        // Unity keeps reading the previous publication until it accepts the entire
        // batch (including the clock). Only the worker touches the live world.
        readonly object worker = new object();
        readonly Queue<JObject> orders = new Queue<JObject>();
        // The UI can read accepted choices even while the worker owns the world.
        // The published inbox retains orders that missed the current week's opening.
        readonly List<JObject> pendingOrders = new List<JObject>();
        internal IReadOnlyList<JObject> PendingOrders => pendingOrders;
        bool reading, repaying;
        JObject latest, displayed;
        SimulationDay displayedDay;
        public JObject View => displayed ?? latest;
        public SimulationDay DisplayDay => displayed == null ? Clock.Next : displayedDay;

        // Only the simulation worker reads the published world during a step.
        // No UI delegates or shared report tokens cross this handoff.
        internal sealed class EarlyRequest
        {
            internal readonly long day;
            internal readonly string source;
            internal readonly bool omitHouseholds;
            internal readonly GoodsRequest? goodsRequest;
            internal volatile JObject result;
            internal volatile bool failed;
            internal EarlyRequest(long day,string source,bool omitHouseholds=false,GoodsRequest? goodsRequest=null)
            {
                this.day=day;
                this.source=source;
                this.omitHouseholds=omitHouseholds;
                this.goodsRequest=goodsRequest;
            }
        }
        internal volatile EarlyRequest earlyRequest;
        internal volatile bool earlyWindow;

        void ReadEarlyAtBoundary(string phase)
        {
            var request=earlyRequest;
            if(request==null || !earlyWindow || request.failed || request.result!=null ||
                transaction.Next.Index!=request.day || transaction.Next.WeekEnd)return;
            try
            {
                var report=Describe(transaction.Published,request.source,request.omitHouseholds,goodsRequest:request.goodsRequest);
                if(earlyRequest==request)request.result=(JObject)report.DeepClone();
            }
            catch(Exception)
            {
                // An optional read must never abort settlement. Retry normally after the step.
                request.failed=true;
            }
        }

        internal Task StartStep(bool week, int days, Func<bool> stopped)
        {
            if (displayed != null) throw new InvalidOperationException("Step already running");
            displayedDay = Clock.Next;
            int beforeStep;
            lock (orders)
            {
                if (repaying) throw new InvalidOperationException("Repayment in progress.");
                displayed = latest;
                // A tooltip may still be reading the inbox. Orders accepted
                // before this click belong to this opening, even in that case.
                beforeStep = orders.Count;
            }
            return Task.Run(() =>
            {
                lock (worker)
                {
                    lock (orders)
                        for (int i = 0; i < beforeStep; i++) transaction.Issue(orders.Dequeue());
                    if (days == 0) Advance(week);
                    else PlayDays(days, stopped);
                }
            });
        }

        internal void AcceptStep()
        {
            lock (orders)
            {
                displayed = null;
                FlushOrders();
                if (displayedDay.Week != Clock.Next.Week) SyncPending();
            }
        }

        void SyncPending()
        {
            pendingOrders.Clear();
            foreach (var order in transaction.Published.Inbox.OfType<JObject>())
                if (((string)order["args"]?["receiptId"])?.StartsWith("desktop-", StringComparison.Ordinal) == true)
                    pendingOrders.Add(order);
            pendingOrders.AddRange(orders);
        }

        // Readers also enumerate the inbox. Never wait for one on Unity's
        // thread. This short gate only protects the handoff of pending orders.
        void FlushOrders()
        {
            if (reading || displayed != null) return;
            while (orders.Count > 0) transaction.Issue(orders.Dequeue());
        }
        public bool Ended => View["ended"]?.Type == JTokenType.String;
        // Opt in for this campaign session only. Loading a save starts a new session.
        public bool AutosaveEnabled { get; set; }
        Task<string> autosave = Task.FromResult<string>(null);
        public string Warning
        {
            get
            {
                var pending = autosave;
                return pending.IsCompleted ? pending.GetAwaiter().GetResult() : null;
            }
        }

        // No external exchange is involved in a native settlement.
        public long ExchangeTicks => 0;
        public double WorkerMs => 0;
        public long ExchangeBytes => 0;

        public CampaignSession(string content, string temporary, SaveSlots storage, CampaignSetup setup,
            SaveEnvelope save, bool fresh, bool measure = false, bool consumeOpeningRows = false)
        {
            trade = new TradeViews(progress);
            slots = storage;
            map = setup.Map;
            var data = NativeData.Load(content, setup);
            var notes = new JArray();
            var restored = fresh ? null : NativeSaveReader.OpenWorld(save, content, setup, data, notes);
#if !LEDGER_PARITY
            NativeData.CompactPlayerMap(data);
#endif
            result = string.Join(" · ", notes.Select(x => (string)x["kind"] switch
            {
                "tables-changed"=>"Game data changed since this campaign was saved.",
                "ids-added"=>"New goods are available.",
                "save-filled"=>"Missing save data was restored with defaults.",
                "save-needs-changed"=>"Household needs changed since this save.",
                "save-merged-buildings"=>"Matching buildings were combined.",
                "save-trade-centres"=>"Trade centres were updated.",
                _=>"This save was updated for the current game."
            }));
            nation = setup.Tables["nations"].IndexOf(save.Nation);
            if (nation < 0) throw new InvalidDataException("Nation absent from selected map");
            var world = restored ?? new NativeWorld(save, data);
            NativeRoutes.EnableTable(world);
            NativeMigration.EnableOrigins(world);
            world.EnableAccountRows();
            reasons = new JArray();
            scratch = new JObject();
            if (fresh)
            {
                // The opening world is private until the entire settlement succeeds.
                // WeeklySchedule advances all interim days and commits week zero.
                var alerts = (JArray)world.State["alerts"];
                int existing = alerts.Count;
                world.State["week"] = -1;
                foreach (var pause in NativeWeek.Run(world, reasons, scratch: scratch, journalOnly: true)) { }
                if ((int)world.State["week"] != 0 || world.State["dayOfWeek"] != null)
                    throw new InvalidDataException("Incomplete campaign preparation");
                // Settlement has already sampled mood again at week zero.
                // Only that sample and later weeks belong in the laws panel.
                if ((int?)world.State["politics"]?["historyStart"] < 0)
                    world.State["politics"]["historyStart"] = 0;
                while (alerts.Count > existing) alerts.RemoveAt(alerts.Count - 1);
                reasons = new JArray(); // Drop the private report buffer annotation too.
            }
            nextSequence = CommandInbox.NextSequence(world.Inbox);
#if LEDGER_PARITY
            transaction = new Transactions(world, BeginWeek);
#else
            transaction = new Transactions(world, BeginWeek, reuseColumns:true);
            if(fresh && consumeOpeningRows && save.State["buildings"] is JArray rows)
            {
                rows.Replace(new JArray());
                // The fresh opening is consumed by Connect. The encoded
                // political fields are refreshed before the spare is read.
                var politics=save.State["politics"] as JObject;
                politics?.Replace(new JObject());
                transaction.TakeOpeningRows(rows,politics);
            }
#endif
            SyncPending();
            var cursor = new JObject { ["week"] = world.State["week"], ["dims"] = world.State["dims"] };
            if (world.State["dayOfWeek"] != null) cursor["dayOfWeek"] = world.State["dayOfWeek"];
            Clock = new DailyClock(cursor, this, week => new GameDate(week).MonthEnd);
            research = new ResearchViews(content);
            buildings = new BuildingViews(construction);
            industry = new IndustryViews(markets) { Population = population };
            status = new StatusViews(construction);
            Publish(world, true);
        }

        internal Action<JArray,JArray> Observe;
#if LEDGER_PARITY
        internal Action<NativeWorld,string> BeforeStage;
#endif

        IEnumerable<string> BeginWeek(NativeWorld world)
        {
            reasons = new JArray();
            scratch = new JObject();
            bool journalOnly=Observe==null;
            Action<string> boundary = null;
#if LEDGER_PARITY
            if (BeforeStage != null)
            {
                journalOnly=false;
                boundary=phase => BeforeStage(world,phase);
            }
#endif
            boundary+=ReadEarlyAtBoundary;
            return NativeWeek.Run(world, reasons, boundary, scratch, journalOnly: journalOnly, deferJournal:true);
        }

        void Publish(NativeWorld w, bool opening)
        {
            if(!opening)result="";
            string diagnostics=null;
            if (scratch["receipts"] is JArray receipts && receipts.Count > 0)
                diagnostics = "Week " + w.State["week"] + " \u00b7 " + string.Join(" \u00b7 ", receipts.Values<string>());
            markets.Record(w, nation, scratch, reasons);
            if (opening) forecast.Seed(w, markets.LatestPrices);
            var warnings = opening ? new JArray() : forecast.Update(w, nation, scratch, reasons, markets.LatestPrices);
            progress.Record(w, nation, scratch, reasons);
            diplomacy.Record(w, nation, scratch, reasons);
            society.Record(w, nation, scratch, reasons);
            construction.Record(w, nation, scratch, reasons);
            buildings.Record(w, nation, scratch, reasons);
            research.Record(w, nation, scratch, reasons);
            transport.Record(w, nation, scratch, reasons);
            budget.Record(w, nation, scratch, reasons);
            trade.Record(w, nation, scratch, reasons);
            population.Record(w, nation, scratch, reasons);
            context.Record(w, nation, scratch, reasons);
            industry.Record(w, nation, scratch, reasons);
            laws.Record(w, nation, scratch, reasons);
            status.Record(w, nation, scratch, reasons);
            // All readers have reduced this week's work to their own records.
            // Detach retained subtrees (such as construction bills) from siblings.
            scratch.RemoveAll();
            scratch=null;
            w.ReleaseWeekHandles();
            // Detach journal entries so keeping one never retains all siblings.
            if (Observe==null)
            {
                reasons.Clear();
                reasons=null;
            }
            // Keep technical receipts on the current publication only. Report readers
            // use result for campaign load notices, never the raw command stream.
            var view = Describe(w, null);
            if(diagnostics!=null)view["orderDiagnostics"]=diagnostics;
            view["alerts"] = NativeForecast.Alerts(w, nation, warnings);
            alerts.Present(w, nation, view);
            progress.RecordNotes((JArray)view["alerts"]);
            latest = view;
        }

        JObject Describe(NativeWorld w, string panel, bool omitHouseholds=false, Func<bool> stopped=null, GoodsRequest? goodsRequest=null)
        {
            void Check()
            {
                if(stopped?.Invoke()==true)throw new OperationCanceledException();
            }
            bool marketPanel=panel=="market-panel";
            if(marketPanel)panel="markets";
            bool budgetOverview=panel=="budget-overview";
            if(budgetOverview)panel="budget";
            // Let each reader finish updating its own state before stopping.
            Check();
            var view = CampaignOverview.Read(w, nation, result, CampaignSetup.IsEarthMap(map) && panel == null, typedActivity: true, categories: activityCategories);
            Check();
            status.Read(w, nation, panel, view, compact:true);
            Check();
            markets.Read(w, nation, panel, view, includeWeekly: !marketPanel);
            Check();
            society.Read(w, nation, panel, view);
            Check();
            research.Read(w, nation, panel, view);
            Check();
            transport.Read(w, nation, panel, view);
            Check();
            diplomacy.Read(w, nation, panel, view);
            Check();
            construction.Read(w, nation, panel, view);
            Check();
            buildings.Read(w, nation, panel, view);
            Check();
            budget.Read(w, nation, panel, view, omitReturns: budgetOverview);
            Check();
            trade.Read(w, nation, panel, view);
            Check();
            population.Read(w, nation, panel, view, omitHouseholds);
            Check();
            context.Read(w, nation, panel, view);
            Check();
            var industryPanel=(string)view["selectedBuilding"] is string siteId ? "ui/site|"+siteId : panel;
            industry.Read(w, nation, industryPanel, view, selectedGoodOnly: true, goodsRequest: goodsRequest);
            if(goodsRequest is GoodsRequest expected && view["goodsFallback"]==null &&
                view["commodities"] is JArray goods && goods.Count!=0 && !MatchesGoods(view,goods,expected))
            {
                Check();
                view.Remove("goodsReport");
                view["goodsFallback"]="incomplete";
                industry.Read(w,nation,industryPanel,view,selectedGoodOnly:true);
            }
            Check();
            laws.Read(w, nation, panel, view);
            Check();
            progress.Read(w, nation, panel, view);
            if(panel!=null && panel.StartsWith("map/",StringComparison.Ordinal))
            {
                Check();
                view["mapMode"]=PopulationViews.MapMode(w,nation,panel);
            }
            Check();
            return view;
        }

        // Display the same static unlock descriptions as the research panel,
        // without evaluating an economy report during notification delivery.
        internal JArray UnlockDetails(string id) =>
            transaction.Published.Data["techUnlocks"]?[id] as JArray;

        // Validate against the picker's own stale-ID fallback before releasing the publication.
        static bool MatchesGoods(JObject view,JArray goods,GoodsRequest expected)
        {
            if(!(view["goodsReport"] is JObject report) || (bool?)report["complete"]!=true ||
                (string)report["requested"]!=expected.Good || (string)report["state"]!=expected.State ||
                (int?)report["tab"]!=expected.Tab || (bool?)report["partners"]!=expected.Partners)return false;
            var good=goods.FirstOrDefault(x=>(string)x["id"]==expected.Good)??goods[0];
            if((string)report["good"]!=(string)good["id"] || good["hasOrders"]?.Type!=JTokenType.Boolean ||
                !(good["producers"] is JArray))return false;
            var world=good["world"];
            return expected.Tab switch {
                0=>world?["cheap"] is JArray && world["dear"] is JArray && good["overseas"] is JArray,
                1=>world?["buy"] is JArray && world["sell"] is JArray && good["history"] is JArray &&
                    good["tariffs"] is JArray && good["local"] is JObject && good["host"]!=null &&
                    (good["orders"] is JObject || (good["sold"] is JArray && good["bought"] is JArray)),
                2=>good["local"] is JObject rows && rows.Count==view["states"].Count(),
                3=>good["uses"] is JArray && good["needs"] is JArray &&
                    good["sold"] is JArray && good["bought"] is JArray,
                _=>false
            };
        }

        public JObject Inspect(string panel) => Inspect(panel,false);
        internal JObject Inspect(string panel,bool omitHouseholds) => ReadPublished(w=>Describe(w,panel,omitHouseholds));

        internal JObject Inspect(string panel,bool omitHouseholds,Func<bool> stopped,GoodsRequest? goodsRequest=null) =>
            ReadPublished(w=>Describe(w,panel,omitHouseholds,stopped,goodsRequest),stopped);

        internal JObject Estimates(int week,Func<bool> stopped) =>
            ReadPublished(w=>(int)w.State["week"]==week ? construction.Estimates(w,nation,stopped) : null,stopped);

        internal JObject PlannerForecast(string type,Func<bool> stopped) =>
            ReadPublished(w=>buildings.PlannerForecast(w,nation,type,stopped),stopped);

        internal JObject DirectPlan(string type,string state) =>
            ReadPublished(w=>BuildingViews.DirectPlan(w,nation,type,state));

        internal JArray SectorChoices(string state) =>
            ReadPublished(w=>ConstructionViews.SectorChoices(w,nation,state));

        T ReadPublished<T>(Func<NativeWorld,T> read,Func<bool> stopped=null)
        {
            lock (worker)
            {
                if(stopped?.Invoke()==true)throw new OperationCanceledException();
                if (disposed) throw new ObjectDisposedException(nameof(CampaignSession));
                lock (orders) reading = true;
                try { return read(transaction.Published); }
                finally
                {
                    lock (orders)
                    {
                        reading = false;
                        FlushOrders();
                    }
                }
            }
        }

        internal double RepayNow(double amount)
        {
            lock (worker)
            {
                if (disposed) throw new ObjectDisposedException(nameof(CampaignSession));
                lock (orders)
                {
                    if (displayed != null) throw new InvalidOperationException("Wait for the simulation step to finish.");
                    reading = repaying = true;
                }
                try
                {
                    JObject view = null;
                    double paid = transaction.RepayNow(nation, amount, w =>
                    {
                        view = Describe(w, null);
                        view["alerts"] = latest["alerts"];
                        if (latest["orderDiagnostics"] != null) view["orderDiagnostics"] = latest["orderDiagnostics"];
                    });
                    scratch = null;
                    reasons = null;
                    latest = view;
                    System.Threading.Interlocked.Increment(ref orderVersion);
                    return paid;
                }
                finally
                {
                    lock (orders)
                    {
                        reading = repaying = false;
                        FlushOrders();
                    }
                }
            }
        }

        int orderVersion;
        public int OrderVersion => System.Threading.Volatile.Read(ref orderVersion);
        public void Issue(JObject command)
        {
            if (disposed) throw new ObjectDisposedException(nameof(CampaignSession));
            if (command?["kind"]?.Type != JTokenType.String || !commands.Contains((string)command["kind"]))
                throw new InvalidDataException("Invalid command");
            var order = CommandInbox.Label(command, nextSequence, true);
            lock (orders)
            {
                orders.Enqueue(order);
                pendingOrders.Add(order);
                FlushOrders();
            }
            nextSequence++;
            System.Threading.Interlocked.Increment(ref orderVersion);
        }

        internal SaveSlots.Campaign SaveInfo() =>
            ReadPublished(w => new SaveSlots.Campaign(w.State, w.Inbox, w.Nation));

        public SaveEnvelope Snapshot()
        {
            lock (worker) return transaction.Snapshot();
        }

        // Finish an in-flight day atomically. Return to the UI at every weekly
        // publication so alerts and mandatory pauses precede the next opening.
        public void PlayDays(int days, Func<bool> stopped)
        {
            int count = Math.Min(days, SimulationDay.DaysPerWeek - Clock.Next.DayOfWeek);
            for (int i = 0; i < count && !stopped(); i++) Advance(false);
        }

        public void Advance(bool week)
        {
            int before = Clock.Next.Week;
            if (week) Clock.FinishCurrentWeek();
            else Clock.StepDay();
            if (displayed == null && before != Clock.Next.Week) SyncPending();
            if (AutosaveEnabled && before != Clock.Next.Week && SaveSlots.AutosaveDue(Clock.Next.Week))
            {
                try { autosave = slots.QueueAutosave(Snapshot(), map); }
                catch (Exception error) { autosave = Task.FromResult("Autosave failed. " + error.Message); }
            }
        }

        public void WorkDay(SimulationDay day)
        {
            if (transaction.Next.Index != day.Index) throw new InvalidOperationException("Campaign clock mismatch");
            // Later days in a multi-day batch no longer match the displayed publication.
            earlyWindow=displayed!=null && displayedDay.Index==day.Index && !day.WeekEnd;
            try { LastStage = transaction.StepDay(); }
            finally { earlyWindow=false; }
        }

        public void SettleWeek(int week)
        {
            var w = transaction.Published;
            if ((int)w.State["week"] != week + 1) throw new InvalidDataException("Missing final settlement");
            Observe?.Invoke(reasons, (JArray)w.State["alerts"]);
            Publish(w, false);
        }

        public void PrepareStates(SimulationDay day, int first, int end) { }
        public void Apply(SimulationDay day, DailyAction kind, JObject data) =>
            throw new InvalidOperationException("Unsupported scheduled action " + kind);
        public void DecideMonth(int week) { }
        public void FinishWeek(int week) { }
        public void Dispose()
        {
            // A detached planner or Returns tab may still be leaving its read scope.
            lock(worker)
            {
                if (disposed) return;
                autosave.GetAwaiter().GetResult();
                transaction.Dispose();
                disposed = true;
            }
        }
    }
}
