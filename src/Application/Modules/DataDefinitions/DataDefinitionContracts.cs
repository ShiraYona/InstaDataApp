namespace InstaDataApp.Application.Modules.DataDefinitions;

public class MetricDraftDto
{
    public string Name { get; set; } = string.Empty;

    public int SourceId { get; set; }

    public int CalculationTypeId { get; set; }

    public int? SumFieldId { get; set; }

    public int? GroupFieldId { get; set; }

    public int? CalculationDayId { get; set; }

    public int? DateFieldId { get; set; }

    public int? DateFromFieldId { get; set; }

    public int? DateToFieldId { get; set; }

    public string? DateFromValue { get; set; }

    public string? DateToValue { get; set; }

    public string? IconCode { get; set; }

    public List<int> DetailFieldIds { get; set; } = new();

    public bool DisplayInDashboard { get; set; } = true;

    public MetricFilterNodeDto? Filters { get; set; }
}

public class MetricFilterNodeDto
{
    public const string KindGroup = "group";
    public const string KindCondition = "condition";
    public string? Kind { get; set; }
    public string? Logic { get; set; }
    public List<MetricFilterNodeDto> Children { get; set; } = new();
    public int? FieldId { get; set; }
    public string? OperatorCode { get; set; }
    public string? Value { get; set; }
    public List<string> Values { get; set; } = new();
}

public class FilterValueOptionDto
{
    public string Value { get; init; } = string.Empty;

    public string Label { get; init; } = string.Empty;
}


public class LookupOptionDto
{
    public string Value { get; init; } = string.Empty;

    public string Label { get; init; } = string.Empty;

    public string? Icon { get; init; }
    public bool IsSum { get; init; }

    public string? Code { get; init; }

    public bool RequiresSumField { get; init; }
}

public class DataSourceFieldDto
{
    public int FieldId { get; init; }

    public string Label { get; init; } = string.Empty;

    public string FieldName { get; init; } = string.Empty;
    public string DataType { get; init; } = string.Empty;
    public bool IsSummable { get; init; }
    public bool IsGroupable { get; init; }
    public bool IsVisible { get; init; }
    public bool IsFilterable { get; init; }
    public string? FilterInputType { get; init; }
    public string? ValueSource { get; init; }
    public bool? IsNullable { get; init; }
}

public class DataSourceDto
{
    public int SourceId { get; init; }
    public string Label { get; init; } = string.Empty;
    public string SourceType { get; init; } = string.Empty;

    public string OutputType { get; init; } = string.Empty;

    public int? DateFieldId { get; init; }

    public bool HasDateParameters { get; init; }

    public List<DataSourceFieldDto> Fields { get; init; } = new();
}
public class PreviewRowDto
{
    public string Key { get; init; } = string.Empty;

    public string Label { get; init; } = string.Empty;

    public long Value { get; init; }
}

public class PreviewResultDto
{
    public List<PreviewRowDto> Rows { get; init; } = new();

    public long Total { get; init; }

    public bool IsError { get; init; }

    public string? Message { get; init; }
}
