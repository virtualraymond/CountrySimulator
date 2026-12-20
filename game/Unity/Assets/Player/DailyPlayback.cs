using System;
using Ledger.Simulation;
using UnityEngine;

namespace Ledger.Player
{
    // Bind a campaign's clock after its simulation systems are ready. No
    // background timer survives a scene change, a load or a paused campaign.
    [DisallowMultipleComponent]
    public sealed class DailyPlayback : MonoBehaviour
    {
        static readonly double[] Rates = { 0, 1, 2, 5, 20, double.PositiveInfinity };
        public int Speed { get; private set; }
        public DailyClock Clock { get; private set; }
        public event Action<SimulationDay> DayCompleted;

        public void Bind(DailyClock clock)
        {
            Clock = clock ?? throw new ArgumentNullException(nameof(clock));
            SetSpeed(0);
        }

        public void SetSpeed(int setting)
        {
            if ((uint)setting >= Rates.Length) throw new ArgumentOutOfRangeException(nameof(setting));
            Speed = setting;
            if (setting == 0) Clock?.Advance(0, 0);
        }

        public void StepDay()
        {
            if (Clock == null) throw new InvalidOperationException("No campaign loaded");
            SetSpeed(0);
            var day = Clock.Next;
            Clock.StepDay();
            DayCompleted?.Invoke(day);
        }

        void Update()
        {
            if (Clock == null || Speed == 0) return;
            // Return control after settlement, a pause, a campaign change or
            // a full week. Do not burn a frame trying to catch up indefinitely.
            var clock = Clock;
            var elapsed = Time.unscaledDeltaTime;
            try
            {
                for (int i = 0; i < SimulationDay.DaysPerWeek; i++)
                {
                    var day = clock.Next;
                    if (clock.Advance(elapsed, Rates[Speed]) == 0) break;
                    elapsed = 0;
                    DayCompleted?.Invoke(day);
                    if (day.WeekEnd || Speed == 0 || Clock != clock || !isActiveAndEnabled) break;
                }
            }
            catch
            {
                SetSpeed(0);
                throw;
            }
        }
    }
}
