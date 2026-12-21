namespace Ledger.Simulation
{
    public readonly struct GameDate
    {
        public readonly int Week, Year, Month, WeekOfYear, WeekOfMonth;
        public readonly bool MonthEnd;

        // The private campaign preparation week occupies the last history slot.
        public static int Slot(int week, int period)
        {
            int remainder = week % period;
            return remainder < 0 ? remainder + period : remainder;
        }

        public GameDate(int week, int startYear = 1836)
        {
            Week = week;
            Year = startYear + week / 52 - (week % 52 < 0 ? 1 : 0);
            WeekOfYear = Slot(week, 52);
            // Each quarter follows a 4,4,5 week pattern.
            int quarterWeek = WeekOfYear % 13;
            int offset = quarterWeek < 4 ? 0 : quarterWeek < 8 ? 1 : 2;
            Month = WeekOfYear / 13 * 3 + offset;
            WeekOfMonth = quarterWeek - 4 * offset;
            MonthEnd = quarterWeek == 3 || quarterWeek == 7 || quarterWeek == 12;
        }
    }
}
