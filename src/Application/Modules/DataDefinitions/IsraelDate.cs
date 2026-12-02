namespace InstaDataApp.Application.Modules.DataDefinitions;


public static class IsraelDate
{
    public static DateTime Now(TimeProvider provider)
    {
        var utcNow = provider.GetUtcNow().UtcDateTime;
        return DateTime.SpecifyKind(
            utcNow.AddHours(UtcOffsetHours(utcNow.Month)),
            DateTimeKind.Unspecified);
    }

    private static int UtcOffsetHours(int utcMonth) =>
        utcMonth is >= 4 and <= 9 ? 3 : 2;
}
