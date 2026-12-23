using InstaDataApp.Application.Common.Interfaces;

namespace InstaDataApp.Application.Modules.DataDefinitions;


public record ManagedDataSourceDto(
    int SourceId,
    string SourceName,
    string SourceType,
    string? OutputType,
    int ActiveFieldCount,
    int FieldCount,
    string? ApprovedBy,
    DateTime? ApprovedDate,
    DateTime? UpdatedDate,
    bool IsActive);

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

        var approvalByKey = approvals
            .GroupBy(a => (Name: a.SourceName.Trim().ToUpperInvariant(), Type: a.SourceType.Trim().ToUpperInvariant()))
            .ToDictionary(
                g => g.Key,
                g => g.OrderBy(a => a.CreatedDate).ThenBy(a => a.ApprovalSourceID).First());

        var fieldCounts = await _context.CtrlDataSourceFields.AsNoTracking()
            .GroupBy(f => f.SourceID)
            .Select(g => new
            {
                SourceID = g.Key,
                Total = g.Count(),
                Active = g.Count(f => f.IsActive)
            })
            .ToDictionaryAsync(x => x.SourceID, x => x, cancellationToken);

        var sources = await _context.CtrlDataSources.AsNoTracking()
            .Select(s => new
            {
                s.SourceID,
                s.SourceName,
                s.SourceType,
                s.OutputType,
                s.IsActive,
                s.UpdatedDate
            })
            .ToListAsync(cancellationToken);

        return sources
            .Select(s =>
            {
                var key = (Name: s.SourceName.Trim().ToUpperInvariant(), Type: s.SourceType.Trim().ToUpperInvariant());
                approvalByKey.TryGetValue(key, out var approval);

                var counts = fieldCounts.TryGetValue(s.SourceID, out var found) ? found : null;

                return new ManagedDataSourceDto(
                    s.SourceID,
                    s.SourceName,
                    s.SourceType,
                    s.OutputType,
                    counts?.Active ?? 0,
                    counts?.Total ?? 0,
                    approval?.UserName,
                    approval?.CreatedDate,
                    s.UpdatedDate,
                    s.IsActive);
            })
            .OrderBy(d => d.SourceName, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
    }
}
