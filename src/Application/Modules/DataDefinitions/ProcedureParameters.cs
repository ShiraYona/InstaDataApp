using System.Globalization;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Domain.Entities;

using ValidationException = InstaDataApp.Application.Common.Exceptions.ValidationException;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public sealed record ProcedureParameterBinding(string ParameterName, object? Value);

public static class ProcedureParameters
{
    public const string ValueSourceFixed = "FIXED";
    public const string ValueSourceDateFrom = "DATE_FROM";
    public const string ValueSourceDateTo = "DATE_TO";

    private static readonly string[] DateParameterTypes = ["DATE", "DATETIME", "DATETIME2", "SMALLDATETIME"];

    private static readonly string[] StartNames = ["DATEFROM", "FROMDATE", "STARTDATE", "DATE_START", "FROM"];
    private static readonly string[] EndNames = ["DATETO", "TODATE", "ENDDATE", "DATE_END", "TO"];

    public static bool HasDateRangeParameters(IEnumerable<CtrlDataSourceParameter> parameters)
    {
        var found = parameters
            .Where(parameter => IsDateType(parameter.ParameterType))
            .Select(parameter => ResolveSide(parameter))
            .ToList();

        return found.Contains(ProcedureDateSide.Start) && found.Contains(ProcedureDateSide.End);
    }

    public static async Task ValidateAsync(
        IApplicationDbContext context,
        CtrlDataSource source,
        CancellationToken cancellationToken)
    {
        if (!string.Equals(source.SourceType, MetricConstants.SourceTypeProcedure, StringComparison.OrdinalIgnoreCase))
        {
            return;
        }

        var parameters = await context.CtrlDataSourceParameters
            .AsNoTracking()
            .Where(parameter => parameter.SourceID == source.SourceID)
            .Select(parameter => new CtrlDataSourceParameter
            {
                ParameterName = parameter.ParameterName,
                ParameterType = parameter.ParameterType,
                ParameterValue = parameter.ParameterValue,
                ValueSource = parameter.ValueSource
            })
            .ToListAsync(cancellationToken);

        if (HasDateRangeParameters(parameters))
        {
            return;
        }

        throw new ValidationException(
        [
            new FluentValidation.Results.ValidationFailure(
                nameof(MetricDraftDto.SourceId),
                "לפרוצדורה חסרים פרמטרי תאריך התחלה וסיום. יש להשלים אותם בקטלוג המקורות לפני יצירת הנתון.")
        ]);
    }

    public static List<ProcedureParameterBinding> Resolve(
        IEnumerable<CtrlDataSourceParameter> parameters,
        DateOnly? fromDate,
        DateOnly? toDate)
    {
        var bindings = new List<ProcedureParameterBinding>();

        foreach (var parameter in parameters.OrderBy(parameter => parameter.DisplayOrder))
        {
            var value = ResolveValue(parameter, fromDate, toDate);
            if (value is null)
            {
                continue;
            }

            bindings.Add(new ProcedureParameterBinding(parameter.ParameterName, value));
        }

        return bindings;
    }

    private static object? ResolveValue(CtrlDataSourceParameter parameter, DateOnly? fromDate, DateOnly? toDate)
    {
        var source = (parameter.ValueSource ?? string.Empty).Trim().ToUpperInvariant();

        if (source == ValueSourceDateFrom)
        {
            return fromDate?.ToDateTime(TimeOnly.MinValue);
        }

        if (source == ValueSourceDateTo)
        {
            return toDate?.ToDateTime(TimeOnly.MinValue);
        }

        if (source == ValueSourceFixed)
        {
            return ConvertFixed(parameter.ParameterValue, parameter.ParameterType);
        }

        return ResolveSide(parameter) switch
        {
            ProcedureDateSide.Start => fromDate?.ToDateTime(TimeOnly.MinValue),
            ProcedureDateSide.End => toDate?.ToDateTime(TimeOnly.MinValue),
            _ => ConvertFixed(parameter.ParameterValue, parameter.ParameterType)
        };
    }

    private static object? ConvertFixed(string? raw, string? parameterType)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var text = raw.Trim();

        if (IsDateType(parameterType))
        {
            return DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
                ? date
                : null;
        }

        if (IsNumericType(parameterType))
        {
            return decimal.TryParse(text, NumberStyles.Any, CultureInfo.InvariantCulture, out var number)
                ? number
                : null;
        }

        return text;
    }

    private static bool IsNumericType(string? parameterType)
    {
        var normalized = (parameterType ?? string.Empty).Trim().ToUpperInvariant();
        return normalized.StartsWith("INT", StringComparison.Ordinal)
            || normalized.StartsWith("BIGINT", StringComparison.Ordinal)
            || normalized.StartsWith("SMALLINT", StringComparison.Ordinal)
            || normalized.StartsWith("TINYINT", StringComparison.Ordinal)
            || normalized.StartsWith("DECIMAL", StringComparison.Ordinal)
            || normalized.StartsWith("NUMERIC", StringComparison.Ordinal)
            || normalized.StartsWith("MONEY", StringComparison.Ordinal)
            || normalized.StartsWith("FLOAT", StringComparison.Ordinal)
            || normalized.StartsWith("REAL", StringComparison.Ordinal);
    }

    private static bool IsDateType(string? parameterType)
    {
        var normalized = (parameterType ?? string.Empty).Trim();
        return DateParameterTypes.Contains(normalized, StringComparer.OrdinalIgnoreCase)
            || MetricDraftShapeValidator.IsDateType(normalized);
    }

    private static ProcedureDateSide ResolveSide(CtrlDataSourceParameter parameter)
    {
        var source = (parameter.ValueSource ?? string.Empty).Trim().ToUpperInvariant();

        if (source == ValueSourceDateFrom)
        {
            return ProcedureDateSide.Start;
        }

        if (source == ValueSourceDateTo)
        {
            return ProcedureDateSide.End;
        }

        return Classify(parameter.ParameterName);
    }

    private static ProcedureDateSide Classify(string? parameterName)
    {
        var name = (parameterName ?? string.Empty).Trim().TrimStart('@', ' ')
            .Replace("_", string.Empty, StringComparison.Ordinal)
            .ToUpperInvariant();

        if (name.StartsWith("DATEFROM", StringComparison.Ordinal) || StartNames.Contains(name))
        {
            return ProcedureDateSide.Start;
        }

        if (name.StartsWith("DATETO", StringComparison.Ordinal) || EndNames.Contains(name))
        {
            return ProcedureDateSide.End;
        }

        return ProcedureDateSide.None;
    }

    private enum ProcedureDateSide
    {
        None,
        Start,
        End
    }
}
