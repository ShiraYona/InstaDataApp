using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.RegularExpressions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.Metrics.Queries;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.DataDefinitions;


public record GetMetricPreviewQuery(MetricDraftDto Draft) : IRequest<PreviewResultDto>;

public class GetMetricPreviewQueryHandler : IRequestHandler<GetMetricPreviewQuery, PreviewResultDto>
{
    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);

    private readonly IApplicationDbContext _context;

    public GetMetricPreviewQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<PreviewResultDto> Handle(GetMetricPreviewQuery request, CancellationToken cancellationToken)
    {
        var draft = request.Draft;
        var canonical = await MetricDraftCheck.ValidateAndCanonicalizeAsync(_context, draft, cancellationToken);

        var fieldIds = draft.DetailFieldIds
            .Concat(new[] { draft.SumFieldId, draft.GroupFieldId }.OfType<int>())
            .Concat(new[] { draft.DateFromFieldId, draft.DateToFieldId }.OfType<int>())
            .Where(id => canonical.FieldDataTypes.ContainsKey(id))
            .Distinct()
            .ToList();

        var labels = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == draft.SourceId && fieldIds.Contains(f.FieldID))
            .ToDictionaryAsync(f => f.FieldID, f => f.DisplayName, cancellationToken);

        var rows = draft.DetailFieldIds
            .Select(id => new PreviewRowDto
            {
                Key = id.ToString(),
                Label = labels.TryGetValue(id, out var label) ? label : string.Empty,
                Value = 0
            })
            .ToList();

        var source = await _context.CtrlDataSources.AsNoTracking()
            .FirstOrDefaultAsync(s => s.SourceID == draft.SourceId, cancellationToken);

        if (source is null || !Safe.IsMatch(source.ObjectName))
        {
            return new PreviewResultDto { Rows = rows, Total = 0 };
        }

        var calculationType = await _context.CtrlCalculationTypes.AsNoTracking()
            .FirstOrDefaultAsync(type => type.ID == draft.CalculationTypeId, cancellationToken);

        var calcCode = (calculationType?.Value ?? string.Empty).Trim().ToUpperInvariant();
        if (calcCode.Length == 0)
        {
            calcCode = CalculationTypeMap.ToCode(calculationType);
        }

        var aggregate = calcCode switch
        {
            MetricConstants.CalculationCount => "CAST(COUNT_BIG(*) AS decimal(38,4))",
            MetricConstants.CalculationSum => await SumAggregateAsync(draft, cancellationToken),
            _ => null
        };

        if (aggregate is null)
        {
            return new PreviewResultDto { Rows = rows, Total = 0 };
        }
        var periodDays = canonical.CalculationDayId is int periodId
            ? await _context.CalculationDays.AsNoTracking()
                .Where(period => period.Id == periodId)
                .Select(period => (int?)period.Value)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        var (where, parameters) = await PeriodWhereAsync(
            source, periodDays, canonical.DateFieldId, draft.DateFromValue, draft.DateToValue, cancellationToken);

        var connection = _context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        await using var command = connection.CreateCommand();
        command.CommandText = $"SELECT {aggregate} FROM [{source.ObjectName}]{where}";
        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value;
            command.Parameters.Add(parameter);
        }

                decimal total;
        try
        {
            var raw = await command.ExecuteScalarAsync(cancellationToken);
            total = raw is null or DBNull ? 0m : Convert.ToDecimal(raw, CultureInfo.InvariantCulture);
        }
        catch (Exception ex)
        {
            _ = ex;
            return new PreviewResultDto { Rows = rows, Total = 0 };
        }


        return new PreviewResultDto { Rows = rows, Total = (long)Math.Round(total) };
    }
    private static async Task<Dictionary<string, string>> ActualColumnsAsync(
        DbConnection conn, CtrlDataSource source, CancellationToken cancellationToken)
        => await SourceColumns.OfAsync(conn, source, cancellationToken);

    private static bool IsDateColumn(Dictionary<string, string> actual, string? column)
        => SourceColumns.IsDateColumn(actual, column);

    private async Task<string?> SumAggregateAsync(MetricDraftDto draft, CancellationToken cancellationToken)
    {
        var candidates = new[] { draft.SumFieldId, draft.GroupFieldId }
            .OfType<int>()
            .Distinct()
            .ToList();

        if (candidates.Count == 0)
        {
            return null;
        }

        var names = await _context.CtrlDataSourceFields
            .Where(f => f.SourceID == draft.SourceId && candidates.Contains(f.FieldID))
            .ToDictionaryAsync(f => f.FieldID, f => f.FieldName, cancellationToken);

        var column = candidates
            .Select(id => names.TryGetValue(id, out var name) ? name : null)
            .FirstOrDefault(name => name is not null && !string.IsNullOrWhiteSpace(name) && Safe.IsMatch(name));

        return column is null
            ? null
            : $"ISNULL(SUM(TRY_CAST([{column}] AS decimal(38,4))),0)";
    }

    private async Task<(string Where, Dictionary<string, object?> Params)> PeriodWhereAsync(
        CtrlDataSource source,
        int? periodDays,
        int? dateFieldId,
        string? dateFromValue,
        string? dateToValue,
        CancellationToken cancellationToken)
    {
        var parameters = new Dictionary<string, object?>();

        var useExplicitRange = periodDays is null;

        if (!useExplicitRange && periodDays <= 0)
        {
            return ("", parameters);
        }

        var resolvedFieldId = dateFieldId ?? source.DateFieldID;

        var dateFieldName = resolvedFieldId is null
            ? null
            : await _context.CtrlDataSourceFields.AsNoTracking()
                .Where(f => f.SourceID == source.SourceID && f.FieldID == resolvedFieldId)
                .Select(f => f.FieldName)
                .FirstOrDefaultAsync(cancellationToken);

        if (dateFieldName is null || !Safe.IsMatch(dateFieldName))
        {
            return ("", parameters);
        }

        var columnsConnection = _context.Database.GetDbConnection();
        if (columnsConnection.State != ConnectionState.Open)
        {
            await columnsConnection.OpenAsync(cancellationToken);
        }
        var actualColumns = await ActualColumnsAsync(columnsConnection, source, cancellationToken);
        if (!IsDateColumn(actualColumns, dateFieldName))
        {
            return ("", parameters);
        }

        if (useExplicitRange)
        {
            var fallsBackToBounds = string.IsNullOrWhiteSpace(dateFromValue) && string.IsNullOrWhiteSpace(dateToValue);

            if (fallsBackToBounds)
            {
                var bounds = await ExplicitDateRangeResolver.ResolveAsync(
                    columnsConnection, source, dateFieldName, column => IsDateColumn(actualColumns, column), cancellationToken);

                if (bounds is null)
                {
                    return ("", parameters);
                }

                parameters["@pFrom"] = bounds.Value.From.ToDateTime(TimeOnly.MinValue);
                parameters["@pTo"] = bounds.Value.To.ToDateTime(TimeOnly.MinValue).AddDays(1);

                return ($" WHERE [{dateFieldName}] >= @pFrom AND [{dateFieldName}] < @pTo", parameters);
            }

            if (!TryParseDate(dateFromValue, out var rangeFrom) || !TryParseDate(dateToValue, out var rangeTo))
            {
                return ("", parameters);
            }

            if (rangeFrom > rangeTo)
            {
                (rangeFrom, rangeTo) = (rangeTo, rangeFrom);
            }

            parameters["@pFrom"] = rangeFrom;
            parameters["@pTo"] = rangeTo.AddDays(1);

            return ($" WHERE [{dateFieldName}] >= @pFrom AND [{dateFieldName}] < @pTo", parameters);
        }

        var to = DateTime.Today.AddDays(1);
        var from = DateTime.Today.AddDays(-periodDays.GetValueOrDefault());

        parameters["@pFrom"] = from;
        parameters["@pTo"] = to;

        return ($" WHERE [{dateFieldName}] >= @pFrom AND [{dateFieldName}] < @pTo", parameters);
    }

    private static bool TryParseDate(string? value, out DateTime result)
    {
        result = default;

        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        return DateTime.TryParse(
            value.Trim(),
            CultureInfo.InvariantCulture,
            DateTimeStyles.None,
            out result);
    }
}
