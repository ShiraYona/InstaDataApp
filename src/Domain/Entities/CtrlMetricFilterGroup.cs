namespace InstaDataApp.Domain.Entities;

public class CtrlMetricFilterGroup
{
    public int GroupID { get; set; }

    public int MetricID { get; set; }

    public int? ParentGroupID { get; set; }

    public int GroupOrder { get; set; }

    public string LogicalOperator { get; set; } = "AND";

    public List<CtrlMetricFilter> Filters { get; set; } = new();

    public List<CtrlMetricFilterGroup> Children { get; set; } = new();
}
