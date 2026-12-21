using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DataDefinitions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataCatalog.Commands;

public record SetSourceApprovalCommand(string SourceName, string SourceType, bool IsApproved) : IRequest<bool>;

public class SetSourceApprovalCommandHandler : IRequestHandler<SetSourceApprovalCommand, bool>
{
    private const int MaxNameLength = 200;

    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _timeProvider;
    private readonly IUser _user;

    public SetSourceApprovalCommandHandler(
        IApplicationDbContext context, TimeProvider timeProvider, IUser user)
    {
        _context = context;
        _timeProvider = timeProvider;
        _user = user;
    }

    public async Task<bool> Handle(SetSourceApprovalCommand request, CancellationToken cancellationToken)
    {
        var name = request.SourceName?.Trim();
        var sourceType = request.SourceType?.Trim().ToUpperInvariant();
        var currentUser = _user.Id;

        if (string.IsNullOrWhiteSpace(name) || name.Length > MaxNameLength ||
            sourceType is not ("TABLE" or "PROCEDURE"))
        {
            return false;
        }

        var existing = await _context.CtrlApprovalSources
            .FirstOrDefaultAsync(a => a.SourceName == name && a.SourceType == sourceType && a.UserName == currentUser, cancellationToken);

        if (request.IsApproved)
        {
            if (existing is not null)
            {
                return true;   // כבר מאושר — אין מה להוסיף
            }

            _context.CtrlApprovalSources.Add(new Domain.Entities.CtrlApprovalSource
            {
                SourceName = name,
                SourceType = sourceType,
                UserName = currentUser,
                CreatedDate = IsraelDate.Now(_timeProvider)
            });
        }
        else
        {
            if (existing is null)
            {
                return true;   // לא מאושר מלכתחילה
            }

            _context.CtrlApprovalSources.Remove(existing);
        }

        await _context.SaveChangesAsync(cancellationToken);
        return true;
    }
}
