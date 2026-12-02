namespace InstaDataApp.Application.Modules.DataDefinitions;

public static class MetricConstants
{

    public const string CalculationCount = "COUNT";
    public const string CalculationSum = "SUM";
    public const string CalculationDirect = "DIRECT";

    public static readonly string[] CalculationTypes = [CalculationCount, CalculationSum, CalculationDirect];

    public const string NoGrouping = "none";

    public const string SourceTypeTable = "TABLE";

    public const string SourceTypeProcedure = "PROCEDURE";

    public const string OutputTypeRows = "ROWS";

    public const string OutputTypeScalar = "SCALAR";


    
    public const string DateRangeIdentifier = "-1";

    public const string DateRangeLabel = "טווח תאריכים";

    public const string FallbackUserName = "USER";

    public const int MetricNameMaxLength = 80;

    public const int IconCodeMaxLength = 50;
}
