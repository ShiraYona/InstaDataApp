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
            return Fail(rows, "מקור הנתונים אינו נמצא או ששם האובייקט שלו אינו תקין.");
        }

        var calculationType = await _context.CtrlCalculationTypes.AsNoTracking()
            .FirstOrDefaultAsync(type => type.ID == draft.CalculationTypeId, cancellationToken);

        var calcCode = (calculationType?.Value ?? string.Empty).Trim().ToUpperInvariant();
        if (calcCode.Length == 0)
        {
            calcCode = CalculationTypeMap.ToCode(calculationType);
        }

        var valueColumn = await ValueColumnAsync(draft, cancellationToken);

        if (ProcedureSource.IsProcedure(source))
        {
            var procedureConnection = _context.Database.GetDbConnection();
            if (procedureConnection.State != ConnectionState.Open)
            {
                await procedureConnection.OpenAsync(cancellationToken);
            }

            return await PreviewProcedureAsync(
                procedureConnection, source, rows, valueColumn, canonical, cancellationToken);
        }

        var aggregate = calcCode switch
        {
            MetricConstants.CalculationCount => "CAST(COUNT_BIG(*) AS decimal(38,4))",
            MetricConstants.CalculationSum => valueColumn is null
                ? null
                : $"ISNULL(SUM(TRY_CAST([{valueColumn}] AS decimal(38,4))),0)",
            MetricConstants.CalculationDirect => valueColumn is null
                ? null
                : $"ISNULL(MAX(TRY_CAST([{valueColumn}] AS decimal(38,4))),0)",
            _ => null
        };

        if (aggregate is null)
        {
            return Fail(rows, "יש לבחור שדה לסיכום כדי לחשב את הערך.");
        }

        var connection = _context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        if (!string.Equals(calcCode, MetricConstants.CalculationCount, StringComparison.OrdinalIgnoreCase))
        {
            var actualColumns = await ActualColumnsAsync(connection, source, cancellationToken);
            if (!ColumnExists(actualColumns, valueColumn))
            {
                return Fail(rows, $"שדה הסיכום '{valueColumn}' אינו קיים בטבלת המקור.");
            }
        }
        var periodDays = canonical.CalculationDayId is int periodId
            ? await _context.CalculationDays.AsNoTracking()
                .Where(period => period.Id == periodId)
                .Select(period => (int?)period.Value)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        var (dateWhere, dateParams) = await PeriodWhereAsync(
            source, periodDays, canonical.DateFieldId, draft.DateFromValue, draft.DateToValue, cancellationToken);

        var (filterWhere, filterParams) = await FilterWhereAsync(source, draft.Filters, cancellationToken);

        var where = CombineWheres(dateWhere, filterWhere);
        var parameters = CombineParams(dateParams, filterParams);

        await using var command = connection.CreateCommand();
        command.CommandText = BuildSelect(source, aggregate, where);
        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value ?? DBNull.Value;
            command.Parameters.Add(parameter);
        }

        decimal total;
        try
        {
            var raw = await command.ExecuteScalarAsync(cancellationToken);
            total = raw is null or DBNull ? 0m : Convert.ToDecimal(raw, CultureInfo.InvariantCulture);
        }
        catch (DbException ex)
        {
            return Fail(rows, $"חישוב התצוגה המקדימה נכשל: {ex.Message}");
        }

        return new PreviewResultDto { Rows = rows, Total = (long)Math.Round(total) };
    }

    private async Task<PreviewResultDto> PreviewProcedureAsync(
        DbConnection connection,
        CtrlDataSource source,
        List<PreviewRowDto> rows,
        string? valueColumn,
        MetricCanonicalValues canonical,
        CancellationToken cancellationToken)
    {
        var periodDays = canonical.CalculationDayId is int periodId
            ? await _context.CalculationDays.AsNoTracking()
                .Where(period => period.Id == periodId)
                .Select(period => (int?)period.Value)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        var (fromDate, toDate) = ResolveProcedureRange(periodDays, canonical);

        if (fromDate is null || toDate is null)
        {
            return Fail(rows, "יש לבחור תקופת חישוב או טווח תאריכים כדי לחשב את הערך.");
        }

        var select = valueColumn is null
            ? "SELECT CAST(COUNT_BIG(*) AS decimal(38,4)) FROM {src}"
            : $"SELECT ISNULL(MAX(TRY_CAST([{valueColumn}] AS decimal(38,4))),0) FROM {{src}}";

        decimal total;
        try
        {
            var raw = await ProcedureSource.ScalarAsync(
                connection, source, _context, fromDate, toDate, select, cancellationToken);

            total = raw is null or DBNull ? 0m : Convert.ToDecimal(raw, CultureInfo.InvariantCulture);
        }
        catch (DbException ex)
        {
            return Fail(rows, $"חישוב התצוגה המקדימה נכשל: {ex.Message}");
        }

        return new PreviewResultDto { Rows = rows, Total = (long)Math.Round(total) };
    }

    private static (DateOnly? From, DateOnly? To) ResolveProcedureRange(
        int? periodDays, MetricCanonicalValues canonical)
    {
        if (periodDays is int days && days > 0)
        {
            var today = DateOnly.FromDateTime(DateTime.Today);
            return (today.AddDays(-(days - 1)), today);
        }

        if (canonical.DateFromValue is { } storedFrom && canonical.DateToValue is { } storedTo)
        {
            var start = DateOnly.FromDateTime(storedFrom);
            var end = DateOnly.FromDateTime(storedTo);
            return start > end ? (end, start) : (start, end);
        }

        return (null, null);
    }

    private static PreviewResultDto Fail(List<PreviewRowDto> rows, string message) =>
        new() { Rows = rows, Total = 0, IsError = true, Message = message };
    private static async Task<Dictionary<string, string>> ActualColumnsAsync(
        DbConnection conn, CtrlDataSource source, CancellationToken cancellationToken)
        => await SourceColumns.OfAsync(conn, source, cancellationToken);

    private static bool IsDateColumn(Dictionary<string, string> actual, string? column)
        => SourceColumns.IsDateColumn(actual, column);

    private async Task<string?> ValueColumnAsync(MetricDraftDto draft, CancellationToken cancellationToken)
    {
        if (draft.SumFieldId is not { } sumFieldId)
        {
            return null;
        }

        var fieldName = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == draft.SourceId && f.FieldID == sumFieldId)
            .Select(f => f.FieldName)
            .FirstOrDefaultAsync(cancellationToken);

        return fieldName is { Length: > 0 } && Safe.IsMatch(fieldName) ? fieldName : null;
    }

    private static bool ColumnExists(Dictionary<string, string> actual, string? column) =>
        column is { Length: > 0 } && actual.ContainsKey(column);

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
        var from = DateTime.Today.AddDays(-(periodDays.GetValueOrDefault() - 1));

        parameters["@pFrom"] = from;
        parameters["@pTo"] = to;

        return ($" WHERE [{dateFieldName}] >= @pFrom AND [{dateFieldName}] < @pTo", parameters);
    }

    private async Task<(string Where, Dictionary<string, object?> Params)> FilterWhereAsync(
        CtrlDataSource source,
        MetricFilterNodeDto? root,
        CancellationToken cancellationToken)
    {
        var parameters = new Dictionary<string, object?>();

        if (root is null || !IsGroup(root))
        {
            return ("", parameters);
        }

        if (!await MetricCatalogCheck.AreFieldsOfSourceAsync(
                _context, source.SourceID, MetricFilterTree.CollectFieldIds(root), cancellationToken))
        {
            return ("", parameters);
        }

        var fields = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == source.SourceID && f.IsActive)
            .ToListAsync(cancellationToken);

        var operators = await MetricFilterSql.LoadOperatorRulesAsync(_context, cancellationToken);

        var (sql, filterParams) = MetricFilterSql.Build(
            root, MetricFilterSql.ActiveFieldNames(fields, source.SourceID), operators);

        if (sql.Length == 0)
        {
            return ("", parameters);
        }

        foreach (var (name, value) in filterParams)
        {
            parameters[name] = value;
        }

        return ($" WHERE ({sql})", parameters);
    }

    private static string BuildSelect(CtrlDataSource source, string aggregate, string where)
    {
        var schema = string.IsNullOrWhiteSpace(source.SchemaName) ? "dbo" : source.SchemaName;
        var target = Safe.IsMatch(schema)
            ? $"[{schema}].[{source.ObjectName}]"
            : $"[{source.ObjectName}]";

        return $"SELECT {aggregate} FROM {target}{where}";
    }

    private static string CombineWheres(string dateWhere, string filterWhere)
    {
        if (dateWhere.Length == 0)
        {
            return filterWhere;
        }

        if (filterWhere.Length == 0)
        {
            return dateWhere;
        }

        return $"{dateWhere} AND{filterWhere.Substring(" WHERE ".Length)}";
    }

    private static Dictionary<string, object?> CombineParams(
        Dictionary<string, object?> first,
        Dictionary<string, object?> second)
    {
        if (second.Count == 0)
        {
            return first;
        }

        if (first.Count == 0)
        {
            return second;
        }

        var merged = new Dictionary<string, object?>(first, StringComparer.Ordinal);
        foreach (var (name, value) in second)
        {
            merged[name] = value;
        }
        return merged;
    }

    private static bool IsGroup(MetricFilterNodeDto node) =>
        string.Equals(node.Kind, MetricFilterNodeDto.KindGroup, StringComparison.OrdinalIgnoreCase);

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
