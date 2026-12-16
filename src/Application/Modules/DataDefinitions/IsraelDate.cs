namespace InstaDataApp.Application.Modules.DataDefinitions;


public static class IsraelDate
{

    private static readonly TimeZoneInfo IsraelTimeZone =
        TimeZoneInfo.FindSystemTimeZoneById(
            OperatingSystem.IsWindows() ? "Israel Standard Time" : "Asia/Jerusalem");

    public static DateTime Now(TimeProvider provider)
    {
        var utcNow = provider.GetUtcNow();
        return TimeZoneInfo.ConvertTimeFromUtc(utcNow.UtcDateTime, IsraelTimeZone);
    }
}
