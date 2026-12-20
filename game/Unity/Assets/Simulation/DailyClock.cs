using System;
using System.IO;
using Newtonsoft.Json.Linq;

namespace Ledger.Simulation
{
    public readonly struct SimulationDay
    {
        public const int DaysPerWeek = 7;
        public readonly int Week, DayOfWeek;
        public long Index => (long)Week * DaysPerWeek + DayOfWeek;
        public bool WeekEnd => DayOfWeek == DaysPerWeek - 1;

        public SimulationDay(int week, int dayOfWeek)
        {
            if (week < 0) throw new ArgumentOutOfRangeException(nameof(week));
            if ((uint)dayOfWeek >= DaysPerWeek) throw new ArgumentOutOfRangeException(nameof(dayOfWeek));
            Week = week;
            DayOfWeek = dayOfWeek;
        }

        // Partition immutable weekly work. A state appears once even if the
        // number of states changes between campaigns or is less than seven.
        public (int first, int end) Slice(int count)
        {
            if (count < 0) throw new ArgumentOutOfRangeException(nameof(count));
            return ((int)((long)count * DayOfWeek / DaysPerWeek),
                    (int)((long)count * (DayOfWeek + 1) / DaysPerWeek));
        }
    }

    public enum DailyAction { Shipment, Movement, Event }

    // Some worlds have fewer states than days. The campaign's staged
    // accounting must also advance on days with an empty state slice.
    public interface IDailyWork { void WorkDay(SimulationDay day); }

    public interface IDailySystems
    {
        // Only prepare independent work from a fixed weekly snapshot here.
        // Keep partial results in the save state or rebuild them on load.
        void PrepareStates(SimulationDay day, int first, int end);
        void Apply(SimulationDay day, DailyAction kind, JObject data);
        // Run production through investment once. The clock owns the week counter.
        void SettleWeek(int week);
        void DecideMonth(int week);
        void FinishWeek(int week); // weekly AI, ledger checks and history
    }

    // The simulation thread advances whole days. Render frames can request a
    // bounded number of steps. Never skip a date or replay paused wall time.
    public sealed class DailyClock
    {
        readonly JObject state;
        readonly IDailySystems systems;
        readonly Func<int, bool> monthEnd;
        readonly int states;
        double credit;
        bool stepping, faulted;

        // The next unprocessed day. Old saves start at the beginning of their week.
        public SimulationDay Next { get; private set; }

        // Pass SaveEnvelope.State and week => new GameDate(week).MonthEnd.
        // No duplicate calendar or second copy of the economic world.
        public DailyClock(JObject state, IDailySystems systems, Func<int, bool> monthEnd)
        {
            this.state = state ?? throw new ArgumentNullException(nameof(state));
            this.systems = systems ?? throw new ArgumentNullException(nameof(systems));
            this.monthEnd = monthEnd ?? throw new ArgumentNullException(nameof(monthEnd));
            if (state["week"]?.Type != JTokenType.Integer ||
                state["dims"]?["nStates"]?.Type != JTokenType.Integer ||
                (state["dayOfWeek"] != null && state["dayOfWeek"].Type != JTokenType.Integer))
                throw new InvalidDataException("Invalid daily clock");
            states = (int)state["dims"]["nStates"];
            if (states < 0) throw new InvalidDataException("Invalid state count");
            Next = new SimulationDay((int)state["week"], (int?)state["dayOfWeek"] ?? 0);
            if (state["dailyQueue"] != null && !(state["dailyQueue"] is JObject))
                throw new InvalidDataException("Invalid daily queue");
        }

        // Queue references to owned cargo, units or events. Never duplicate
        // their inventory here. Legacy week-only lots stay with weekly settlement.
        public void Schedule(SimulationDay due, DailyAction kind, JObject data)
        {
            if (faulted) throw new InvalidOperationException("Reload after a failed step");
            if (due.Index < Next.Index || (stepping && due.Index == Next.Index))
                throw new ArgumentOutOfRangeException(nameof(due));
            if ((uint)kind > (uint)DailyAction.Event) throw new ArgumentOutOfRangeException(nameof(kind));
            if (data == null) throw new ArgumentNullException(nameof(data));
            var queue = (JObject)(state["dailyQueue"] ??= new JObject());
            var date = (JObject)(queue[Key(due)] ??= new JObject());
            var items = (JArray)(date[ActionNames[(int)kind]] ??= new JArray());
            items.Add(data.DeepClone());
        }

