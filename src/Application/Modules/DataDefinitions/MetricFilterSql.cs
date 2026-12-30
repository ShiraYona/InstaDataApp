using System.Text.RegularExpressions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public sealed record FilterOperatorRule(string Code, bool NeedsValue, bool IsMultiValue, string? SqlExpression = null);

public static class MetricFilterSql
{
    public const string DefaultPrefix = "f";

    private const string IsNotNullCode = "IS_NOT_NULL";

    private const string NotInCode = "NOT_IN";

    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);

    private static readonly Dictionary<string, string> ComparisonOperators = new(StringComparer.OrdinalIgnoreCase)
    {
        ["EQ"] = "=",
        ["NE"] = "<>",
        ["GT"] = ">",
        ["GTE"] = ">=",
        ["LT"] = "<",
        ["LTE"] = "<="
    };

    private static readonly Regex ExpressionTemplate = new(
        @"^(?:(?:\{col\}|\{p\})|(?:LIKE|NOT|IN|IS|NULL|AND|OR)|(?:<>|>=|<=|=|>|<|%|\+|\*|\(|\)|,|')|(?:\s+)|(?:\d+(?:\.\d+)?))+$",
        RegexOptions.Compiled | RegexOptions.IgnoreCase);

    public static bool IsSafeIdentifier(string? value) =>
        !string.IsNullOrWhiteSpace(value) && Safe.IsMatch(value);

    public static async Task<MetricFilterNodeDto?> LoadStoredTreeAsync(
        IApplicationDbContext context,
        int metricId,
        CancellationToken cancellationToken)
    {
        var groups = await context.CtrlMetricFilterGroups.AsNoTracking()
            .Where(group => group.MetricID == metricId)
            .ToListAsync(cancellationToken);

        if (groups.Count == 0)
        {
            return null;
        }

        var groupIds = groups.Select(group => group.GroupID).ToList();

        var filters = await context.CtrlMetricFilters.AsNoTracking()
            .Where(filter => groupIds.Contains(filter.GroupID))
            .ToListAsync(cancellationToken);

        var filterIds = filters.Select(filter => filter.FilterID).ToList();

        var values = await context.CtrlMetricFilterValues.AsNoTracking()
            .Where(value => filterIds.Contains(value.FilterID))
            .ToListAsync(cancellationToken);

        var operatorsById = (await context.FilterOperators.AsNoTracking()
                .Select(op => new { op.ID, op.Nome, op.IsMultiValue })
                .ToListAsync(cancellationToken))
            .ToDictionary(op => op.ID, op => (Code: op.Nome, IsMultiValue: op.IsMultiValue));

        return MetricFilterTree.BuildTree(groups, filters, values.ToLookup(value => value.FilterID), operatorsById);
    }

    public static async Task<List<FilterOperatorRule>> LoadOperatorRulesAsync(
        IApplicationDbContext context,
        CancellationToken cancellationToken) =>
        await context.FilterOperators.AsNoTracking()
            .Where(op => op.IsActive)
            .OrderBy(op => op.SortOrder)
            .ThenBy(op => op.ID)
            .Select(op => new FilterOperatorRule(op.Nome, op.NeedsValue, op.IsMultiValue, op.SqlExpression))
            .ToListAsync(cancellationToken);

    public static Dictionary<int, string> ActiveFieldNames(IEnumerable<CtrlDataSourceField> fields, int sourceId) =>
        fields
            .Where(field => field.SourceID == sourceId && field.IsActive)
            .GroupBy(field => field.FieldID)
            .ToDictionary(group => group.Key, group => group.First().FieldName);

    public static (string Where, Dictionary<string, object?> Params) Build(
        MetricFilterNodeDto? root,
        IReadOnlyDictionary<int, string> fieldNames,
        IReadOnlyList<FilterOperatorRule> operators,
        string parameterPrefix = DefaultPrefix)
    {
        var parameters = new Dictionary<string, object?>(StringComparer.Ordinal);

        if (root is null || !IsGroup(root))
        {
            return (string.Empty, parameters);
        }

        var counter = 0;
        var sql = BuildGroup(root, fieldNames, operators, parameters, ref counter, parameterPrefix, depth: 1);

        return (sql, parameters);
    }

    private static string BuildGroup(
        MetricFilterNodeDto group,
        IReadOnlyDictionary<int, string> fieldNames,
        IReadOnlyList<FilterOperatorRule> operators,
        Dictionary<string, object?> parameters,
        ref int counter,
        string prefix,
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
                ? BuildGroup(child, fieldNames, operators, parameters, ref counter, prefix, depth + 1)
                : BuildCondition(child, fieldNames, operators, parameters, ref counter, prefix);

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

    private static string BuildCondition(
        MetricFilterNodeDto condition,
        IReadOnlyDictionary<int, string> fieldNames,
        IReadOnlyList<FilterOperatorRule> operators,
        Dictionary<string, object?> parameters,
        ref int counter,
        string prefix)
    {
        var fieldId = condition.FieldId ?? 0;
        var code = (condition.OperatorCode ?? string.Empty).Trim();

        if (fieldId <= 0 || code.Length == 0)
        {
            return string.Empty;
        }

        if (!fieldNames.TryGetValue(fieldId, out var fieldName) || !IsSafeIdentifier(fieldName))
        {
            return string.Empty;
        }

        var rule = operators.FirstOrDefault(item =>
            string.Equals(item.Code, code, StringComparison.OrdinalIgnoreCase));

        if (rule is null)
        {
            return string.Empty;
        }

        var column = $"[{fieldName}]";

        if (!rule.NeedsValue)
        {
            var nullTemplate = BuildFromTemplate(rule.SqlExpression, column, [], requiresParameter: false);
            return nullTemplate.Length > 0 ? nullTemplate : NullPredicate(column, code);
        }

        if (rule.IsMultiValue)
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
                var name = $"@{prefix}{++counter}";
                parameters[name] = value;
                names.Add(name);
            }

            var multiTemplate = BuildFromTemplate(rule.SqlExpression, column, names, requiresParameter: true);
            if (multiTemplate.Length > 0)
            {
                return multiTemplate;
            }

            var keyword = string.Equals(code, NotInCode, StringComparison.OrdinalIgnoreCase) ? "NOT IN" : "IN";
            return $"{column} {keyword} ({string.Join(", ", names)})";
        }

        var single = (condition.Value ?? string.Empty).Trim();
        if (single.Length == 0)
        {
            return string.Empty;
        }

        var parameterName = $"@{prefix}{++counter}";
        parameters[parameterName] = single;

        var singleTemplate = BuildFromTemplate(rule.SqlExpression, column, [parameterName], requiresParameter: true);
        if (singleTemplate.Length > 0)
        {
            return singleTemplate;
        }

        if (string.Equals(code, "CONTAINS", StringComparison.OrdinalIgnoreCase))
        {
            return $"{column} LIKE '%' + {parameterName} + '%'";
        }

        return ComparisonOperators.TryGetValue(code, out var comparison)
            ? $"{column} {comparison} {parameterName}"
            : string.Empty;
    }

    private static string NullPredicate(string column, string code) =>
        string.Equals(code, IsNotNullCode, StringComparison.OrdinalIgnoreCase)
            ? $"{column} IS NOT NULL"
            : $"{column} IS NULL";

    private static bool IsGroup(MetricFilterNodeDto node) =>
        string.Equals(node.Kind, MetricFilterNodeDto.KindGroup, StringComparison.OrdinalIgnoreCase);

    private static string BuildFromTemplate(
        string? template,
        string column,
        IReadOnlyList<string> parameterNames,
        bool requiresParameter)
    {
        if (string.IsNullOrWhiteSpace(template)
            || !ExpressionTemplate.IsMatch(template)
            || !template.Contains("{col}", StringComparison.Ordinal))
        {
            return string.Empty;
        }

        var usesParameter = template.Contains("{p}", StringComparison.Ordinal);

        if (requiresParameter != usesParameter)
        {
            return string.Empty;
        }

        if (usesParameter && parameterNames.Count == 0)
        {
            return string.Empty;
        }

        var resolved = template.Replace("{col}", column, StringComparison.Ordinal);

        return usesParameter
            ? resolved.Replace("{p}", string.Join(", ", parameterNames), StringComparison.Ordinal)
            : resolved;
    }
}
