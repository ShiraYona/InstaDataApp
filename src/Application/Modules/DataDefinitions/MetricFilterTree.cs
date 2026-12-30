using System.Globalization;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Domain.Entities;

using ValidationException = InstaDataApp.Application.Common.Exceptions.ValidationException;

namespace InstaDataApp.Application.Modules.DataDefinitions;

internal sealed record FilterOperatorCode(string Code, bool NeedsValue, bool IsMultiValue);

internal sealed record FilterFieldInfo(
    int FieldId,
    string? DataType,
    bool IsFilterable,
    bool? IsNullable,
    string? FilterInputType);


public static class MetricFilterTree
{
    public const int MaxDepth = 3;

    public const int MaxValueLength = 400;

    private const int RootOrder = 1;

    public static async Task<MetricFilterNodeDto?> NormalizeAsync(
        IApplicationDbContext context,
        MetricFilterNodeDto? root,
        int sourceId,
        bool isRows,
        CancellationToken cancellationToken)
    {
        if (root is null)
        {
            return null;
        }

        if (!isRows)
        {
            throw Fail("תנאי סינון אינם רלוונטיים למקור שמחזיר ערך יחיד.");
        }

        if (!await MetricCatalogCheck.AreFieldsOfSourceAsync(
                context, sourceId, CollectFieldIds(root), cancellationToken))
        {
            throw Fail("אחד משדות הסינון אינו שייך למקור שנבחר.");
        }

        var operators = await LoadOperatorsAsync(context, cancellationToken);

        var fieldTypes = await context.CtrlDataSourceFields.AsNoTracking()
            .Where(field => field.SourceID == sourceId && field.IsActive)
            .Select(field => new FilterFieldInfo(
                field.FieldID, field.DataType, field.IsFilterable, field.IsNullable, field.FilterInputType))
            .ToDictionaryAsync(field => field.FieldId);

        var inputTypesByCode = await FilterOperatorInputTypes.LoadAsync(context, cancellationToken);

        var failures = new List<FluentValidation.Results.ValidationFailure>();
        var normalized = NormalizeNode(
            root, depth: 1, operators, fieldTypes, inputTypesByCode, failures);

        if (failures.Count > 0)
        {
            throw new ValidationException(failures);
        }

        return normalized;
    }

    private static async Task<List<FilterOperatorCode>> LoadOperatorsAsync(
        IApplicationDbContext context,
        CancellationToken cancellationToken) =>
        await context.FilterOperators
            .AsNoTracking()
            .Where(op => op.IsActive)
            .Select(op => new FilterOperatorCode(op.Nome, op.NeedsValue, op.IsMultiValue))
            .ToListAsync(cancellationToken);

