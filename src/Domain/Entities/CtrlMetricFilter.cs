namespace InstaDataApp.Domain.Entities;


public class CtrlMetricFilter
{
    public int FilterID { get; set; }

    public int GroupID { get; set; }

    public int FieldID { get; set; }

    public int OperatorID { get; set; }

    public string? FilterValue { get; set; }

    public int DisplayOrder { get; set; }

    public List<CtrlMetricFilterValue> Values { get; set; } = new();
}
