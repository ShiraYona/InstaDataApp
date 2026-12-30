using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Common.Models;
using InstaDataApp.Application.Modules.DataDefinitions;
using InstaDataApp.Domain.Entities;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.RegularExpressions;

namespace InstaDataApp.Application.Modules.Metrics.Queries.GetMetricDetails;

public record GetMetricDetailsQuery(string Key, string? GroupValue = null, int? SourceId = null,
    string? Search = null, int? MaxRowsOverride = null,
    DateOnly? FromDate = null, DateOnly? ToDate = null)
    : IRequest<MetricDetailDto?>;

public class GetMetricDetailsQueryHandler(IApplicationDbContext context, ILogger<GetMetricDetailsQueryHandler> logger)
    : IRequestHandler<GetMetricDetailsQuery, MetricDetailDto?>
{
    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);
    private const int MaxRows = 500;

    public async Task<MetricDetailDto?> Handle(GetMetricDetailsQuery request, CancellationToken ct)
    {
        if (!int.TryParse(request.Key, out var metricId)) return null;

        var metric = await context.CtrlMetrics.AsNoTracking()
            .FirstOrDefaultAsync(m => m.MetricID == metricId, ct);
        if (metric is null) return null;

        var calc = await context.CtrlCalculationTypes.AsNoTracking()
            .FirstOrDefaultAsync(c => c.ID == metric.CalculationTypeID, ct);
        metric.CalculationType = calc;

        var source = await context.CtrlDataSources.AsNoTracking()
            .FirstOrDefaultAsync(s => s.SourceID == metric.SourceID, ct);
        if (source is null)
            return new MetricDetailDto { Key = request.Key, Title = metric.MetricName, IsStale = true };

        var fields = await context.CtrlDataSourceFields.AsNoTracking()
            .ToListAsync(ct);

        var groupField = fields.FirstOrDefault(f => f.FieldID == metric.GroupFieldID
                                                 && f.SourceID == metric.SourceID);
        var sumField = fields.FirstOrDefault(f => f.FieldID == metric.SumFieldID
                                               && f.SourceID == metric.SourceID);
        var dto = new MetricDetailDto
        {
            Key = request.Key,
            Title = metric.MetricName,
            SourceName = source.SourceName,
            CreatedDate = metric.CreatedDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            GroupFieldName = groupField?.FieldName,
            GroupFieldLabel = "מערכת",
            SignType = metric.CalculationType?.SignType,
            CalcType = metric.CalculationType?.Value,
ValueFieldName = sumField?.FieldName,
        };

        var connection = await OpenAsync(ct);

        var sourceColumns = await ActualColumnsAsync(connection, source, ct);
        var dateFieldId = metric.DateFieldID ?? source.DateFieldID;
        var dateFieldName = await context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == source.SourceID && f.FieldID == dateFieldId)
            .Select(f => f.FieldName)
            .FirstOrDefaultAsync(ct);
        var dateExpr = dateFieldName is not null
                       && Safe.IsMatch(dateFieldName)
                       && IsDateColumn(sourceColumns, dateFieldName)
            ? $"[{dateFieldName}]"
            : null;

        var (fromDate, toDate) = await ResolvePeriodAsync(
            connection, source, metric, dateFieldName, sourceColumns, request, ct);

        var filterTree = await MetricFilterSql.LoadStoredTreeAsync(context, metric.MetricID, ct);
        var (filterClause, filterParams) = await BuildFilterWhereAsync(source, fields, filterTree, ct);

        var (periodWhere, periodParams) = PeriodWhere(dateExpr, fromDate, toDate, filterClause, filterParams);

        logger.LogInformation(
            "DETAIL PERIOD: metric={Metric} from={From} to={To} dateField={DateField} dateExpr={DateExpr} where={Where}",
            metricId, fromDate, toDate, dateFieldName, dateExpr, periodWhere);

        dto.DataValue = await CardValueAsync(connection, source, metric, sumField?.FieldName, groupField?.FieldName,
            periodWhere, periodParams, fromDate, toDate, ct);

        var groupFieldName = groupField?.FieldName;
        var sumFieldName = sumField?.FieldName;
        var calcType = (metric.CalculationType?.Value ?? "").Trim().ToUpperInvariant();

        dto.Systems = await SystemGroupsAsync(connection, source, groupFieldName, sumFieldName, calcType,
            periodWhere, periodParams, ct);
        foreach (var row in dto.Systems)
        {
            dto.TotalRecords += row.Records;
            dto.TotalValue = (dto.TotalValue ?? 0) + (row.TotalValue ?? 0);
        }

        if (groupFieldName is null || dto.Systems.Count == 0)
            dto.TotalRecords = await CountAsync(connection, source, periodWhere, periodParams, fromDate, toDate, ct);

        dto.Columns = await BuildColumnsAsync(connection, source, fields, metric, ct);
        var order = await OrderBySqlAsync(connection, source, dto.Columns, dateExpr, ct);

        dto.Records = await RecordsAsync(connection, source, groupFieldName,
            request.GroupValue, request.Search, request.MaxRowsOverride ?? MaxRows, dto.Columns,
            periodWhere, periodParams, order, fromDate, toDate, ct);
        dto.RecordsInSample = dto.Records.Count;
        return dto;

    }


    private async Task<List<DetailColumnDto>> BuildColumnsAsync(DbConnection conn, CtrlDataSource source,
        List<CtrlDataSourceField> fields, CtrlMetric metric, CancellationToken ct)
    {
        var actual = await ActualColumnsAsync(conn, source, ct);

        var dateName = fields.FirstOrDefault(f => f.FieldID == source.DateFieldID
                                                && f.SourceID == source.SourceID)?.FieldName;
        if (!IsDateColumn(actual, dateName)) dateName = null;

        var groupName = fields.FirstOrDefault(f => f.SourceID == source.SourceID
                                                 && f.FieldID == metric.GroupFieldID)?.FieldName;
        var sumName = fields.FirstOrDefault(f => f.SourceID == source.SourceID
                                               && f.FieldID == metric.SumFieldID)?.FieldName;

        var relevantNames = new[] { dateName, groupName, sumName }
            .Where(n => !string.IsNullOrWhiteSpace(n))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var visible = fields.Where(f => f.SourceID == source.SourceID && f.IsVisible
                                     && actual.ContainsKey(f.FieldName)
                                     && relevantNames.Contains(f.FieldName))
            .OrderBy(f => f.DisplayOrder).ToList();

        var ordered = new List<CtrlDataSourceField>();
        void Add(string? name)
        {
            var f = visible.FirstOrDefault(v => v.FieldName == name);
            if (f is not null && !ordered.Contains(f)) ordered.Add(f);
        }

        Add(dateName);
        Add(groupName);
        Add(sumName);

        foreach (var f in visible) if (!ordered.Contains(f)) ordered.Add(f);

return ordered.Select(f => new DetailColumnDto
{
    FieldName = f.FieldName,
    Label = string.IsNullOrWhiteSpace(f.DisplayName) ? f.FieldName : f.DisplayName!,
    DataType = f.DataType ?? string.Empty,
    IsHidden = f.FieldName == groupName || f.FieldName == sumName
}).ToList();
    }

    private static async Task<Dictionary<string, string>> ActualColumnsAsync(DbConnection conn, CtrlDataSource source,
        CancellationToken ct)
        => await SourceColumns.OfAsync(conn, source, ct);

    private static bool IsDateColumn(Dictionary<string, string> actual, string? column)
        => SourceColumns.IsDateColumn(actual, column);

    private const string WherePrefix = " WHERE ";

    private static string StripWherePrefix(string where) =>
        where.StartsWith(WherePrefix, StringComparison.Ordinal) ? where[WherePrefix.Length..] : where;


    private async Task<DbConnection> OpenAsync(CancellationToken ct)
    {
        var connection = context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open) await connection.OpenAsync(ct);
        return connection;
    }

    private async Task<string> CardValueAsync(DbConnection conn, CtrlDataSource source, CtrlMetric metric,
        string? sumField, string? groupField, string periodWhere,
        Dictionary<string, object?> periodParams, DateOnly? fromDate, DateOnly? toDate, CancellationToken ct)
    {
        if (!Safe.IsMatch(source.ObjectName)) return "0";

        var calc = (metric.CalculationType?.Value ?? "").Trim().ToUpperInvariant();

        if (ProcedureSource.IsProcedure(source))
        {
            var connection = context.Database.GetDbConnection();
            var valueColumn = sumField is not null && Safe.IsMatch(sumField) ? sumField : groupField;
            var select = valueColumn is not null && Safe.IsMatch(valueColumn)
                ? $"SELECT ISNULL(MAX(TRY_CAST([{valueColumn}] AS decimal(38,4))),0) FROM {{src}}"
                : "SELECT CAST(COUNT_BIG(*) AS decimal(38,4)) FROM {src}";

            try
            {
                var procedureValue = await ProcedureSource.ScalarAsync(
                    connection, source, context, fromDate, toDate, select, ct);

                return procedureValue is null or DBNull ? "0" : Convert.ToDecimal(procedureValue).ToString(
                    calc == "COUNT" ? "N0" : "0.##", CultureInfo.GetCultureInfo("he-IL"));
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "חישוב הערך של הפרוצדורה {Object} נכשל", source.ObjectName);
                return "0";
            }
        }

        string aggregate;

        if (calc == "COUNT")
        {
            aggregate = "CAST(COUNT_BIG(*) AS decimal(38,4))";
        }
        else if (sumField is not null && Safe.IsMatch(sumField))
        {
            aggregate = $"ISNULL(SUM(TRY_CAST([{sumField}] AS decimal(38,4))),0)";
        }
        else if (groupField is not null && Safe.IsMatch(groupField))
        {
            aggregate = $"ISNULL(SUM(TRY_CAST([{groupField}] AS decimal(38,4))),0)";
        }
        else
        {
            return "0";
        }

        var raw = await ScalarAsync(conn, $"SELECT {aggregate} FROM [{source.ObjectName}]{periodWhere}", periodParams, ct);

        return raw is null or DBNull ? "0" : Convert.ToDecimal(raw).ToString(
            calc == "COUNT" ? "N0" : "0.##", CultureInfo.GetCultureInfo("he-IL"));

    }

    private async Task<List<SystemGroupDto>> SystemGroupsAsync(DbConnection conn, CtrlDataSource source,
        string? groupFieldName, string? sumFieldName, string calcType,
        string periodWhere, Dictionary<string, object?> periodParams, CancellationToken ct)
    {
        var result = new List<SystemGroupDto>();
        if (!Safe.IsMatch(source.ObjectName) || groupFieldName is null || !Safe.IsMatch(groupFieldName))
        {
            return result;
        }

        if (ProcedureSource.IsProcedure(source))
        {
            return result;
        }

        try
        {
            var isCount = calcType == "COUNT";
            var valueExpr = isCount
                ? "CAST(COUNT_BIG(*) AS decimal(38,4))"
                : sumFieldName is not null && Safe.IsMatch(sumFieldName)
                    ? $"ISNULL(SUM(TRY_CAST([{sumFieldName}] AS decimal(38,4))),0)"
                    : "CAST(NULL AS decimal(38,4))";

            var sql = $@"
SELECT [{groupFieldName}] AS g, COUNT_BIG(*) AS c, {valueExpr} AS s
FROM [{source.ObjectName}]{periodWhere}
GROUP BY [{groupFieldName}]
ORDER BY COUNT_BIG(*) DESC";

            await using var cmd = CreateCommand(conn, sql, periodParams);
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var value = reader.IsDBNull(0) ? "(ריק)" : Convert.ToString(reader.GetValue(0))!;
                result.Add(new SystemGroupDto
                {
                    SourceId = source.SourceID,
                    SourceName = value,
                    GroupValue = value,
                    Records = Convert.ToInt64(reader.GetValue(1)),
                    TotalValue = reader.IsDBNull(2) ? null : Convert.ToDecimal(reader.GetValue(2))
                });
            }
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "System grouping failed for {Source}", source.SourceName);
            result.Add(new SystemGroupDto { SourceId = source.SourceID, SourceName = source.SourceName, IsError = true });
        }
        return result;
    }
    private async Task<long> CountAsync(DbConnection conn, CtrlDataSource source, string periodWhere,
        Dictionary<string, object?> periodParams, DateOnly? fromDate, DateOnly? toDate, CancellationToken ct)
    {
        if (!Safe.IsMatch(source.ObjectName)) return 0;

        if (ProcedureSource.IsProcedure(source))
        {
            try
            {
                var connection = context.Database.GetDbConnection();
                var raw = await ProcedureSource.ScalarAsync(
                    connection, source, context, fromDate, toDate,
                    "SELECT COUNT_BIG(*) FROM {src}", ct);
                return raw is null or DBNull ? 0 : Convert.ToInt64(raw);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "ספירת הרשומות של הפרוצדורה {Object} נכשלה", source.ObjectName);
                return 0;
            }
        }

        var value = await ScalarAsync(conn, $"SELECT COUNT_BIG(*) FROM [{source.ObjectName}]{periodWhere}", periodParams, ct);
        return value is null or DBNull ? 0 : Convert.ToInt64(value);
    }

    private async Task<(DateOnly? From, DateOnly? To)> ResolvePeriodAsync(
        DbConnection conn, CtrlDataSource source, CtrlMetric metric, string? dateFieldName,
        Dictionary<string, string> sourceColumns, GetMetricDetailsQuery request, CancellationToken ct)
    {
        var periodDays = metric.DataRangingType is int id
            ? await context.CalculationDays.AsNoTracking()
                .Where(period => period.Id == id)
                .Select(period => (int?)period.Value)
                .FirstOrDefaultAsync(ct)
            : null;

        if (periodDays is not null)
        {
            var today = DateOnly.FromDateTime(DateTime.Today);
            return (today.AddDays(-(periodDays.Value - 1)), today);
        }

        if (metric.DateFromValue is { } storedFrom && metric.DateToValue is { } storedTo)
        {
            var storedStart = DateOnly.FromDateTime(storedFrom);
            var storedEnd = DateOnly.FromDateTime(storedTo);
            return storedStart > storedEnd ? (storedEnd, storedStart) : (storedStart, storedEnd);
        }

        var explicitRange = await ExplicitDateRangeResolver.ResolveAsync(
            conn, source, dateFieldName, column => IsDateColumn(sourceColumns, column), ct);

        return explicitRange is null
            ? (null, null)
            : (explicitRange.Value.From, explicitRange.Value.To);
    }

    private static (string Where, Dictionary<string, object?> Params) PeriodWhere(
        string? dateExpr, DateOnly? fromDate, DateOnly? toDate, string filterClause,
        Dictionary<string, object?> filterParams)
    {
        var parameters = new Dictionary<string, object?>(filterParams);
        var conditions = new List<string>();

        if (filterClause.Length > 0)
        {
            conditions.Add(filterClause);
        }

        if (dateExpr is not null && fromDate is not null)
        {
            conditions.Add($"{dateExpr} >= @pFrom");
            parameters["@pFrom"] = fromDate.Value.ToDateTime(TimeOnly.MinValue);
        }

        if (dateExpr is not null && toDate is not null)
        {
            conditions.Add($"{dateExpr} < @pTo");
            parameters["@pTo"] = toDate.Value.AddDays(1).ToDateTime(TimeOnly.MinValue);
        }

        return (conditions.Count > 0 ? WherePrefix + string.Join(" AND ", conditions) : "", parameters);
    }

    private async Task<(string Clause, Dictionary<string, object?> Params)> BuildFilterWhereAsync(
        CtrlDataSource source,
        List<CtrlDataSourceField> fields,
        MetricFilterNodeDto? tree,
        CancellationToken ct)
    {
        if (tree is null)
        {
            return (string.Empty, new Dictionary<string, object?>());
        }

        var operators = await MetricFilterSql.LoadOperatorRulesAsync(context, ct);
        return MetricFilterSql.Build(tree, MetricFilterSql.ActiveFieldNames(fields, source.SourceID), operators);
    }

    private async Task<List<Dictionary<string, object?>>> RecordsAsync(DbConnection conn, CtrlDataSource source,
        string? groupField, string? groupValue, string? search, int maxRows, List<DetailColumnDto> columns,
        string periodWhere, Dictionary<string, object?> periodParams, string? orderBy,
        DateOnly? fromDate, DateOnly? toDate, CancellationToken ct)
    {
        if (!Safe.IsMatch(source.ObjectName)) return new();
        if (columns.Count == 0) return new();

        var cols = string.Join(", ", columns.Select(c => $"[{c.FieldName}]"));
        var parameters = new Dictionary<string, object?>(periodParams);
        var conditions = new List<string>();

        if (!string.IsNullOrEmpty(periodWhere))
            conditions.Add(StripWherePrefix(periodWhere));

        if (groupField is not null && !string.IsNullOrWhiteSpace(groupValue)
            && Safe.IsMatch(groupField) && columns.Any(c => c.FieldName == groupField))
        {
            conditions.Add($"CAST([{groupField}] AS nvarchar(400)) = @g");
            parameters["@g"] = groupValue;
        }

        if (!string.IsNullOrWhiteSpace(search) && search.Trim().Length > 0)
        {
            var pattern = "%" + search.Trim().Replace("@", "@@").Replace("[", "[[]")
                                                  .Replace("%", "@%").Replace("_", "@_") + "%";
            parameters["@q"] = pattern;
            var matches = columns.Select(c => $"CAST([{c.FieldName}] AS nvarchar(400)) LIKE @q ESCAPE '@'");
            conditions.Add("(" + string.Join(" OR ", matches) + ")");
        }

        var where = conditions.Count > 0 ? " WHERE " + string.Join(" AND ", conditions) : "";
        var order = orderBy is not null ? $" ORDER BY {orderBy}" : "";

        if (ProcedureSource.IsProcedure(source))
        {
            var connection = context.Database.GetDbConnection();
            var select = $"SELECT TOP ({maxRows}) {cols} FROM {{src}}{where}{order}";

            await using var procedureCommand = await ProcedureSource.CreateCommandAsync(
                connection, source, context, fromDate, toDate, select, ct);

            foreach (var (name, value) in parameters)
            {
                var parameter = procedureCommand.CreateParameter();
                parameter.ParameterName = name;
                parameter.Value = value ?? DBNull.Value;
                procedureCommand.Parameters.Add(parameter);
            }

            try
            {
                return await ReadRowsAsync(procedureCommand, columns, ct);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "שליפת רשומות הפרוצדורה {Object} נכשלה", source.ObjectName);
                return new();
            }
        }

        var sql = $"SELECT TOP ({maxRows}) {cols} FROM [{source.ObjectName}]{where}{order}";

        return await ReadRowsAsync(conn, sql, parameters, columns, ct);
    }

    private async Task<string?> OrderBySqlAsync(DbConnection conn, CtrlDataSource source,
        List<DetailColumnDto> columns, string? dateExpr, CancellationToken ct)
    {
        if (columns.Count == 0)
        {
            return null;
        }

        var parts = new List<string>();
        if (dateExpr is not null) parts.Add($"{dateExpr} DESC");

        var keyCols = ProcedureSource.IsProcedure(source)
            ? new List<string>()
            : await PrimaryKeyColumnsAsync(conn, source.ObjectName, source.SchemaName ?? "dbo", ct);
        foreach (var k in keyCols)
            if (columns.Any(c => c.FieldName.Equals(k, StringComparison.OrdinalIgnoreCase)))
                parts.Add($"[{k}] ASC");

        if (parts.Count == 0)
            parts.Add($"[{columns[0].FieldName}] ASC");

        return string.Join(", ", parts);
    }

    private static readonly Dictionary<string, List<string>> KeyColumnsCache = new();

    private static async Task<List<string>> PrimaryKeyColumnsAsync(DbConnection conn, string objectName,
        string schema, CancellationToken ct)
    {
        var full = $"{schema}.{objectName}";
        if (KeyColumnsCache.TryGetValue(full, out var cached)) return cached;

        await using var cmd = CreateCommand(conn, @"
SELECT c.name
FROM sys.indexes i
JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
JOIN sys.tables t ON t.object_id = i.object_id
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE i.is_primary_key = 1 AND s.name = @s AND t.name = @t
ORDER BY ic.key_ordinal",
            new Dictionary<string, object?> { ["@s"] = schema, ["@t"] = objectName });

        var keys = new List<string>();
        try
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) keys.Add(reader.GetString(0));
        }
        catch (Exception)
        {
        }
        KeyColumnsCache[full] = keys;
        return keys;
    }

    private static async Task<object?> ScalarAsync(DbConnection conn, string sql,
        Dictionary<string, object?>? parameters, CancellationToken ct, Func<DbDataReader, object?>? projector = null)
    {
        await using var cmd = CreateCommand(conn, sql, parameters);
        if (projector is not null)
        {
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            return projector(reader);
        }
        return await cmd.ExecuteScalarAsync(ct);
    }

    private static async Task<List<Dictionary<string, object?>>> ReadRowsAsync(DbConnection conn, string sql,
        Dictionary<string, object?> parameters, List<DetailColumnDto> columns, CancellationToken ct)
    {
        await using var cmd = CreateCommand(conn, sql, parameters);
        return await ReadRowsAsync(cmd, columns, ct);
    }

    private static async Task<List<Dictionary<string, object?>>> ReadRowsAsync(DbCommand cmd,
        List<DetailColumnDto> columns, CancellationToken ct)
    {
        var result = new List<Dictionary<string, object?>>();

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var dict = new Dictionary<string, object?>(columns.Count);
            for (var i = 0; i < reader.FieldCount && i < columns.Count; i++)
                dict[columns[i].FieldName] = reader.IsDBNull(i) ? null : reader.GetValue(i);
            result.Add(dict);
        }
        return result;
    }


    private static DbCommand CreateCommand(DbConnection conn, string sql, Dictionary<string, object?>? parameters)
    {
        var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        cmd.CommandType = CommandType.Text;
        cmd.CommandTimeout = 30;
        if (parameters is null) return cmd;

        foreach (var kv in parameters)
        {
            var p = cmd.CreateParameter();
            p.ParameterName = kv.Key;
            p.Value = kv.Value ?? DBNull.Value;
            cmd.Parameters.Add(p);
        }
        return cmd;
    }
}
