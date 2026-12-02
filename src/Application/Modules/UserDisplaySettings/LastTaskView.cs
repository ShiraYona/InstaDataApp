using InstaDataApp.Application.Common.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.UserDisplaySettings;
public record LastTaskViewDto(string View);
public record GetLastTaskViewQuery(string UserId) : IRequest<LastTaskViewDto>;

public class GetLastTaskViewQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetLastTaskViewQuery, LastTaskViewDto>
{
    public async Task<LastTaskViewDto> Handle(GetLastTaskViewQuery request, CancellationToken ct)
    {
        var saved = await db.UserDisplaySettings
            .AsNoTracking()
            .Where(x => x.UserId == request.UserId)
            .Select(x => x.LastTaskView)
            .FirstOrDefaultAsync(ct);

        var view = Domain.Entities.UserDisplaySettings.IsValidTaskView(saved)
            ? saved!
            : Domain.Entities.UserDisplaySettings.DefaultLastTaskView;

        return new LastTaskViewDto(view);
    }
}
public record UpdateLastTaskViewCommand(string UserId, string View) : IRequest<bool>;

public class UpdateLastTaskViewCommandHandler(IApplicationDbContext db, TimeProvider time)
    : IRequestHandler<UpdateLastTaskViewCommand, bool>
{
    public async Task<bool> Handle(UpdateLastTaskViewCommand request, CancellationToken ct)
    {
        if (!Domain.Entities.UserDisplaySettings.IsValidTaskView(request.View))
        {
            return false;
        }

        var row = await db.UserDisplaySettings
            .FirstOrDefaultAsync(x => x.UserId == request.UserId, ct);

        var now = time.GetUtcNow().UtcDateTime;

        if (row is null)
        {
            db.UserDisplaySettings.Add(new Domain.Entities.UserDisplaySettings
            {
                UserId = request.UserId,
                CardsPerRow = Domain.Entities.UserDisplaySettings.DefaultCardsPerRow,
                LastTaskView = request.View,
                UpdatedDate = now,
            });
        }
        else
        {
            row.LastTaskView = request.View;
            row.UpdatedDate = now;
        }

        await db.SaveChangesAsync(ct);
        return true;
    }
}
