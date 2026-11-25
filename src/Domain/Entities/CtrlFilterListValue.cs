namespace InstaDataApp.Domain.Entities;

public class CtrlFilterListValue
{
    public int ListID { get; set; }

    public string Value { get; set; } = string.Empty;

    public string Label { get; set; } = string.Empty;

    public int DisplayOrder { get; set; }
}
