using System.Globalization;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DataDefinitions;
using InstaDataApp.Domain.Entities;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataCatalog.Queries;

public record GetMetricsQuery : IRequest<List<MetricListItemDto>>;

public record MetricListItemDto(
    int MetricId,
    string MetricName,
    int? SourceId,
    int CalculationTypeId,
    string? CalculationType,
    int? SumFieldId,
    int? GroupFieldId,
    string? IconCode,
    bool IsActive,
    List<int> DetailFieldIds,
    string? DateRangeValue,
    string? RowVersion,

    int? DataRangingType,
    int? DateFieldId,
    int? DateFromFieldId,
    int? DateToFieldId,
    string? DateFromValue,
    string? DateToValue,

    string? CalculationPeriodName = null,
    MetricFilterNodeDto? Filters = null);

public class GetMetricsQueryHandler : IRequestHandler<GetMetricsQuery, List<MetricListItemDto>>
{
    private readonly IApplicationDbContext _context;

    public GetMetricsQueryHandler(IApplicationDbContext context) => _context = context;


    public async Task<List<MetricListItemDto>> Handle(GetMetricsQuery request, CancellationToken cancellationToken)
    {
        var rows = await (from m in _context.CtrlMetrics.AsNoTracking()
                          join t in _context.CtrlCalculationTypes.AsNoTracking()
                              on m.CalculationTypeID equals t.ID into calcTypes
                          from t in calcTypes.DefaultIfEmpty()
                          orderby m.MetricID descending
                          select new
                          {
                              Metric = m,
                              CalculationTypeName = t == null ? null : t.Name
                          })
            .ToListAsync(cancellationToken);

        var metricIds = rows.Select(row => row.Metric.MetricID).ToList();

        var detailFieldIdsByMetric = (await _context.CtrlMetricDetailFields.AsNoTracking()
                .Where(detail => metricIds.Contains(detail.MetricID))
                .OrderBy(detail => detail.DisplayOrder)
                .Select(detail => new { detail.MetricID, detail.FieldID })
                .ToListAsync(cancellationToken))
            .GroupBy(detail => detail.MetricID)
            .ToDictionary(group => group.Key, group => group.Select(detail => detail.FieldID).ToList());

        var groups = await _context.CtrlMetricFilterGroups.AsNoTracking()
            .Where(group => metricIds.Contains(group.MetricID))
            .ToListAsync(cancellationToken);

        var groupIds = groups.Select(group => group.GroupID).ToList();

        var filters = await _context.CtrlMetricFilters.AsNoTracking()
            .Where(filter => groupIds.Contains(filter.GroupID))
            .ToListAsync(cancellationToken);

        var filterIds = filters.Select(filter => filter.FilterID).ToList();

        var values = await _context.CtrlMetricFilterValues.AsNoTracking()
            .Where(value => filterIds.Contains(value.FilterID))
            .ToListAsync(cancellationToken);

        var codesById = (await _context.FilterOperators.AsNoTracking()
                .Select(op => new { op.ID, op.Nome })
                .ToListAsync(cancellationToken))
            .ToDictionary(op => op.ID, op => op.Nome);

        var valuesByFilter = values.ToLookup(value => value.FilterID);
        var groupsByMetric = groups.ToLookup(group => group.MetricID);

        var periodNamesById = (await _context.CalculationDays.AsNoTracking()
                .ToListAsync(cancellationToken))
            .ToDictionary(period => period.Id, period => period.Name);

        return rows
            .Select(row => new MetricListItemDto(
                row.Metric.MetricID,
                row.Metric.MetricName,
                row.Metric.SourceID,
                row.Metric.CalculationTypeID,
                row.CalculationTypeName,
                row.Metric.SumFieldID,
                row.Metric.GroupFieldID,
                row.Metric.IconCode,
                row.Metric.IsActive,
                detailFieldIdsByMetric.GetValueOrDefault(row.Metric.MetricID) ?? [],
                row.Metric.DataRangingType == null
                    ? null
                    : periodNamesById.GetValueOrDefault(row.Metric.DataRangingType.Value),
                ToRowVersion(row.Metric.RowVersion),
                row.Metric.DataRangingType,
                row.Metric.DateFieldID,
                row.Metric.DateFromFieldID,
                row.Metric.DateToFieldID,
                ToIsoDate(row.Metric.DateFromValue),
                ToIsoDate(row.Metric.DateToValue),
                row.Metric.DataRangingType == null
                    ? null
                    : periodNamesById.GetValueOrDefault(row.Metric.DataRangingType.Value),
                ToFilters(row.Metric.MetricID, groupsByMetric, filters, valuesByFilter, codesById)))
            .ToList();
    }

    private static MetricFilterNodeDto? ToFilters(
        int metricId,
        ILookup<int, CtrlMetricFilterGroup> groupsByMetric,
        List<CtrlMetricFilter> filters,
        ILookup<int, CtrlMetricFilterValue> valuesByFilter,
        IReadOnlyDictionary<int, string> codesById)
    {
        var groups = groupsByMetric[metricId].ToList();

        if (groups.Count == 0)
        {
            return null;
        }

        var groupIds = groups.Select(group => group.GroupID).ToHashSet();

        return MetricFilterTree.BuildTree(
            groups,
            filters.Where(filter => groupIds.Contains(filter.GroupID)),
            valuesByFilter,
            codesById);
    }

    private static string? ToRowVersion(byte[] rowVersion) =>
        rowVersion.Length == 0 ? null : Convert.ToBase64String(rowVersion);

    private static string? ToIsoDate(DateTime? value) =>
        value?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
