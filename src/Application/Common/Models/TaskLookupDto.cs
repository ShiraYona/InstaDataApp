namespace InstaDataApp.Application.Common.Models;

/// <summary>פריט קטלוג לתצוגה (צוות / עובד).</summary>
public class LookupItemDto
{
    public string Value { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;

    /// <summary>שיוך לצוות — רלוונטי לעובדים בלבד.</summary>
    public int? TeamID { get; set; }
}

/// <summary>קטלוגי התצוגה של מסך המשימות.</summary>
public class TaskLookupsDto
{
    public List<LookupItemDto> Teams { get; set; } = new();
    public List<LookupItemDto> People { get; set; } = new();

    /// <summary>
    /// מזהה המשתמש המחובר (סעיף 7.3.2 — זיהוי המשתמש המחובר).
    /// הלקוח משתמש בו במקום בקבוע בקוד; null כשאין מזהה.
    /// </summary>
    public string? CurrentUserId { get; set; }

    /// <summary>
    /// הצוות של המשתמש המחובר לפי מקור הנתונים הארגוני (סעיף 7.1.1 — מנהל צוות
    /// רואה את משימות הצוות שבאחריותו). null כשאין שיוך צוות.
    /// </summary>
    public int? CurrentUserTeamId { get; set; }
}
