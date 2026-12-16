using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.DataDefinitions;


public record CreateMetricCommand(MetricDraftDto Draft) : IRequest<int>;

public class CreateMetricCommandHandler : IRequestHandler<CreateMetricCommand, int>
{
    private readonly IApplicationDbContext _context;
    private readonly IUser _user;
    private readonly TimeProvider _timeProvider;

    public CreateMetricCommandHandler(IApplicationDbContext context, IUser user, TimeProvider timeProvider)
    {
        _context = context;
        _user = user;
        _timeProvider = timeProvider;
    }

    public async Task<int> Handle(CreateMetricCommand request, CancellationToken cancellationToken)
    {
        var canonical = await MetricDraftCheck.ValidateAndCanonicalizeAsync(
            _context, request.Draft, cancellationToken);

        var filters = await MetricFilterTree.NormalizeAsync(
            _context, request.Draft.Filters, request.Draft.SourceId, canonical.IsRows, cancellationToken);

        var filterOperatorIds = filters is null
            ? null
            : await MetricFilterTree.LoadOperatorIdsAsync(_context, cancellationToken);

        var metric = BuildMetric(request.Draft, canonical);

        await using var transaction = await _context.Database.BeginTransactionAsync(cancellationToken);

        try
        {
            _context.CtrlMetrics.Add(metric);
            await _context.SaveChangesAsync(cancellationToken);

            if (filters is not null && filterOperatorIds is not null)
            {
                _context.CtrlMetricFilterGroups.Add(
                    MetricFilterTree.BuildRootGroup(metric.MetricID, filters, filterOperatorIds));

                await _context.SaveChangesAsync(cancellationToken);
            }

            await transaction.CommitAsync(cancellationToken);
        }
        catch
        {
            await transaction.RollbackAsync(cancellationToken);
            throw;
        }

        return metric.MetricID;
    }

    private CtrlMetric BuildMetric(MetricDraftDto draft, MetricCanonicalValues canonical)
    {
        var isRows = canonical.IsRows;

        var metric = new CtrlMetric
        {
            MetricName = draft.Name.Trim(),
            SourceID = draft.SourceId,
            CalculationTypeID = canonical.CalculationTypeId,
            SumFieldID = isRows ? draft.SumFieldId : null,
            GroupFieldID = isRows ? draft.GroupFieldId : null,
            DataRangingType = canonical.CalculationDayId,
            DateFieldID = canonical.DateFieldId,
            DateFromFieldID = canonical.DateFromFieldId,
            DateToFieldID = canonical.DateToFieldId,
            DateFromValue = canonical.DateFromValue,
            DateToValue = canonical.DateToValue,
            IconCode = canonical.IconCode,
            IsActive = draft.DisplayInDashboard,
            CreatedBy = _user.Id ?? MetricConstants.FallbackUserName,
            CreatedDate = IsraelDate.Now(_timeProvider)
        };

        metric.DetailFields = isRows ? BuildDetailFields(draft.DetailFieldIds) : [];
        return metric;
    }

    private static List<CtrlMetricDetailField> BuildDetailFields(IEnumerable<int> fieldIds) =>
        fieldIds
            .Distinct()
            .Select((fieldId, index) => new CtrlMetricDetailField
            {
                FieldID = fieldId,
                DisplayOrder = index + 1
            })
            .ToList();
}
