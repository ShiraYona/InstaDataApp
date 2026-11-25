namespace InstaDataApp.Domain.Entities;

public class UserDisplaySettings
{
    public const int DefaultCardsPerRow = 4;
    public static readonly int[] AllowedCardsPerRow = { 2, 3, 4 };

    public const string DefaultLastTaskView = "MY_TASKS";

    public static readonly string[] AllowedTaskViews = { "ALL", "MY_TASKS", "TEAM", "OVERDUE" };

    public string UserId { get; set; } = string.Empty;
    public int CardsPerRow { get; set; } = DefaultCardsPerRow;

    public int? PeriodCalculation { get; set; }

    public string? LastTaskView { get; set; }

    public DateTime UpdatedDate { get; set; }

    public static bool IsValidCardsPerRow(int value) => AllowedCardsPerRow.Contains(value);

    public static bool IsValidTaskView(string? value) =>
        !string.IsNullOrWhiteSpace(value) && AllowedTaskViews.Contains(value);
}
