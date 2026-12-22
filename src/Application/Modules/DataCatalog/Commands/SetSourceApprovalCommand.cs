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

        // האישור הוא כללי — נקבע לפי קיום רשומה מכל משתמש, ולא לפי המשתמש המחובר בלבד.
        // כך כל המשתמשים רואים אותו מצב, וביטול אישור עובד גם אצל מי שלא אישר בעצמו.
        var existing = await _context.CtrlApprovalSources
            .FirstOrDefaultAsync(a => a.SourceName == name && a.SourceType == sourceType, cancellationToken);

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
            // הביטול חל על כל הרשומות של המקור — כי האישור הוא כללי.
            var allRows = await _context.CtrlApprovalSources
                .Where(a => a.SourceName == name && a.SourceType == sourceType)
                .ToListAsync(cancellationToken);

            if (allRows.Count == 0)
            {
                return true;   // לא מאושר מלכתחילה
            }

            _context.CtrlApprovalSources.RemoveRange(allRows);
        }

        await _context.SaveChangesAsync(cancellationToken);
        return true;
    }
}
