using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    // One private week, six pauses. Only the cursor and daily institution
    // sizes are durable before settlement passes its ledger checks.
    public sealed partial class Transactions : IDisposable
    {
        readonly Func<NativeWorld, IEnumerable<string>> settle;
        readonly Action<NativeWorld> interim;
        readonly bool interimIsDefaultAdvance;
        NativeWorld working;
        readonly bool reuseColumns;
        Dictionary<long,Array> spareColumns;
        NativeWorld.ITradeRows spareRoutes;
        Func<JObject,JObject> copyState;
        partial void BeginBuffers(NativeWorld world);
        partial void RetireBuffers(NativeWorld previous);
        partial void FinishBuffers(NativeWorld world);
        partial void ReleaseBuffers();
        // Record scalar writes before settlement can change the private world.
        // A newly created service needs its complete day-one shape.
        sealed class Day
        {
            public readonly List<(string service, string field, int index, double value)> Writes = new();
            public readonly List<(string key, JToken value)> Created = new();

            public void Apply(JObject state)
            {
                foreach (var item in Created) state[item.key] = item.value;
                foreach (var item in Writes)
                {
                    var parent = item.service == "police" || item.service == "home_affairs"
                        ? state["security"] : state;
                    parent[item.service][item.field][item.index] = item.value;
                }
                Clear();
            }

            public void Clear()
            {
                Writes.Clear();
                Created.Clear();
            }
        }
        readonly Day[] days = new Day[6];
        IEnumerator<string> stages;
        bool stepping, disposed;
        int count;

        public NativeWorld Published { get; private set; }
        public SimulationDay Next { get; private set; }

        public Transactions(NativeWorld world, Func<NativeWorld, IEnumerable<string>> settle,
            Action<NativeWorld> interim = null,bool reuseColumns=false)
        {
            Published = world ?? throw new ArgumentNullException(nameof(world));
            this.settle = settle ?? throw new ArgumentNullException(nameof(settle));
            this.interim = interim ?? AdvanceInterim;
            this.interimIsDefaultAdvance = this.interim == (Action<NativeWorld>)AdvanceInterim;
            this.reuseColumns=reuseColumns && interim==null;
            Next = new SimulationDay((int)world.State["week"], (int?)world.State["dayOfWeek"] ?? 0);
        }

        void CheckIdle()
        {
            if (disposed) throw new ObjectDisposedException(nameof(Transactions));
            if (stepping) throw new InvalidOperationException("Transaction is running");
        }

        public void Issue(JObject command)
        {
            CheckIdle();
            if (command == null) throw new ArgumentNullException(nameof(command));
            Published.Inbox.Add(command.DeepClone());
        }

        public SaveEnvelope Snapshot()
        {
            CheckIdle();
            return Published.Capture();
        }

        public double RepayNow(int nation, double amount, Action<NativeWorld> prepareView)
        {
            CheckIdle();
            if (!(amount > 0) || double.IsInfinity(amount))
                throw new InvalidOperationException("Enter a positive repayment amount.");
            var nations = Published.State["nations"];
            double cash = Published.Column<double>(nations["treasury"])[nation];
            double debt = Published.Column<double>(nations["debt"])[nation];
            if (!(debt > 0)) throw new InvalidOperationException("No outstanding debt to repay.");
            if (!(cash > 0)) throw new InvalidOperationException("The treasury has no cash available.");

            stepping = true;
            try
            {
                var next = Published.Fork();
                var reasons = new JArray();
                var scratch = new JObject();
                double limit = Math.Min(amount, Math.Min(cash, debt));
                double paid = NativeCurrency.RedeemEarly(next, reasons, scratch, nation, limit);
                if (!(paid > 0)) throw new InvalidOperationException("No outstanding bonds to repay.");
                // Match WeeklyBonds without charging another coupon or advancing maturity.
                bool fiscal = next.State["fiscal"] is JObject;
                double outstanding = 0, service = 0;
                foreach (JObject bond in next.State["credit"]["bonds"])
                {
                    if (Scalar.Integer(bond["issuer"]) != nation) continue;
                    double face = Scalar.Real(bond["face"]);
                    if (!(face > 0)) continue;
                    int term = Scalar.OptionalInteger(bond["term"]) ?? 0;
                    outstanding += face;
                    service += face * (Scalar.Real(bond["rate"]) + (!fiscal && term > 0 ? 52d / term : 0));
                }
                // Summing and redeeming the same faces in different orders can leave rounding residue.
                if (limit == debt && outstanding <= debt * 1e-12 && debt - paid <= debt * 1e-12)
                {
                    if (outstanding > 0)
                        foreach (var bond in NativeCurrency.RepaymentOrder(next, nation))
                            NativeCurrency.RedeemBond(next, bond, Scalar.Real(bond["face"]), reasons, scratch);
                    paid = debt;
                    outstanding = service = 0;
                }
                var updated = next.State["nations"];
                next.Column<double>(updated["serviceYear"])[nation] = service;
                next.Column<double>(updated["debt"])[nation] = outstanding;
                next.Column<double>(updated["treasury"])[nation] = cash - paid;
                NativePublicFinance.BookSpend(next, nation, 10, paid);
                prepareView(next);

                // Resume from the published day and opening inbox cutoff as on load.
                // The private week's calculations used the old cash and bond balances.
                Discard();
                ReleaseBuffers();
                spareRoutes = null;
                spareColumns = null;
                copyState = null;
                Published = next;
                return paid;
            }
            finally { stepping = false; }
        }

        void Begin()
        {
            var copy=copyState;
            copyState=null;
            var retired=spareRoutes;
            spareRoutes=null;
            working = Published.Fork(spareColumns,copy,retired);
            if(reuseColumns)BeginBuffers(working);
            spareColumns=null;
            count = working.OpeningCount ?? working.Inbox.Count;
            working.OpeningCount = null;
            while (working.Inbox.Count > count) working.Inbox.RemoveAt(working.Inbox.Count - 1);
            for (int day = Next.DayOfWeek; day < 6; ++day)
            {
                if (interimIsDefaultAdvance) AdvanceInterim(working, days[day] ??= new Day());
                else interim(working);
            }
            stages = settle(working).GetEnumerator();
            for (int day = 0; day < Next.DayOfWeek; ++day) Pause();
        }

        string Pause()
        {
            if (!stages.MoveNext() || stages.Current == null)
                throw new InvalidDataException("Missing settlement day");
            return stages.Current;
        }

        // A null label is the only successful close. A failed callback
        // discards its entire fork, including partial payments and RNG draws.
        public string StepDay()
        {
            CheckIdle();
            stepping = true;
            try
            {
                if (stages == null) Begin();
                if (!Next.WeekEnd)
                {
                    int day = Next.DayOfWeek + 1;
                    string label;
                    if (interimIsDefaultAdvance)
                    {
                        var state = Published.State;
                        if (((int?)state["dayOfWeek"] ?? 0) != day - 1 || (int?)state["week"] != Next.Week)
                            throw new InvalidDataException("Wrong interim date");
                        label = Pause();
                        days[day - 1].Apply(state);
                        state["institutionDays"] = state["dayOfWeek"] = day;
                        Published.OpeningCount = count;
                    }
                    else
                    {
                        // Custom callbacks may touch any field and require full isolation.
                        label = Pause();
                        var checkpoint = Published.Fork();
                        interim(checkpoint);
                        checkpoint.OpeningCount = count;
                        if ((int?)checkpoint.State["dayOfWeek"] != day ||
                            (int?)checkpoint.State["week"] != Next.Week)
                            throw new InvalidDataException("Wrong interim date");
                        Published = checkpoint;
                    }
                    Next = new SimulationDay(Next.Week, day);
                    return label;
                }
                if (stages.MoveNext()) throw new InvalidDataException("Extra settlement day");
                var next = new SimulationDay(checked(Next.Week + 1), 0);
                if ((int?)working.State["week"] != next.Week || working.State["dayOfWeek"] != null ||
                    working.State["institutionDays"] != null || working.OpeningCount != null)
                    throw new InvalidDataException("Unfinished weekly settlement");
                for (int i = count; i < Published.Inbox.Count; ++i)
                    working.Inbox.Add(Published.Inbox[i].DeepClone());
                var closed = working;
                FinishBuffers(closed);
                Discard();
                if(reuseColumns)
                {
                    spareColumns=Published.RetireFor(closed);
                    RetireBuffers(Published);
                }
                Published = closed;
                Next = next;
                return null;
            }
            catch
            {
                Discard();
                throw;
            }
            finally { stepping = false; }
        }

        void Discard()
        {
            foreach (var day in days) day?.Clear();
            var pending = stages;
            working = null;
            stages = null;
            pending?.Dispose();
        }

        public void Dispose()
        {
            if (disposed) return;
            CheckIdle();
            disposed = true;
            spareRoutes=null;
            spareColumns=null;
            copyState=null;
            ReleaseBuffers();

            Discard();
        }

        public static void AdvanceInterim(NativeWorld world) => AdvanceInterim(world, null);

        static void AdvanceInterim(NativeWorld world, Day capture)
        {
            var state = world.State;
            int day = ((int?)state["dayOfWeek"] ?? 0) + 1;
            if (day > 6) throw new InvalidOperationException("Weekly settlement required");
            int days = day - ((int?)state["institutionDays"] ?? 0);
            AdvanceServices(world, days, false, capture);
            AdvanceServices(world, days, true, capture);
            state["institutionDays"] = state["dayOfWeek"] = day;
        }

        public static void AdvanceServices(NativeWorld world, int days, bool welfare) =>
            AdvanceServices(world, days, welfare, null);

        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JArray,Dictionary<string,int>> TechRows =
            new System.Runtime.CompilerServices.ConditionalWeakTable<JArray,Dictionary<string,int>>();
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<JArray,Dictionary<string,int>>.CreateValueCallback
            IndexTechsCallback = IndexTechs;

        // Cap requirement lists (duplicates intentional: they grant more than one cap level).
        static readonly string[] ServiceCapsNone = Array.Empty<string>();
        static readonly string[] ServiceCapsSocsec = { "S-PT3", "S-PT3", "S-PT4", "S-ID7", "S-PT11" };
        static readonly string[] ServiceCapsHealth = { "S-HE2", "S-HE4", "S-HE6", "S-HE8", "S-HE9" };
        static readonly string[] ServiceCapsPolice = { "S-SEC1", "S-SEC1", "S-SEC2" };
        static readonly string[] ServiceCapsHomeAffairs = { "S-AD7", "S-AD8", "S-SEC3", "S-ST6", "S-SEC4" };

        static Dictionary<string,int> IndexTechs(JArray rows)
        {
            var ids=new Dictionary<string,int>(rows.Count,StringComparer.Ordinal);
            for (int i=0;i<rows.Count;i++)
            {
                string id=(string)rows[i]["id"];
                if (id!=null) ids.TryAdd(id,i);
            }
            return ids;
        }

        static void AdvanceServices(NativeWorld world, int days, bool welfare, Day capture)
        {
            var state = world.State;
            if (!(state[welfare ? "fiscal" : "progress"] is JObject)) return;
            int nations = (int)state["dims"]["nNations"];
            double step = (.0028 * 7) * (days / 7.0);
            int Read(JToken source, int index, int missing = 0)
            {
                if (source == null || source.Type == JTokenType.Null) return missing;
                if (source is JArray list) return (int)list[index];
                return NativeWorld.IntegerAt(world.Column(source),index);
            }
            // Diplomacy inputs are read-only during this pass; resolve them on first use.
            bool rateReady = false;
            JArray rateBlocs = null;
            JToken rateUnion = null;
            Array unionColumn = null;
            int lastLeader = -1;
            double lastRate = 1;
            double Rate(int n)
            {
                if (!rateReady)
                {
                    var diplo = state["diplo"];
                    rateBlocs = diplo?["blocs"] as JArray;
                    if (rateBlocs != null)
                    {
                        rateUnion = diplo["union"];
                        if (rateUnion is JObject) unionColumn = world.Column(rateUnion);
                    }
                    rateReady = true;
                }
                if (rateBlocs == null) return 1;
                int leader = unionColumn == null ? Read(rateUnion, n, -1) : NativeWorld.IntegerAt(unionColumn, n);
                if (leader < 0) return 1;
                if (leader == lastLeader) return lastRate;
                double rate = 1;
                foreach (var bloc in rateBlocs)
                    if ((int?)bloc["leader"] == leader)
                    {
                        int level = (int?)bloc["principles"]?["advanced_research"] ?? 0;
                        rate = level >= 3 ? 1.5 : level == 2 ? 1.4 : level == 1 ? 1.25 : 1;
                        break;
                    }
                lastLeader = leader;
                lastRate = rate;
                return rate;
            }
            var tech = state["nations"]?["tech"];
            var techs = world.Data["techs"]?["rows"] as JArray;
            var indices=tech==null || techs==null ? null : TechRows.GetValue(techs,IndexTechsCallback);
            var known=indices!=null && tech is JObject ? world.Column(tech) : null;
            int techCount = techs?.Count ?? 0;
            // Index only when creating a service. Duplicate IDs use the first numeric value per field.
            double[] InitialLevels(string field)
            {
                var levels = new double[nations];
                if (!(world.Data["startNations"]?["rows"] is JArray rows))
                {
                    Array.Fill(levels, welfare ? 2d : 1d);
                    return levels;
                }
                var initial = new Dictionary<string,double>(rows.Count, StringComparer.Ordinal);
                double? unnamed = null;
                foreach (var row in rows)
                {
                    var value = row[field];
                    if (!(value?.Type is JTokenType.Integer or JTokenType.Float)) continue;
                    string id = (string)row["id"];
                    if (id == null) unnamed ??= (double)value;
                    else initial.TryAdd(id, (double)value);
                }
                var nationRows = world.Data["nations"]["rows"];
                double fallback = welfare ? 2 : 1;
                for (int n = 0; n < nations; n++)
                {
                    string id = (string)nationRows[n]["id"];
                    levels[n] = id == null ? unnamed ?? fallback : initial.TryGetValue(id, out double v) ? v : fallback;
                }
                return levels;
            }
            // Avoid boxing and replacing settled values. Preserve conversions from other numeric types.
            void Store(string name, string field, JArray values, int index, double value)
            {
                if (values[index] is JValue token && token.Value is double prior &&
                    BitConverter.DoubleToInt64Bits(prior) == BitConverter.DoubleToInt64Bits(value)) return;
                values[index] = value;
                capture?.Writes.Add((name, field, index, value));
            }
            void Grow(JObject parent, string name, string law, string field, string[] caps)
            {
                var service = parent[name] as JObject;
                bool fresh = !(service?["level"] is JArray l && l.Count == nations &&
                               service["size"] is JArray s && s.Count == nations);
                if (fresh)
                    parent[name] = service = new JObject {
                        ["level"] = new JArray(new double[nations]), ["size"] = new JArray(new double[nations])
                    };
                var level = (JArray)service["level"];
                var size = (JArray)service["size"];
                bool security = field == null;
                bool isWorkplace = name == "workplace";
                bool isSchools = name == "schools";
                bool isPolice = name == "police";
                bool rated = isSchools || isWorkplace;
                var initial = fresh && !security ? InitialLevels(field) : null;
                bool noCaps = caps.Length == 0;
                var lawSource=isWorkplace ? state["politics"]?["law"] :
                    state["nations"]?[law] ?? (isSchools ? state["progress"]["eduLaw"] : null);
                var lawColumn=lawSource is JObject ? world.Column(lawSource) : null;
                // Duplicate IDs intentionally grant more than one cap level.
                Span<int> requirements = stackalloc int[caps.Length];
                if (indices!=null) for(int k=0;k<caps.Length;k++)
                    requirements[k]=indices.TryGetValue(caps[k],out int id) ? id : -1;
                for (int n = 0; n < nations; ++n)
                {
                    int position=isWorkplace ? n*21+4 : n;
                    int active=lawColumn==null ? Read(lawSource,position) : NativeWorld.IntegerAt(lawColumn,position);
                    int cap = noCaps ? 5 : isPolice && active >= 2 ? 2 : 0;
                    if (indices==null) cap+=caps.Length;
                    else if (active>0)
                    {
                        int rowBase=n*techCount;
                        foreach(int id in requirements)
                        {
                            if (id<0) continue;
                            int at=rowBase+id;
                            if ((known==null ? Read(tech,at) : NativeWorld.IntegerAt(known,at))==1) cap++;
                        }
                    }
                    double target = initial == null ? (double)level[n] : initial[n];
                    target = active > 0 ? Math.Max(1, Math.Min(Math.Min(5, cap), target)) : 0;
                    Store(name, "level", level, n, target);
                    double prior = active <= 0 || initial != null ? target : (double)size[n];
                    double limit = step * (rated ? Rate(n) : 1);
                    double delta = target - prior;
                    Store(name, "size", size, n, prior + (Math.Abs(delta) <= limit ? delta : Math.Sign(delta) * limit));
                }
                if (fresh && capture != null)
                {
                    string key = security ? "security" : name;
                    capture.Created.Add((key, state[key].DeepClone()));
                }
            }
            var output = state;
            if (welfare)
            {
                Grow(output, "socsec", "poorRelief", "socialSecurity", ServiceCapsSocsec);

                return;
            }
            Grow(output, "schools", "education", "schools", ServiceCapsNone);
            Grow(output, "workplace", null, "workplace", ServiceCapsNone);
            Grow(output, "health", "healthSystem", "healthSystem", ServiceCapsHealth);
            if (((int?)state["dayOfWeek"] ?? 0) >= 6 || days >= 7)
            {
                var health = (JObject)output["health"];
                var rows = world.Data["professions"]?["rows"] as JArray;
                int professions = Math.Max(1, rows?.Count ?? 0);
                int states = (int)state["dims"]["nStates"];
                var mort = new double[nations];
                var mortW = new double[nations];
                var bonus = new double[nations];
                var upper = new double[nations];
                var sol = new double[states * professions];
                var healthSize = health["size"];
                JToken healthSystem = nations > 0 ? state["nations"]?["healthSystem"] : null;
                var healthColumn = healthSystem is JObject ? world.Column(healthSystem) : null;
                for (int n = 0; n < nations; ++n)
                {
                    double size = (double)healthSize[n];
                    double level = size <= 0 ? 0 : Math.Max(1, Math.Min(5, size));
                    int system = healthColumn == null ? Read(healthSystem, n) : NativeWorld.IntegerAt(healthColumn, n);
                    switch (system)
                    {
                        case 1: mort[n] = -.03 * level; break;
                        case 2: mortW[n] = -.002 * level; upper[n] = .5 * level; break;
                        case 3: mort[n] = -.05 * level; bonus[n] = .5 * level; break;
                    }
                }
                JToken stateNation = states > 0 ? state["states"]["nation"] : null;
                var stateNationColumn = stateNation is JObject ? world.Column(stateNation) : null;
                bool[] upperProfession = null;
                for (int s = 0; s < states; ++s)
                {
                    int n = stateNationColumn == null ? Read(stateNation, s) : NativeWorld.IntegerAt(stateNationColumn, s);
                    if (n < 0) continue;
                    int baseIndex = s * professions;
                    if (upperProfession == null)
                    {
                        // First eligible state: evaluate in the original order and remember the flags.
                        upperProfession = new bool[professions];
                        for (int p = 0; p < professions; ++p)
                        {
                            string id = rows != null && p < rows.Count ? (string)rows[p]["id"] : null;
                            bool isUpper = id == "proprietors" || id == "gentry";
                            upperProfession[p] = isUpper;
                            sol[baseIndex + p] = bonus[n] + (isUpper ? upper[n] : 0);
                        }
                    }
                    else
                    {
                        double b = bonus[n];
                        double u = upper[n];
                        for (int p = 0; p < professions; ++p)
                            sol[baseIndex + p] = b + (upperProfession[p] ? u : 0);
                    }
                }
                health["mort"] = new JArray(mort);
                health["mortW"] = new JArray(mortW);
                health["solAdd"] = new JArray(sol);
            }
            if (!(output["security"] is JObject security)) output["security"] = security = new JObject();
            Grow(security, "police", "policing", null, ServiceCapsPolice);
            Grow(security, "home_affairs", "internalSecurity", null, ServiceCapsHomeAffairs);

        }
    }
}
