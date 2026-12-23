using InstaDataApp.Application.Common.Interfaces;

namespace InstaDataApp.Application.Modules.DataDefinitions;


public record ManagedDataSourceDto(
    int? SourceId,
    string SourceName,
    string SourceType,
    string? OutputType,
    int ActiveFieldCount,
    int FieldCount,
    string? ApprovedBy,
    DateTime? ApprovedDate,
    DateTime? UpdatedDate);

public record GetManagedDataSourcesQuery : IRequest<List<ManagedDataSourceDto>>;

public class GetManagedDataSourcesQueryHandler
    : IRequestHandler<GetManagedDataSourcesQuery, List<ManagedDataSourceDto>>
{
    private readonly IApplicationDbContext _context;

    public GetManagedDataSourcesQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<ManagedDataSourceDto>> Handle(
        GetManagedDataSourcesQuery request, CancellationToken cancellationToken)
    {
        var approvals = await _context.CtrlApprovalSources.AsNoTracking()
            .Select(a => new { a.ApprovalSourceID, a.SourceName, a.SourceType, a.UserName, a.CreatedDate })
            .ToListAsync(cancellationToken);

        var approvedSources = approvals
            .GroupBy(a => (Name: a.SourceName.Trim().ToUpperInvariant(), Type: a.SourceType.Trim().ToUpperInvariant()))
            .Select(g => g.OrderBy(a => a.CreatedDate).ThenBy(a => a.ApprovalSourceID).First())
            .ToList();

        var fieldCounts = await _context.CtrlDataSourceFields.AsNoTracking()
            .GroupBy(f => f.SourceID)
            .Select(g => new
            {
                SourceID = g.Key,
                Total = g.Count(),
                Active = g.Count(f => f.IsActive)
            })
            .ToDictionaryAsync(x => x.SourceID, x => x, cancellationToken);

        var definitions = await _context.CtrlDataSources.AsNoTracking()
            .Select(s => new
            {
                s.SourceID,
                s.SourceName,
                s.SourceType,
                s.ObjectName,
                s.OutputType,
                s.UpdatedDate
            })
            .ToListAsync(cancellationToken);

        var definitionByObject = definitions
            .GroupBy(d => (Name: d.ObjectName.Trim().ToUpperInvariant(), Type: d.SourceType.Trim().ToUpperInvariant()))
            .ToDictionary(g => g.Key, g => g.OrderBy(d => d.SourceID).First());

        var definitionByName = definitions
            .GroupBy(d => (Name: d.SourceName.Trim().ToUpperInvariant(), Type: d.SourceType.Trim().ToUpperInvariant()))
            .ToDictionary(g => g.Key, g => g.OrderBy(d => d.SourceID).First());

        return approvedSources
            .Select(a =>
            {
                var key = (Name: a.SourceName.Trim().ToUpperInvariant(), Type: a.SourceType.Trim().ToUpperInvariant());

                if (!definitionByObject.TryGetValue(key, out var definition))
                {
                    definitionByName.TryGetValue(key, out definition);
                }

                var counts = definition is not null && fieldCounts.TryGetValue(definition.SourceID, out var found)
                    ? found
                    : null;

                return new ManagedDataSourceDto(
                    definition?.SourceID,
                    // שם המקור הפיזי במסד (ObjectName) — ולא שם התצוגה.
                    definition?.ObjectName ?? a.SourceName,
                    definition?.SourceType ?? a.SourceType,
                    definition?.OutputType,
                    counts?.Active ?? 0,
                    counts?.Total ?? 0,
                    a.UserName,
                    a.CreatedDate,
                    definition?.UpdatedDate);
            })
            .OrderBy(d => d.SourceName, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
    }
}
