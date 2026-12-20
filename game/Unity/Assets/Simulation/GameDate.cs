namespace Ledger.Simulation
{
    public readonly struct GameDate
    {
        public readonly int Week, Year, Month, WeekOfYear, WeekOfMonth;
        public readonly bool MonthEnd;

        public GameDate(int week, int startYear = 1836)
        {
            Week = week;
            Year = startYear + week / 52;
            WeekOfYear = week % 52;
            // Each quarter follows a 4,4,5 week pattern.
            int quarterWeek = WeekOfYear % 13;
            int offset = quarterWeek < 4 ? 0 : quarterWeek < 8 ? 1 : 2;
            Month = WeekOfYear / 13 * 3 + offset;
            WeekOfMonth = quarterWeek - 4 * offset;
            MonthEnd = quarterWeek == 3 || quarterWeek == 7 || quarterWeek == 12;
        }
    }
}
