using InstaDataApp.Application.Common.Interfaces;

namespace InstaDataApp.Application.Modules.DataDefinitions;

/// <summary>
/// סמלי הכרטיס — נקראים מ-CTRL_ICON (ID / Value / IconClass).
/// ה-IconClass הוא האייקון וגם מה שנשמר ב-CTRL_Metrics.IconCode;
/// ה-Value הוא המילה המוצגת לצידו.
/// </summary>
public record GetCardIconsQuery : IRequest<List<LookupOptionDto>>;

public class GetCardIconsQueryHandler : IRequestHandler<GetCardIconsQuery, List<LookupOptionDto>>
{
    private readonly IApplicationDbContext _context;

    public GetCardIconsQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<LookupOptionDto>> Handle(GetCardIconsQuery request, CancellationToken cancellationToken)
    {
        return await _context.CardIcons
            .OrderBy(icon => icon.ID)
            .Select(icon => new LookupOptionDto
            {
                // מחלקת האייקון היא הערך שנשמר ב-IconCode, והמילה לצידו היא התווית
                Value = icon.IconClass,
                Label = icon.Value,
                Icon = icon.IconClass
            })
            .ToListAsync(cancellationToken);
    }
}

public record GetDateRangeTypesQuery : IRequest<List<LookupOptionDto>>;

public class GetDateRangeTypesQueryHandler : IRequestHandler<GetDateRangeTypesQuery, List<LookupOptionDto>>
{
    private readonly IApplicationDbContext _context;

    public GetDateRangeTypesQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<LookupOptionDto>> Handle(GetDateRangeTypesQuery request, CancellationToken cancellationToken)
    {
        var periods = await _context.CalculationDays
            .OrderBy(period => period.Value)
            .Select(period => new LookupOptionDto
            {
                // מספר הימים כמחרוזת — זה הערך שנשמר במדד ונשלח חזרה בטופס
                Value = period.Value.ToString(),
                Label = period.Name
            })
            .ToListAsync(cancellationToken);


        periods.Insert(0, new LookupOptionDto
        {
            Value = MetricConstants.DateRangeDashboard,
            Label = MetricConstants.DateRangeDashboardLabel
        });

        return periods;
    }
}

public record GetCalculationTypesQuery : IRequest<List<LookupOptionDto>>;

public class GetCalculationTypesQueryHandler : IRequestHandler<GetCalculationTypesQuery, List<LookupOptionDto>>
{
    private readonly IApplicationDbContext _context;

    public GetCalculationTypesQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<LookupOptionDto>> Handle(
        GetCalculationTypesQuery request,
        CancellationToken cancellationToken)
    {
        var types = await _context.CtrlCalculationTypes
            .AsNoTracking()
            .OrderBy(type => type.ID)
            .ToListAsync(cancellationToken);
        return types
            .Select(type =>
            {
                var code = CalculationTypeMap.ToCode(type);
                return new LookupOptionDto
                {
                    Value = type.ID.ToString(),
                    Label = type.Name + " (" + type.Value + ")",
                    Code = code,
                    RequiresSumField = code == MetricConstants.CalculationSum
                };
            })
            .ToList();
    }
}

public static class CalculationTypeMap
{

    public static string ToCode(Domain.Entities.CtrlCalculationType type)
    {
        var fromValue = Normalize(type.Value);
        if (fromValue is not null)
        {
            return fromValue;
        }

        return Normalize(type.Name) ?? MetricConstants.CalculationDirect;
    }

    private static string? Normalize(string? raw)
    {
        var normalized = (raw ?? string.Empty).Trim();

        if (MetricConstants.CalculationTypes.Contains(normalized, StringComparer.OrdinalIgnoreCase))
        {
            return normalized.ToUpperInvariant();
        }

        if (normalized.Contains("סכימ", StringComparison.Ordinal))
        {
            return MetricConstants.CalculationSum;
        }

        if (normalized.Contains("ספיר", StringComparison.Ordinal))
        {
            return MetricConstants.CalculationCount;
        }

        if (normalized.Contains("ערך ישיר", StringComparison.Ordinal))
        {
            return MetricConstants.CalculationDirect;
        }

        return null;
    }
}
