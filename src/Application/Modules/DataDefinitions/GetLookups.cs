using InstaDataApp.Application.Common.Interfaces;

namespace InstaDataApp.Application.Modules.DataDefinitions;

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
        // "תקופת נתונים" — הערך (Value) הוא מספר הימים עצמו, כי הסינון בלוח הבקרה עובד בימים.
        // "טווח תאריכים" אינו מגיע מהטבלה: הוא אינו תקופה אלא כלי לדיאלוג העריכה בלבד.
        var periods = await _context.CalculationDays
            .AsNoTracking()
            .Where(period => period.Value > 0)
            .OrderBy(period => period.Value)
            .Select(period => new LookupOptionDto
            {
                Value = period.Value.ToString(),
                Label = period.Name,
                Code = period.Id.ToString()
            })
            .ToListAsync(cancellationToken);

        return periods;
    }
}

public record GetEditingCalculationPeriodsQuery : IRequest<List<LookupOptionDto>>;

/// <summary>
/// תקופות החישוב לדיאלוג "נתון חדש/עריכה" — כולל "טווח תאריכים", שאינו שורה בטבלה
/// ואינו תקופה עם מספר ימים, אלא אפשרות במזהה התקופה של הנתון.
/// </summary>
public class GetEditingCalculationPeriodsQueryHandler : IRequestHandler<GetEditingCalculationPeriodsQuery, List<LookupOptionDto>>
{
    private readonly IApplicationDbContext _context;

    public GetEditingCalculationPeriodsQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<LookupOptionDto>> Handle(GetEditingCalculationPeriodsQuery request, CancellationToken cancellationToken)
    {
        var periods = await _context.CalculationDays
            .AsNoTracking()
            .Where(period => period.Value > 0)
            .OrderBy(period => period.Value)
            .Select(period => new LookupOptionDto
            {
                Value = period.Id.ToString(),
                Label = period.Name,
                Code = period.Value.ToString()
            })
            .ToListAsync(cancellationToken);

        periods.Add(new LookupOptionDto
        {
            Value = MetricConstants.DateRangeIdentifier,
            Label = MetricConstants.DateRangeLabel,
            Code = MetricConstants.DateRangeIdentifier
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
    public static string ToCode(Domain.Entities.CtrlCalculationType? type)
    {
        if (type is null)
        {
            return MetricConstants.CalculationDirect;
        }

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
