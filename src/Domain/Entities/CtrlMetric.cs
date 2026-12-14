namespace InstaDataApp.Domain.Entities;


public class CtrlMetric
{
    public int MetricID { get; set; }
    public string MetricName { get; set; } = string.Empty;
    public int? SourceID { get; set; }
    public int CalculationTypeID { get; set; }
    public CtrlCalculationType? CalculationType { get; set; }

    public int? SumFieldID { get; set; }

    public int? GroupFieldID { get; set; }

    public int? DataRangingType { get; set; }

    public CalculationPeriod? CalculationPeriod { get; set; }

    public int? DateFieldID { get; set; }

    public int? DateFromFieldID { get; set; }

    public int? DateToFieldID { get; set; }

    public DateTime? DateFromValue { get; set; }

    public DateTime? DateToValue { get; set; }

    public string? IconCode { get; set; }

    public bool IsActive { get; set; } = true;

    public string CreatedBy { get; set; } = string.Empty;
    public DateTime CreatedDate { get; set; }
    public string? UpdatedBy { get; set; }
    public DateTime? UpdatedDate { get; set; }

    public byte[] RowVersion { get; set; } = Array.Empty<byte>();

    public ICollection<CtrlMetricDetailField> DetailFields { get; set; } = new List<CtrlMetricDetailField>();
}
