using InstaDataApp.Application.Common.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataCatalog.Queries;

public record ApprovedSourceDto(
    string SourceName,
    string SourceType,
    string SchemaName,
    bool IsConfigured,
    int ConfiguredCount,
    int? SourceId);

public record GetApprovedSourcesQuery : IRequest<List<ApprovedSourceDto>>;

public class GetApprovedSourcesQueryHandler
    : IRequestHandler<GetApprovedSourcesQuery, List<ApprovedSourceDto>>
{
    private readonly IApplicationDbContext _context;

    public GetApprovedSourcesQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<ApprovedSourceDto>> Handle(
        GetApprovedSourcesQuery request, CancellationToken cancellationToken)
    {
        var approvals = await _context.CtrlApprovalSources.AsNoTracking()
            .Select(a => new { a.SourceName, a.SourceType })
            .ToListAsync(cancellationToken);

        var configured = await _context.CtrlDataSources.AsNoTracking()
            .Where(s => s.IsActive)
            .Select(s => new { s.SourceID, s.ObjectName, s.SourceType })
            .ToListAsync(cancellationToken);

        var configuredByKey = configured
            .GroupBy(s => (s.ObjectName.ToUpperInvariant(), s.SourceType.ToUpperInvariant()))
            .ToDictionary(g => g.Key, g => g.ToList());

        return approvals
            .GroupBy(a => (a.SourceName.ToUpperInvariant(), a.SourceType.ToUpperInvariant()))
            .Select(g => g.First())
            .Select(a =>
            {
                var key = (a.SourceName.ToUpperInvariant(), a.SourceType.ToUpperInvariant());
                var matches = configuredByKey.GetValueOrDefault(key) ?? [];
                return new ApprovedSourceDto(
                    a.SourceName,
                    a.SourceType,
                    "dbo",
                    matches.Count > 0,
                    matches.Count,
                    matches.Count > 0 ? matches[0].SourceID : null);
            })
            .OrderBy(a => a.SourceName, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
    }
}
