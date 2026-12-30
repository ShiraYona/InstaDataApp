namespace InstaDataApp.Domain.Entities;

public class CtrlFilterOperator
{
    public int ID { get; set; }

    public string Nome { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public bool NeedsValue { get; set; }

    public bool IsMultiValue { get; set; }

    public bool IsActive { get; set; } = true;

    public int SortOrder { get; set; }

    public string? SqlExpression { get; set; }
}
