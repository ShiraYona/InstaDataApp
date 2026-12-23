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

        var (fromDate, toDate) = await ResolvePreviewRangeAsync(
            connection, source, periodDays, canonical.DateFieldId,
            draft.DateFromValue, draft.DateToValue, cancellationToken);

        var dateFieldName = await ResolveDateFieldNameAsync(
            source, canonical.DateFieldId, cancellationToken);

        var conditionsJson = await BuildConditionsJsonAsync(source, draft.Filters, cancellationToken);

        var schema = string.IsNullOrWhiteSpace(source.SchemaName) ? "dbo" : source.SchemaName;

        decimal total;
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandType = CommandType.StoredProcedure;
            command.CommandText = "dbo.usp_Metrics_Fetch";
            command.CommandTimeout = 60;

            AddParam(command, "@SourceID", source.SourceID, DbType.Int32);
            AddParam(command, "@SchemaName", schema, DbType.String, 128);
            AddParam(command, "@ObjectName", source.ObjectName, DbType.String, 128);
            AddParam(command, "@CalcType", calcCode, DbType.String, 50);
            AddParam(command, "@ValueColumn", valueColumn, DbType.String, 128);
            AddParam(command, "@GroupColumn", null, DbType.String, 128);
            AddParam(command, "@DateColumn", dateFieldName, DbType.String, 128);
            AddParam(command, "@FromDate", fromDate?.ToDateTime(TimeOnly.MinValue), DbType.Date);
            AddParam(command, "@ToDate", toDate?.ToDateTime(TimeOnly.MinValue), DbType.Date);
            AddParam(command, "@ConditionsJson", conditionsJson, DbType.String, -1);
            AddParam(command, "@Top", 1, DbType.Int32);

            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            total = 0m;
            if (await reader.ReadAsync(cancellationToken) && !reader.IsDBNull(2))
            {
                total = Convert.ToDecimal(reader.GetValue(2), CultureInfo.InvariantCulture);
            }
        }
        catch (DbException ex)
        {
            return Fail(rows, $"חישוב התצוגה המקדימה נכשל: {ex.Message}");
        }

        return new PreviewResultDto { Rows = rows, Total = (long)Math.Round(total) };
    }

    private async Task<string?> BuildConditionsJsonAsync(
        CtrlDataSource source, MetricFilterNodeDto? root, CancellationToken cancellationToken)
    {
        if (root is null || !IsGroup(root))
        {
            return null;
        }

        if (!await MetricCatalogCheck.AreFieldsOfSourceAsync(
                _context, source.SourceID, MetricFilterTree.CollectFieldIds(root), cancellationToken))
        {
            return null;
        }

        var fields = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == source.SourceID && f.IsActive)
            .ToListAsync(cancellationToken);

        var operators = await MetricFilterSql.LoadOperatorRulesAsync(_context, cancellationToken);

        var (clause, _) = MetricFilterSql.Build(
            root, MetricFilterSql.ActiveFieldNames(fields, source.SourceID), operators);

        return clause.Length == 0 ? null : MetricFilterJson.Serialize(root);
    }

    private async Task<string?> ResolveDateFieldNameAsync(
        CtrlDataSource source, int? dateFieldId, CancellationToken cancellationToken)
    {
        var resolvedFieldId = dateFieldId ?? source.DateFieldID;

        if (resolvedFieldId is null)
        {
            return null;
        }

        var name = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == source.SourceID && f.FieldID == resolvedFieldId)
            .Select(f => f.FieldName)
            .FirstOrDefaultAsync(cancellationToken);

        return name is { Length: > 0 } && Safe.IsMatch(name) ? name : null;
    }

    private async Task<(DateOnly? From, DateOnly? To)> ResolvePreviewRangeAsync(
        DbConnection connection,
        CtrlDataSource source,
        int? periodDays,
        int? dateFieldId,
        string? dateFromValue,
        string? dateToValue,
        CancellationToken cancellationToken)
    {
        var useExplicitRange = periodDays is null;

        if (!useExplicitRange && periodDays <= 0)
        {
            return (null, null);
        }

        var dateFieldName = await ResolveDateFieldNameAsync(source, dateFieldId, cancellationToken);
        if (dateFieldName is null)
        {
            return (null, null);
        }

        var actualColumns = await ActualColumnsAsync(connection, source, cancellationToken);
        if (!IsDateColumn(actualColumns, dateFieldName))
        {
            return (null, null);
        }

        if (useExplicitRange)
        {
            var fallsBackToBounds = string.IsNullOrWhiteSpace(dateFromValue) && string.IsNullOrWhiteSpace(dateToValue);

            if (fallsBackToBounds)
            {
                var bounds = await ExplicitDateRangeResolver.ResolveAsync(
                    connection, source, dateFieldName, column => IsDateColumn(actualColumns, column), cancellationToken);

                return bounds is null ? (null, null) : (bounds.Value.From, bounds.Value.To);
            }

            if (!TryParseDate(dateFromValue, out var rangeFrom) || !TryParseDate(dateToValue, out var rangeTo))
            {
                return (null, null);
            }

            var start = DateOnly.FromDateTime(rangeFrom);
            var end = DateOnly.FromDateTime(rangeTo);

            return start > end ? (end, start) : (start, end);
        }

        var today = DateOnly.FromDateTime(DateTime.Today);
        return (today.AddDays(-(periodDays.GetValueOrDefault() - 1)), today);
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

    private static void AddParam(DbCommand cmd, string name, object? value, DbType type, int? size = null)
    {
        var parameter = cmd.CreateParameter();
        parameter.ParameterName = name;
        parameter.DbType = type;
        if (size is int s) parameter.Size = s;
        parameter.Value = value ?? DBNull.Value;
        cmd.Parameters.Add(parameter);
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
