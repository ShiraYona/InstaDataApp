using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DataDefinitions;
using InstaDataApp.Domain.Entities;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataCatalog.Commands;


public record UpdateMetricCommand(int MetricId, MetricDraftDto Draft, byte[]? RowVersion = null) : IRequest<bool>;

public class UpdateMetricCommandHandler : IRequestHandler<UpdateMetricCommand, bool>
{
    private readonly IApplicationDbContext _context;
    private readonly IUser _user;
    private readonly TimeProvider _timeProvider;

    public UpdateMetricCommandHandler(IApplicationDbContext context, IUser user, TimeProvider timeProvider)
    {
        _context = context;
        _user = user;
        _timeProvider = timeProvider;
    }

    public async Task<bool> Handle(UpdateMetricCommand request, CancellationToken cancellationToken)
    {
        var canonical = await MetricDraftCheck.ValidateAndCanonicalizeAsync(
            _context, request.Draft, cancellationToken);

        var filters = await MetricFilterTree.NormalizeAsync(
            _context, request.Draft.Filters, request.Draft.SourceId, canonical.IsRows, cancellationToken);

        var metric = await _context.CtrlMetrics
            .Include(m => m.DetailFields)
            .FirstOrDefaultAsync(m => m.MetricID == request.MetricId, cancellationToken);

        if (metric is null)
        {
            return false;
        }

        if (request.RowVersion is { Length: > 0 })
        {
            _context.CtrlMetrics.Entry(metric).Property(m => m.RowVersion).OriginalValue = request.RowVersion;
        }

        ApplyDraft(metric, request.Draft, canonical);

        await using var transaction = await _context.Database.BeginTransactionAsync(cancellationToken);

        try
        {
            await _context.SaveChangesAsync(cancellationToken);
            await ReplaceFiltersAsync(metric.MetricID, filters, cancellationToken);

            await transaction.CommitAsync(cancellationToken);
        }
        catch
        {
            await transaction.RollbackAsync(cancellationToken);
            throw;
        }

        return true;
    }

   
    private void ApplyDraft(CtrlMetric metric, MetricDraftDto draft, MetricCanonicalValues canonical)
    {
        var isRows = canonical.IsRows;

        metric.MetricName = draft.Name.Trim();
        metric.SourceID = draft.SourceId;
        metric.CalculationTypeID = canonical.CalculationTypeId;
        metric.SumFieldID = isRows ? draft.SumFieldId : null;
        metric.GroupFieldID = isRows ? draft.GroupFieldId : null;
        metric.DataRangingType = canonical.CalculationDayId;
        metric.DateFieldID = canonical.DateFieldId;
        metric.DateFromFieldID = canonical.DateFromFieldId;
        metric.DateToFieldID = canonical.DateToFieldId;
        metric.DateFromValue = canonical.DateFromValue;
        metric.DateToValue = canonical.DateToValue;
        metric.IconCode = canonical.IconCode;
        metric.IsActive = draft.DisplayInDashboard;
        metric.UpdatedBy = _user.Id ?? MetricConstants.FallbackUserName;
        metric.UpdatedDate = IsraelDate.Now(_timeProvider);

        ReplaceDetailFields(metric, isRows ? draft.DetailFieldIds : []);
    }

   
    private async Task ReplaceFiltersAsync(
        int metricId,
        MetricFilterNodeDto? filters,
        CancellationToken cancellationToken)
    {
        var groups = await _context.CtrlMetricFilterGroups
            .Where(group => group.MetricID == metricId)
            .ToListAsync(cancellationToken);

        if (groups.Count > 0)
        {
            _context.CtrlMetricFilterGroups.RemoveRange(groups);
            await _context.SaveChangesAsync(cancellationToken);
        }

        if (filters is null)
        {
            return;
        }

        var operatorIds = await MetricFilterTree.LoadOperatorIdsAsync(_context, cancellationToken);
        _context.CtrlMetricFilterGroups.Add(MetricFilterTree.BuildRootGroup(metricId, filters, operatorIds));

        await _context.SaveChangesAsync(cancellationToken);
    }

    private static void ReplaceDetailFields(CtrlMetric metric, IEnumerable<int> fieldIds)
    {
        metric.DetailFields.Clear();

        var displayOrder = 1;
        foreach (var fieldId in fieldIds.Distinct())
        {
            metric.DetailFields.Add(new CtrlMetricDetailField
            {
                MetricID = metric.MetricID,
                FieldID = fieldId,
                DisplayOrder = displayOrder++
            });
        }
    }
}
