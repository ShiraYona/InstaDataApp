using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.RegularExpressions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.Metrics.Queries;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.DataDefinitions;


public record GetMetricPreviewQuery(MetricDraftDto Draft) : IRequest<PreviewResultDto>;

public sealed record PreviewOperator(string Code, bool NeedsValue, bool IsMultiValue);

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

        var (dateWhere, dateParams) = await PeriodWhereAsync(
            source, periodDays, canonical.DateFieldId, draft.DateFromValue, draft.DateToValue, cancellationToken);

        var (filterWhere, filterParams) = await FilterWhereAsync(source, draft.Filters, cancellationToken);

        var where = CombineWheres(dateWhere, filterWhere);
        var parameters = CombineParams(dateParams, filterParams);

        var connection = _context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        await using var command = connection.CreateCommand();
        command.CommandText = BuildSelect(source, aggregate, where);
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
            .ToDictionaryAsync(f => f.FieldID, f => f.FieldName, cancellationToken);

        var operators = await _context.FilterOperators.AsNoTracking()
            .Where(op => op.IsActive)
            .Select(op => new PreviewOperator(op.Nome, op.NeedsValue, op.IsMultiValue))
            .ToListAsync(cancellationToken);

        var parameterCounter = 0;
        var sql = BuildFilterWhere(root, fields, operators, parameters, ref parameterCounter, depth: 1);

        return sql.Length == 0 ? ("", parameters) : ($" WHERE ({sql})", parameters);
    }

    private static string BuildFilterWhere(
        MetricFilterNodeDto group,
        Dictionary<int, string> fields,
        List<PreviewOperator> operators,
        Dictionary<string, object?> parameters,
        ref int parameterCounter,
        int depth)
    {
        if (depth > MetricFilterTree.MaxDepth)
        {
            return string.Empty;
        }

        var parts = new List<string>();

        foreach (var child in group.Children.Where(child => child is not null))
        {
            var part = IsGroup(child)
                ? BuildNestedGroup(child, fields, operators, parameters, ref parameterCounter, depth + 1)
                : BuildCondition(child, fields, operators, parameters, ref parameterCounter);

            if (part.Length > 0)
            {
                parts.Add(part);
            }
        }

        if (parts.Count == 0)
        {
            return string.Empty;
        }

        if (parts.Count == 1)
        {
            return parts[0];
        }

        var logic = string.Equals(group.Logic, "OR", StringComparison.OrdinalIgnoreCase) ? " OR " : " AND ";
        return $"({string.Join(logic, parts)})";
    }

    private static string BuildNestedGroup(
        MetricFilterNodeDto group,
        Dictionary<int, string> fields,
        List<PreviewOperator> operators,
        Dictionary<string, object?> parameters,
        ref int parameterCounter,
        int depth)
    {
        var inner = BuildFilterWhere(group, fields, operators, parameters, ref parameterCounter, depth);
        return inner.Length == 0 ? string.Empty : $"({inner})";
    }

    private static string BuildCondition(
        MetricFilterNodeDto condition,
        Dictionary<int, string> fields,
        List<PreviewOperator> operators,
        Dictionary<string, object?> parameters,
        ref int parameterCounter)
    {
        var fieldId = condition.FieldId ?? 0;
        var code = (condition.OperatorCode ?? string.Empty).Trim();

        if (fieldId <= 0 || code.Length == 0)
        {
            return string.Empty;
        }

        if (!fields.TryGetValue(fieldId, out var fieldName) || !Safe.IsMatch(fieldName))
        {
            return string.Empty;
        }

        var op = operators.FirstOrDefault(item =>
            string.Equals(item.Code, code, StringComparison.OrdinalIgnoreCase));

        if (op is null)
        {
            return string.Empty;
        }

        var column = $"[{fieldName}]";

        if (!op.NeedsValue)
        {
            return code.ToUpperInvariant() switch
            {
                "IS_NOT_NULL" => $"{column} IS NOT NULL",
                _ => $"{column} IS NULL"
            };
        }

        if (op.IsMultiValue)
        {
            var values = (condition.Values ?? [])
                .Select(value => (value ?? string.Empty).Trim())
                .Where(value => value.Length > 0)
                .Distinct(StringComparer.Ordinal)
                .ToList();

            if (values.Count == 0)
            {
                return string.Empty;
            }

            var names = new List<string>(values.Count);
            foreach (var value in values)
            {
                var name = $"@f{++parameterCounter}";
                parameters[name] = value;
                names.Add(name);
            }

            var keyword = code.ToUpperInvariant() == "NOT_IN" ? "NOT IN" : "IN";
            return $"{column} {keyword} ({string.Join(", ", names)})";
        }

        var single = (condition.Value ?? string.Empty).Trim();
        if (single.Length == 0)
        {
            return string.Empty;
        }

        var singleName = $"@f{++parameterCounter}";
        parameters[singleName] = single;

        return code.ToUpperInvariant() switch
        {
            "EQ" => $"{column} = {singleName}",
            "NE" => $"{column} <> {singleName}",
            "GT" => $"{column} > {singleName}",
            "GTE" => $"{column} >= {singleName}",
            "LT" => $"{column} < {singleName}",
            "LTE" => $"{column} <= {singleName}",
            "CONTAINS" => $"{column} LIKE '%' + {singleName} + '%'",
            _ => string.Empty
        };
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
