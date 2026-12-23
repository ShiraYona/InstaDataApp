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

namespace InstaDataApp.Application.Modules.Metrics.Queries.GetActiveMetrics;

public record GetActiveMetricsQuery(
    string? MetricName = null,
    DateOnly? FromDate = null,
    DateOnly? ToDate = null,
    string? UserId = null)
    : IRequest<List<MetricCardDto>>;

public class GetActiveMetricsQueryHandler(IApplicationDbContext context, ILogger<GetActiveMetricsQueryHandler> logger)
    : IRequestHandler<GetActiveMetricsQuery, List<MetricCardDto>>
{
    public async Task<List<MetricCardDto>> Handle(GetActiveMetricsQuery request, CancellationToken ct)
    {
        Dictionary<int, int?>? userOrder = null;
        HashSet<int>? hiddenMetricIds = null;
        if (!string.IsNullOrWhiteSpace(request.UserId))
        {
            var settings = await context.UserMetricSettings
                .AsNoTracking()
                .Where(x => x.UserId == request.UserId)
                .Select(x => new { x.MetricId, x.DisplayOrder, x.IsVisible })
                .ToListAsync(ct);

            userOrder = settings.ToDictionary(x => x.MetricId, x => x.DisplayOrder);
            hiddenMetricIds = settings
                .Where(x => !x.IsVisible)
                .Select(x => x.MetricId)
                .ToHashSet();
        }

        var query = context.CtrlMetrics.AsNoTracking().Where(m => m.IsActive);
        if (hiddenMetricIds is not null && hiddenMetricIds.Count > 0)
            query = query.Where(m => !hiddenMetricIds.Contains(m.MetricID));

        var metrics = await query.ToListAsync(ct);

        if (userOrder is not null)
        {
            metrics = metrics
                .OrderBy(m => userOrder.TryGetValue(m.MetricID, out var o) && o.HasValue ? 0 : 1)
                .ThenBy(m => userOrder.TryGetValue(m.MetricID, out var o2) ? (o2 ?? int.MaxValue) : int.MaxValue)
                .ThenBy(m => m.MetricID)
                .ToList();
        }

        var calcTypes = await context.CtrlCalculationTypes.AsNoTracking()
            .ToDictionaryAsync(c => c.ID, ct);

        var sources = await context.CtrlDataSources.AsNoTracking()
            .ToDictionaryAsync(s => s.SourceID, ct);

        var periodDaysById = await context.CalculationDays.AsNoTracking()
            .ToDictionaryAsync(period => period.Id, period => period.Value, ct);

        var today = DateOnly.FromDateTime(DateTime.Today);
        var fromDate = request.FromDate;
        var toDate = request.ToDate;

        var dashboardTo = toDate ?? today;
        var hasDashboardRange = fromDate is not null || toDate is not null;

        var rangeByMetric = new Dictionary<int, (DateOnly? From, DateOnly To)>();
        foreach (var metric in metrics)
        {
            if (hasDashboardRange)
            {
                rangeByMetric[metric.MetricID] = (fromDate ?? today.AddDays(-29), dashboardTo);
                continue;
            }

            var periodDays = metric.DataRangingType is int id
                ? periodDaysById.GetValueOrDefault(id)
                : 0;

            rangeByMetric[metric.MetricID] = ResolveMetricDefaultRange(periodDays, today);
        }

        var explicitRangeByMetric = hasDashboardRange
            ? new Dictionary<int, (DateOnly From, DateOnly To)>()
            : await LoadExplicitRangesAsync(metrics, sources, ct);

        var groupsByMetric = new Dictionary<int, List<MetricGroupDto>>();
        var uniqueRanges = rangeByMetric.Values.Distinct().ToList();

        foreach (var range in uniqueRanges)
        {
            try
            {
                var metricIdsInRange = rangeByMetric
                    .Where(kv => kv.Value == range)
                    .Select(kv => kv.Key)
                    .ToHashSet();

                var loaded = await LoadGroupsAsync(request.MetricName, range.From, range.To, ct);
                foreach (var kv in loaded)
                {
                    if (metricIdsInRange.Contains(kv.Key))
                        groupsByMetric[kv.Key] = kv.Value;
                }
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "טעינת הקבוצות נכשלה עבור טווח {From}–{To}", range.From, range.To);
            }
        }

        foreach (var (metricId, range) in explicitRangeByMetric)
        {
            try
            {
                var own = await LoadGroupsAsync(null, range.From, range.To, ct);
                groupsByMetric[metricId] = own.TryGetValue(metricId, out var rows) ? rows : new();
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "טעינת הקבוצות לנתון {MetricId} נכשלה", metricId);
                groupsByMetric[metricId] = new();
            }
        }

        var cards = new List<MetricCardDto>(metrics.Count);
        if (metrics.Count == 0)
            return cards;

        foreach (var metric in metrics)
        {
            if (metric.SourceID is not { } sourceId || !sources.TryGetValue(sourceId, out var source))
            {
                cards.Add(new MetricCardDto
                {
                    Key = metric.MetricID.ToString(),
                    Title = metric.MetricName,
                    IsStale = true
                });
                continue;
            }

            var groupField = await context.CtrlDataSourceFields.AsNoTracking()
                .FirstOrDefaultAsync(f => f.FieldID == metric.GroupFieldID && f.SourceID == source.SourceID, ct);

            var sumField = await context.CtrlDataSourceFields.AsNoTracking()
                .FirstOrDefaultAsync(f => f.FieldID == metric.SumFieldID && f.SourceID == source.SourceID, ct);

            var dateFieldId = metric.DateFieldID ?? source.DateFieldID;
            var dateFieldName = await context.CtrlDataSourceFields.AsNoTracking()
                .Where(f => f.SourceID == source.SourceID && f.FieldID == dateFieldId)
                .Select(f => f.FieldName)
                .FirstOrDefaultAsync(ct);

            var groups = groupsByMetric.TryGetValue(metric.MetricID, out var g) ? g : new();

            calcTypes.TryGetValue(metric.CalculationTypeID, out var calcType);

            cards.Add(new MetricCardDto
            {
                Key = metric.MetricID.ToString(),
                Title = metric.MetricName,
                Source = source.SourceName,
                SourceObject = $"{source.SchemaName ?? "dbo"}.{source.ObjectName}",
                ValueField = sumField?.FieldName ?? groupField?.FieldName,
                GroupField = groupField?.FieldName,
                GroupFieldLabel = groupField?.DisplayName ?? groupField?.FieldName,
                DateField = dateFieldName,
                SignType = calcType?.SignType,
                CalcType = calcType?.Value,
                Value = FormatValue(groups.Sum(x => x.TotalValue ?? 0), calcType),
                Groups = groups,
                Updated = true,
                IsError = groups.Any(x => x.IsError),
                Icon = metric.IconCode ?? string.Empty,
                IsStale = false
            });
        }

        return cards;
    }

    private static (DateOnly? From, DateOnly To) ResolveMetricDefaultRange(
        int periodDays, DateOnly today)
    {
        if (periodDays <= 0)
        {
            return (today.AddDays(-29), today);
        }

        return (today.AddDays(-(periodDays - 1)), today);
    }

    private static bool IsCount(CtrlCalculationType? calc) =>
        string.Equals((calc?.Value ?? "").Trim(), "COUNT", StringComparison.OrdinalIgnoreCase)
        || string.Equals((calc?.SignType ?? "").Trim(), "COUNT", StringComparison.OrdinalIgnoreCase);

    private static string FormatValue(decimal value, CtrlCalculationType? calc) =>
        value.ToString(IsCount(calc) ? "N0" : "0.##", CultureInfo.GetCultureInfo("he-IL"));

    private async Task<Dictionary<int, List<MetricGroupDto>>> LoadGroupsAsync(
        string? metricName, DateOnly? fromDate, DateOnly? toDate, CancellationToken ct)
    {
        var connection = context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open) await connection.OpenAsync(ct);

        var needle = string.IsNullOrWhiteSpace(metricName) ? null : metricName.Trim();
        var matchingIds = needle is null
            ? null
            : await context.CtrlMetrics.AsNoTracking()
                .Where(m => m.IsActive && m.MetricName.Contains(needle))
                .Select(m => m.MetricID)
                .ToListAsync(ct);

        var metrics = await context.CtrlMetrics.AsNoTracking()
            .Where(m => m.IsActive && m.SourceID != null)
            .ToListAsync(ct);

        var sources = await context.CtrlDataSources.AsNoTracking()
            .ToDictionaryAsync(s => s.SourceID, ct);
        var calcTypes = await context.CtrlCalculationTypes.AsNoTracking()
            .ToDictionaryAsync(c => c.ID, ct);
        var fields = await context.CtrlDataSourceFields.AsNoTracking().ToListAsync(ct);

        var result = new Dictionary<int, List<MetricGroupDto>>();

        foreach (var metric in metrics)
        {
            if (metric.SourceID is not { } sourceId || !sources.TryGetValue(sourceId, out var source))
            {
                continue;
            }

            List<MetricGroupDto> groups;

            try
            {
                groups = await LoadMetricGroupsAsync(
                    connection, source, metric, calcTypes.GetValueOrDefault(metric.CalculationTypeID),
                    fields, fromDate, toDate, ct);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "חישוב הקבוצות לנתון {MetricId} נכשל", metric.MetricID);
                groups = [new MetricGroupDto { Value = ErrorValue(ex), IsError = true }];
            }

            if (needle is not null)
            {
                var byName  = matchingIds!.Contains(metric.MetricID);
                groups = groups
                    .Where(group => byName || group.Value.Contains(needle, StringComparison.OrdinalIgnoreCase))
                    .ToList();

                if (groups.Count == 0)
                {
                    continue;
                }
            }

            result[metric.MetricID] = groups;
        }

        return result;
    }

    private async Task<List<MetricGroupDto>> LoadMetricGroupsAsync(
        DbConnection connection, CtrlDataSource source, CtrlMetric metric,
        CtrlCalculationType? calcType, List<CtrlDataSourceField> fields,
        DateOnly? fromDate, DateOnly? toDate, CancellationToken ct)
    {
        var groups = new List<MetricGroupDto>();

        if (!MetricFilterSql.IsSafeIdentifier(source.ObjectName))
        {
            return groups;
        }

        if (ProcedureSource.IsProcedure(source))
        {
            return await LoadProcedureGroupsAsync(
                connection, source, metric, fromDate, toDate, ct);
        }

        var calc = (calcType?.Value ?? string.Empty).Trim().ToUpperInvariant();
        if (calc.Length == 0)
        {
            calc = CalculationTypeMap.ToCode(calcType);
        }

        var sumField = fields.FirstOrDefault(f => f.FieldID == metric.SumFieldID && f.SourceID == source.SourceID);
        var groupField = fields.FirstOrDefault(f => f.FieldID == metric.GroupFieldID && f.SourceID == source.SourceID);

        var valueColumn = MetricFilterSql.IsSafeIdentifier(sumField?.FieldName) ? sumField!.FieldName
                        : MetricFilterSql.IsSafeIdentifier(groupField?.FieldName) ? groupField!.FieldName
                        : null;

        if (calc is not (MetricConstants.CalculationCount or MetricConstants.CalculationSum
                         or "AVG" or "MIN" or "MAX" or MetricConstants.CalculationDirect or "COUNT_DISTINCT"))
        {
            return groups;
        }

        if (calc == "COUNT_DISTINCT" && valueColumn is null)
        {
            calc = MetricConstants.CalculationCount;
        }

        if (calc != MetricConstants.CalculationCount && valueColumn is null)
        {
            return groups;
        }

        var schema = string.IsNullOrWhiteSpace(source.SchemaName) ? "dbo" : source.SchemaName;
        if (!MetricFilterSql.IsSafeIdentifier(schema))
        {
            schema = "dbo";
        }

        var dateField = fields.FirstOrDefault(f =>
            f.SourceID == source.SourceID && f.FieldID == (metric.DateFieldID ?? source.DateFieldID));

        var dateName = MetricFilterSql.IsSafeIdentifier(dateField?.FieldName)
            ? dateField!.FieldName
            : "at_date";

        var hasDate = MetricFilterSql.IsSafeIdentifier(dateName)
            && (await SourceColumns.OfAsync(connection, source, ct)).ContainsKey(dateName);

        var conditionsJson = await LoadConditionsJsonAsync(metric.MetricID, ct);

        await using var cmd = connection.CreateCommand();
        cmd.CommandType = CommandType.StoredProcedure;
        cmd.CommandText = "dbo.usp_Metrics_Fetch";
        cmd.CommandTimeout = 60;

        AddParam(cmd, "@SourceID", source.SourceID, DbType.Int32);
        AddParam(cmd, "@SchemaName", schema, DbType.String, 128);
        AddParam(cmd, "@ObjectName", source.ObjectName, DbType.String, 128);
        AddParam(cmd, "@CalcType", calc, DbType.String, 50);
        AddParam(cmd, "@ValueColumn", valueColumn, DbType.String, 128);
        AddParam(cmd, "@GroupColumn", groupField?.FieldName, DbType.String, 128);
        AddParam(cmd, "@DateColumn", hasDate ? dateName : null, DbType.String, 128);
        AddParam(cmd, "@FromDate", hasDate && fromDate is not null ? fromDate.Value.ToDateTime(TimeOnly.MinValue) : null, DbType.Date);
        AddParam(cmd, "@ToDate", hasDate && toDate is not null ? toDate.Value.ToDateTime(TimeOnly.MinValue) : null, DbType.Date);
        AddParam(cmd, "@ConditionsJson", conditionsJson, DbType.String, -1);
        AddParam(cmd, "@Top", int.MaxValue, DbType.Int32);

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var value = reader.IsDBNull(0) ? string.Empty : Convert.ToString(reader.GetValue(0)) ?? string.Empty;
            var records = reader.IsDBNull(1) ? 0 : Convert.ToInt32(reader.GetValue(1));
            var total = reader.IsDBNull(2) ? (decimal?)null : Convert.ToDecimal(reader.GetValue(2));

            groups.Add(new MetricGroupDto
            {
                Value = value,
                Records = records,
                TotalValue = total ?? 0,
                IsError = false
            });
        }

        return groups;
    }

    private async Task<string?> LoadConditionsJsonAsync(int metricId, CancellationToken ct)
    {
        var tree = await MetricFilterSql.LoadStoredTreeAsync(context, metricId, ct);
        return tree is null ? null : MetricFilterJson.Serialize(tree);
    }

    private async Task<List<MetricGroupDto>> LoadProcedureGroupsAsync(
        DbConnection connection, CtrlDataSource source, CtrlMetric metric,
        DateOnly? fromDate, DateOnly? toDate, CancellationToken ct)
    {
        var fields = await context.CtrlDataSourceFields.AsNoTracking()
            .Where(field => field.SourceID == source.SourceID && field.IsActive)
            .ToListAsync(ct);

        var sumField = fields.FirstOrDefault(field => field.FieldID == metric.SumFieldID);
        var groupField = fields.FirstOrDefault(field => field.FieldID == metric.GroupFieldID);

        var valueColumn = MetricFilterSql.IsSafeIdentifier(sumField?.FieldName)
            ? sumField!.FieldName
            : fields.FirstOrDefault(field => IsNumericType(field.DataType))?.FieldName;

        var hasGroup = groupField is not null && MetricFilterSql.IsSafeIdentifier(groupField.FieldName);

        var groupSelect = hasGroup
            ? $"CAST([{groupField!.FieldName}] AS nvarchar(400))"
            : "CAST(N'' AS nvarchar(400))";
        var groupBy = hasGroup ? $" GROUP BY [{groupField!.FieldName}]" : string.Empty;

        var aggregate = valueColumn is null
            ? "CAST(COUNT_BIG(*) AS decimal(38,4))"
            : $"ISNULL(SUM(TRY_CAST([{valueColumn}] AS decimal(38,4))),0)";

        var select = $"SELECT TOP ({int.MaxValue}) {groupSelect} AS Value, COUNT_BIG(*) AS Records, " +
                     $"{aggregate} AS TotalValue FROM {{src}}{groupBy};";

        if (ProcedureSource.IsScalar(source))
        {
            var scalarAggregate = valueColumn is null
                ? "CAST(COUNT_BIG(*) AS decimal(38,4))"
                : $"ISNULL(MAX(TRY_CAST([{valueColumn}] AS decimal(38,4))),0)";

            select = $"SELECT TOP (1) CAST(N'' AS nvarchar(400)) AS Value, 1 AS Records, " +
                     $"{scalarAggregate} AS TotalValue FROM {{src}};";
        }

        var groups = new List<MetricGroupDto>();

        try
        {
            await using var command = await ProcedureSource.CreateCommandAsync(
                connection, source, context, fromDate, toDate, select, ct);

            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var value = reader.IsDBNull(0) ? string.Empty : Convert.ToString(reader.GetValue(0)) ?? string.Empty;
                var records = reader.IsDBNull(1) ? 0 : Convert.ToInt32(reader.GetValue(1));
                var total = reader.IsDBNull(2) ? (decimal?)null : Convert.ToDecimal(reader.GetValue(2));

                groups.Add(new MetricGroupDto
                {
                    Value = value,
                    Records = records,
                    TotalValue = total,
                    IsError = false
                });
            }
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "הרצת הפרוצדורה {Object} עבור נתון {MetricId} נכשלה",
                source.ObjectName, metric.MetricID);
            groups.Add(new MetricGroupDto { Value = ErrorValue(ex), IsError = true });
        }

        return groups;
    }


    private static bool IsNumericType(string? dataType)
    {
        var normalized = (dataType ?? string.Empty).Trim().ToLowerInvariant();
        return normalized.Contains("decimal", StringComparison.Ordinal)
            || normalized.Contains("numeric", StringComparison.Ordinal)
            || normalized.Contains("int", StringComparison.Ordinal)
            || normalized.Contains("money", StringComparison.Ordinal)
            || normalized.Contains("float", StringComparison.Ordinal)
            || normalized.Contains("real", StringComparison.Ordinal);
    }

    private static string ErrorValue(Exception ex) =>
        $"[שגיאה: {ex.Message}]";

    private async Task<Dictionary<int, (DateOnly From, DateOnly To)>> LoadExplicitRangesAsync(
        List<CtrlMetric> metrics, Dictionary<int, CtrlDataSource> sources, CancellationToken ct)
    {
        var explicitMetrics = metrics
            .Where(m => m.DataRangingType is null
                        && (m.DateFromFieldID is not null || m.DateToFieldID is not null))
            .Where(m => m.SourceID is { } sid && sources.TryGetValue(sid, out var s)
                        && string.Equals(s.OutputType, MetricConstants.OutputTypeRows, StringComparison.OrdinalIgnoreCase))
            .ToList();

        var rangeByMetric = new Dictionary<int, (DateOnly From, DateOnly To)>();
        if (explicitMetrics.Count == 0) return rangeByMetric;

        var connection = context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open) await connection.OpenAsync(ct);

        var wanted = explicitMetrics
            .Select(m => new
            {
                m.SourceID,
                FieldId = m.DateFieldID ?? (m.SourceID is { } sid && sources.TryGetValue(sid, out var s) ? s.DateFieldID : null)
            })
            .Where(x => x.FieldId != null)
            .Distinct()
            .ToList();

        var sourceIds = explicitMetrics.Select(m => m.SourceID).Distinct().ToList();
        var fieldIds = wanted.Select(x => x.FieldId!.Value).Distinct().ToList();
        var dateFields = await context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => sourceIds.Contains(f.SourceID) && fieldIds.Contains(f.FieldID))
            .Select(f => new { f.SourceID, f.FieldID, f.FieldName })
            .ToListAsync(ct);

        string? FieldNameFor(CtrlMetric metric) => dateFields.FirstOrDefault(f =>
            f.SourceID == metric.SourceID
            && f.FieldID == (metric.DateFieldID
                ?? (metric.SourceID is { } sid && sources.TryGetValue(sid, out var s) ? s.DateFieldID : null)))?.FieldName;

        foreach (var metric in explicitMetrics)
        {
            var source = sources[metric.SourceID!.Value];
            var fieldName = FieldNameFor(metric);

            try
            {
                var columns = await SourceColumns.OfAsync(connection, source, ct);
                if (!SourceColumns.IsDateColumn(columns, fieldName))
                {
                    logger.LogWarning(
                        "עמודת התאריך {DateField} של נתון {MetricId} אינה עמודת תאריך בטבלה {Table} — הטווח לא יחושב",
                        fieldName, metric.MetricID, source.ObjectName);
                    continue;
                }

                var range = await ExplicitDateRangeResolver.ResolveAsync(
                    connection, source, fieldName, column => SourceColumns.IsDateColumn(columns, column), ct);
                if (range is { } value) rangeByMetric[metric.MetricID] = value;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "חישוב טווח התאריכים לנתון {MetricId} נכשל", metric.MetricID);
            }
        }

        return rangeByMetric;
    }

    private static void AddParam(DbCommand cmd, string name, object? value, DbType type, int? size = null)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.DbType = type;
        if (size is int s) p.Size = s;
        p.Value = value ?? DBNull.Value;
        cmd.Parameters.Add(p);
    }
}
