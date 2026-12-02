namespace InstaDataApp.Application.Modules.DataDefinitions;

public readonly record struct DateRange(DateTime From, DateTime To);

public static class DateRangeResolver
{
    public static DateRange Resolve(int? periodDays, DateRange dashboardRange, DateTime today)
    {
        if (periodDays is null or <= 0)
        {
            return dashboardRange;
        }

        var days = periodDays.Value;
        var from = today.Date.AddDays(-(days - 1));
        return new DateRange(from, today.Date);
    }

    public static bool IsDateRange(int? periodDays) =>
        periodDays is null or <= 0;
}
