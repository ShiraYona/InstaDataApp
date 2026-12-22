namespace InstaDataApp.Domain.Entities;

public class CtrlApprovalSource
{
    public int ApprovalSourceID { get; set; }
    public string SourceName { get; set; } = string.Empty;
    public string SourceType { get; set; } = string.Empty;
    public string? UserName { get; set; }
    public DateTime CreatedDate { get; set; }
}
