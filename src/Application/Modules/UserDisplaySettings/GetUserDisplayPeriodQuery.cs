using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DataDefinitions;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.UserDisplaySettings;


public record GetUserDisplayPeriodQuery(string UserId) : IRequest<int>;

public class GetUserDisplayPeriodQueryHandler(IApplicationDbContext db)
    : IRequestHandler<GetUserDisplayPeriodQuery, int>
{
    public const int DefaultPeriodDays = 30;

    public async Task<int> Handle(GetUserDisplayPeriodQuery request, CancellationToken ct)
    {
        var savedDays = await (
                from s in db.UserDisplaySettings.AsNoTracking()
                join c in db.CalculationDays.AsNoTracking() on s.PeriodCalculation equals c.Id
                where s.UserId == request.UserId
                select (int?)c.Value)
            .FirstOrDefaultAsync(ct);

        if (savedDays is not null)
        {
            return savedDays.Value;
        }

        var metricDefaults = await (
                from m in db.CtrlMetrics.AsNoTracking()
                join c in db.CalculationDays.AsNoTracking() on m.DataRangingType equals c.Id
                where m.IsActive
                select c.Value)
            .ToListAsync(ct);

        // שורת "טווח תאריכים" (Value = 0) אינה תקופה עם מספר ימים
        var defaultDays = metricDefaults
            .Where(days => days > 0)
            .GroupBy(days => days)
            .OrderByDescending(group => group.Count())
            .Select(group => (int?)group.Key)
            .FirstOrDefault();

        return defaultDays ?? DefaultPeriodDays;
    }
}