        static readonly string[] ActionNames =
            { nameof(DailyAction.Shipment), nameof(DailyAction.Movement), nameof(DailyAction.Event) };

        static string Key(SimulationDay day) => day.Index.ToString(System.Globalization.CultureInfo.InvariantCulture);

        public void StepDay()
        {
            if (stepping || faulted) throw new InvalidOperationException("Cannot repeat a running or failed day");
            stepping = true;
            try
            {
                var day = Next;
                var next = day.WeekEnd ? new SimulationDay(checked(day.Week + 1), 0)
                                      : new SimulationDay(day.Week, day.DayOfWeek + 1);
                var queue = (JObject)state["dailyQueue"];
                var dayKey = queue == null ? null : Key(day);
                if (queue != null && queue[dayKey] != null)
                {
                    if (!(queue[dayKey] is JObject due))
                        throw new InvalidDataException("Invalid actions for day " + day.Index);
                    foreach (var group in due.Properties())
                        if (!(group.Value is JArray) || (group.Name != nameof(DailyAction.Shipment) &&
                            group.Name != nameof(DailyAction.Movement) && group.Name != nameof(DailyAction.Event)))
                            throw new InvalidDataException("Unknown daily action " + group.Name);
                    // Stable order within each phase even across a JSON round trip.
                    for (var kind = DailyAction.Shipment; kind <= DailyAction.Event; kind++)
                        if (due[ActionNames[(int)kind]] is JArray entries)
                            foreach (JObject data in entries) systems.Apply(day, kind, data);
                    queue.Remove(dayKey);
                    if (!queue.HasValues) state.Remove("dailyQueue");
                }
                if (systems is IDailyWork work) work.WorkDay(day);
                var slice = day.Slice(states);
                if (slice.first < slice.end) systems.PrepareStates(day, slice.first, slice.end);
                if (day.WeekEnd)
                {
                    systems.SettleWeek(day.Week);
                    if (monthEnd(day.Week)) systems.DecideMonth(day.Week);
                    systems.FinishWeek(day.Week);
                    state["week"] = next.Week;
                    state.Remove("dayOfWeek");
                }
                else state["dayOfWeek"] = next.DayOfWeek;
                Next = next;
            }
            catch
            {
                // A failed callback may already have paid someone. Never retry in place.
                faulted = true;
                throw;
            }
            finally { stepping = false; }
        }

        // At midweek, single-week stepping completes the current accounting period.
        public void FinishCurrentWeek()
        {
            do StepDay(); while (Next.DayOfWeek != 0);
        }

        // Speed settings remain in weeks/second. Positive infinity means maximum.
        // Bound accumulated delay to one week so slow frames cannot create a long backlog.
        public int Advance(double elapsedSeconds, double weeksPerSecond, int maxDays = 1)
        {
            if (!(elapsedSeconds >= 0) || double.IsInfinity(elapsedSeconds))
                throw new ArgumentOutOfRangeException(nameof(elapsedSeconds));
            if (!(weeksPerSecond >= 0)) throw new ArgumentOutOfRangeException(nameof(weeksPerSecond));
            if (maxDays < 1) throw new ArgumentOutOfRangeException(nameof(maxDays));
            if (weeksPerSecond == 0) { credit = 0; return 0; }
            bool unlimited = double.IsPositiveInfinity(weeksPerSecond);
            credit = unlimited ? 0 : Math.Min(SimulationDay.DaysPerWeek,
                credit + elapsedSeconds * weeksPerSecond * SimulationDay.DaysPerWeek);
            int steps = unlimited ? maxDays : Math.Min(maxDays, (int)(credit + 1e-10));
            for (int i = 0; i < steps; i++) StepDay();
            if (!unlimited) credit = Math.Max(0, credit - steps);
            return steps;
        }
    }
}