    public static async Task<Dictionary<string, int>> LoadOperatorIdsAsync(
        IApplicationDbContext context,
        CancellationToken cancellationToken) =>
        (await context.FilterOperators
                .AsNoTracking()
                .Select(op => new { op.ID, op.Nome })
                .ToListAsync(cancellationToken))
            .GroupBy(op => op.Nome, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(grouping => grouping.Key, grouping => grouping.First().ID, StringComparer.OrdinalIgnoreCase);

    private static MetricFilterNodeDto? NormalizeNode(
        MetricFilterNodeDto node,
        int depth,
        List<FilterOperatorCode> operators,
        IReadOnlyDictionary<int, FilterFieldInfo> fieldTypes,
        IReadOnlyDictionary<string, List<string>> inputTypesByCode,
        List<FluentValidation.Results.ValidationFailure> failures)
    {
        if (IsCondition(node))
        {
            return NormalizeCondition(node, operators, fieldTypes, inputTypesByCode, failures);
        }

        if (depth > MaxDepth)
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "עומק תנאי הסינון חורג מהמותר (עד שלוש רמות)."));
            return null;
        }

        var children = new List<MetricFilterNodeDto>();

        foreach (var child in node.Children.Where(child => child is not null))
        {
            var normalized = NormalizeNode(
                child, depth + 1, operators, fieldTypes, inputTypesByCode, failures);

            if (normalized is not null && (IsCondition(normalized) || normalized.Children.Count > 0))
            {
                children.Add(normalized);
            }
        }

        if (children.Count == 0)
        {
            if (depth == 1 && node.Children.Count > 0)
            {
                failures.Add(new(nameof(MetricDraftDto.Filters), "קבוצת תנאי הסינון אינה מכילה תנאי תקין."));
            }

            return null;
        }

        return new MetricFilterNodeDto
        {
            Kind = MetricFilterNodeDto.KindGroup,
            Logic = NormalizeLogic(node.Logic),
            Children = children
        };
    }

    private static MetricFilterNodeDto? NormalizeCondition(
        MetricFilterNodeDto node,
        List<FilterOperatorCode> operators,
        IReadOnlyDictionary<int, FilterFieldInfo> fieldTypes,
        IReadOnlyDictionary<string, List<string>> inputTypesByCode,
        List<FluentValidation.Results.ValidationFailure> failures)
    {
        var fieldId = node.FieldId ?? 0;
        var code = (node.OperatorCode ?? string.Empty).Trim();

        if (fieldId <= 0 || code.Length == 0)
        {
            return null;
        }

        var op = operators.FirstOrDefault(item => string.Equals(item.Code, code, StringComparison.OrdinalIgnoreCase));

        if (op is null)
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "אחד מאופרטורי הסינון אינו מוכר או אינו פעיל."));
            return null;
        }

        var field = fieldTypes.TryGetValue(fieldId, out var info) ? info : null;

        if (field is not null && !field.IsFilterable)
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "אחד משדות הסינון אינו מורשה לסינון."));
            return null;
        }

        if (!op.NeedsValue && field is not null && field.IsNullable != true)
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "אופרטור ל-NULL מותר רק לשדה שמאפשר ערך ריק."));
            return null;
        }

        var inputType = ResolveInputType(field);

        if (inputType.Length > 0
            && inputTypesByCode.TryGetValue(op.Code, out var allowedTypes)
            && allowedTypes.Count > 0
            && !allowedTypes.Contains(inputType, StringComparer.OrdinalIgnoreCase))
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "אחד מאופרטורי הסינון אינו מתאים לסוג השדה שנבחר."));
            return null;
        }

        if (!op.NeedsValue)
        {
            return new MetricFilterNodeDto
            {
                Kind = MetricFilterNodeDto.KindCondition,
                FieldId = fieldId,
                OperatorCode = op.Code
            };
        }

        if (op.IsMultiValue)
        {
            var values = (node.Values ?? [])
                .Select(value => (value ?? string.Empty).Trim())
                .Where(value => value.Length > 0)
                .Distinct(StringComparer.Ordinal)
                .ToList();

            if (values.Count == 0)
            {
                return null;
            }

            if (values.Any(value => value.Length > MaxValueLength))
            {
                failures.Add(new(nameof(MetricDraftDto.Filters), "אחד מערכי הסינון ארוך מהמותר (עד 400 תווים)."));
                return null;
            }

            if (values.Any(value => !ValueMatchesInputType(value, inputType)))
            {
                failures.Add(new(nameof(MetricDraftDto.Filters), "אחד מערכי הסינון אינו תואם לסוג השדה."));
                return null;
            }

            return new MetricFilterNodeDto
            {
                Kind = MetricFilterNodeDto.KindCondition,
                FieldId = fieldId,
                OperatorCode = op.Code,
                Values = values
            };
        }

        var value = (node.Value ?? string.Empty).Trim();

        if (value.Length == 0)
        {
            return null;
        }

        if (value.Length > MaxValueLength)
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "ערך הסינון ארוך מהמותר (עד 400 תווים)."));
            return null;
        }

        if (!ValueMatchesInputType(value, inputType))
        {
            failures.Add(new(nameof(MetricDraftDto.Filters), "ערך הסינון אינו תואם לסוג השדה."));
            return null;
        }

        return new MetricFilterNodeDto
        {
            Kind = MetricFilterNodeDto.KindCondition,
            FieldId = fieldId,
            OperatorCode = op.Code,
            Value = value
        };
    }

    private static readonly string[] NumberTypes =
    [
        "int", "bigint", "smallint", "tinyint", "decimal", "numeric",
        "money", "smallmoney", "float", "real"
    ];

    private static string ResolveInputType(FilterFieldInfo? field)
    {
        if (field is null)
        {
            return string.Empty;
        }

        var declared = (field.FilterInputType ?? string.Empty).Trim().ToUpperInvariant();
        if (declared == "LIST")
        {
            return "LIST";
        }

        var dataType = (field.DataType ?? string.Empty).Trim();
        if (MetricDraftShapeValidator.IsDateType(dataType))
        {
            return "DATE";
        }

        return NumberTypes.Contains(dataType, StringComparer.OrdinalIgnoreCase) ? "NUMBER" : "TEXT";
    }

    private static bool ValueMatchesInputType(string value, string inputType)
    {
        if (string.Equals(inputType, "NUMBER", StringComparison.OrdinalIgnoreCase))
        {
            return decimal.TryParse(value, NumberStyles.Any, CultureInfo.InvariantCulture, out _);
        }

        if (string.Equals(inputType, "DATE", StringComparison.OrdinalIgnoreCase))
        {
            return DateOnly.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out _);
        }

        return true;
    }

    private static bool IsCondition(MetricFilterNodeDto node) =>
        string.Equals(node.Kind, MetricFilterNodeDto.KindCondition, StringComparison.OrdinalIgnoreCase);

    private static string NormalizeLogic(string? logic) =>
        string.Equals(logic, "OR", StringComparison.OrdinalIgnoreCase) ? "OR" : "AND";

    public static List<int> CollectFieldIds(MetricFilterNodeDto node)
    {
        var ids = new List<int>();
        Walk(node);
        return ids.Distinct().ToList();

        void Walk(MetricFilterNodeDto current)
        {
            if (IsCondition(current))
            {
                if (current.FieldId is { } fieldId and > 0)
                {
                    ids.Add(fieldId);
                }

                return;
            }

            foreach (var child in current.Children.Where(child => child is not null))
            {
                Walk(child);
            }
        }
    }

    public static CtrlMetricFilterGroup BuildRootGroup(
        int metricId,
        MetricFilterNodeDto root,
        IReadOnlyDictionary<string, int> operatorIdsByCode)
    {
        var group = new CtrlMetricFilterGroup
        {
            MetricID = metricId,
            ParentGroupID = null,
            GroupOrder = RootOrder,
            LogicalOperator = NormalizeLogic(root.Logic)
        };

        AddChildren(group, root, metricId, operatorIdsByCode);
        return group;
    }

    private static void AddChildren(
        CtrlMetricFilterGroup group,
        MetricFilterNodeDto node,
        int metricId,
        IReadOnlyDictionary<string, int> operatorIdsByCode)
    {
        foreach (var child in node.Children)
        {
            if (IsCondition(child))
            {
                group.Filters.Add(BuildFilter(child, group.Filters.Count + 1, operatorIdsByCode));
            }
            else if (child.Children.Count > 0)
            {
                var nested = new CtrlMetricFilterGroup
                {
                    MetricID = metricId,
                    // EF קושר לקבוצת האב בזמן השמירה
                    ParentGroupID = null,
                    GroupOrder = group.Children.Count + 1,
                    LogicalOperator = NormalizeLogic(child.Logic)
                };

                AddChildren(nested, child, metricId, operatorIdsByCode);
                group.Children.Add(nested);
            }
        }
    }

    private static CtrlMetricFilter BuildFilter(
        MetricFilterNodeDto node,
        int displayOrder,
        IReadOnlyDictionary<string, int> operatorIdsByCode)
    {
        var values = node.Values?.Where(value => value.Length > 0).ToList() ?? [];
        var code = (node.OperatorCode ?? string.Empty).Trim();

        return new CtrlMetricFilter
        {
            FieldID = node.FieldId ?? 0,
            // האימות כבר וידא שהקוד קיים ופעיל
            OperatorID = operatorIdsByCode.TryGetValue(code, out var operatorId) ? operatorId : 0,
            FilterValue = values.Count > 0
                ? string.Join(",", values)
                : string.IsNullOrWhiteSpace(node.Value) ? null : node.Value,
            DisplayOrder = displayOrder,
            Values = values
                .Select((value, index) => new CtrlMetricFilterValue
                {
                    Value = value,
                    DisplayOrder = index + 1
                })
                .ToList()
        };
    }
    public static MetricFilterNodeDto? BuildTree(
        IEnumerable<CtrlMetricFilterGroup> groups,
        IEnumerable<CtrlMetricFilter> filters,
        ILookup<int, CtrlMetricFilterValue> valuesByFilter,
        IReadOnlyDictionary<int, (string Code, bool IsMultiValue)> operatorsById)
    {
        var groupList = groups.ToList();
        var root = groupList.FirstOrDefault(group => group.ParentGroupID is null);

        if (root is null)
        {
            return null;
        }

        var filtersByGroup = filters.ToLookup(filter => filter.GroupID);
        var childrenByParent = groupList
            .Where(group => group.ParentGroupID is not null)
            .ToLookup(group => group.ParentGroupID!.Value);

        var node = BuildNode(
            root, filtersByGroup, childrenByParent, valuesByFilter, operatorsById, new HashSet<int>());

        return node.Children.Count > 0 ? node : null;
    }

    private static MetricFilterNodeDto BuildNode(
        CtrlMetricFilterGroup group,
        ILookup<int, CtrlMetricFilter> filtersByGroup,
        ILookup<int, CtrlMetricFilterGroup> childrenByParent,
        ILookup<int, CtrlMetricFilterValue> valuesByFilter,
        IReadOnlyDictionary<int, (string Code, bool IsMultiValue)> operatorsById,
        HashSet<int> visited)
    {
        var node = new MetricFilterNodeDto
        {
            Kind = MetricFilterNodeDto.KindGroup,
            Logic = NormalizeLogic(group.LogicalOperator)
        };

        if (!visited.Add(group.GroupID))
        {
            return node;
        }

        foreach (var filter in filtersByGroup[group.GroupID].OrderBy(filter => filter.DisplayOrder))
        {
            var isKnown = operatorsById.TryGetValue(filter.OperatorID, out var found);
            var code = isKnown ? found.Code : filter.OperatorID.ToString();

            var condition = new MetricFilterNodeDto
            {
                Kind = MetricFilterNodeDto.KindCondition,
                FieldId = filter.FieldID,
                OperatorCode = code
            };

            var values = valuesByFilter[filter.FilterID]
                .OrderBy(value => value.DisplayOrder)
                .Select(value => value.Value)
                .ToList();

            if (values.Count == 0 && isKnown && found.IsMultiValue && !string.IsNullOrWhiteSpace(filter.FilterValue))
            {
                values = filter.FilterValue
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .ToList();
            }

            if (values.Count > 0)
            {
                condition.Values = values;
            }
            else
            {
                condition.Value = filter.FilterValue;
            }

            node.Children.Add(condition);
        }

        foreach (var child in childrenByParent[group.GroupID].OrderBy(child => child.GroupOrder))
        {
            var childNode = BuildNode(
                child, filtersByGroup, childrenByParent, valuesByFilter, operatorsById, visited);

            if (childNode.Children.Count > 0)
            {
                node.Children.Add(childNode);
            }
        }

        return node;
    }

    private static ValidationException Fail(string message) =>
        new([new FluentValidation.Results.ValidationFailure(nameof(MetricDraftDto.Filters), message)]);
}
