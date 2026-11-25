using InstaDataApp.Application.Common.Exceptions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Domain.Entities;

using ValidationException = InstaDataApp.Application.Common.Exceptions.ValidationException;

namespace InstaDataApp.Application.Modules.DataDefinitions;


/// <summary>
/// בדיקות הקטלוג מול מסד הנתונים. כל פונקציה כאן שולפת פעם אחת ומחזירה את הערך הקנוני,
/// כך שאין צורך בקריאה נוספת בזמן השמירה.
/// </summary>
public static class MetricCatalogCheck
{
    /// <summary>
    /// המקור הפעיל שנבחר. גם ה-SourceType וה-OutputType מגיעים מאותה שורה —
    /// לפיהם נקבעים סוג החישוב החוקי והשדות הנדרשים.
    /// </summary>
    /// <exception cref="ValidationException">המקור אינו קיים או אינו פעיל</exception>
    public static async Task<CtrlDataSource> ResolveSourceAsync(
        IApplicationDbContext context,
        int sourceId,
        CancellationToken cancellationToken)
    {
        var source = await context.CtrlDataSources
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.SourceID == sourceId && s.IsActive, cancellationToken);

        return source
            ?? throw Fail(nameof(MetricDraftDto.SourceId), "מקור הנתונים שנבחר אינו קיים או אינו פעיל.");
    }

    /// <summary>
    /// התאמת סוג הפלט לסוג המקור: טבלה מחזירה תמיד שורות (ROWS),
    /// ורק פרוצדורה עשויה להחזיר ערך סופי יחיד (SCALAR).
    /// </summary>
    /// <exception cref="ValidationException">הצירוף SourceType + OutputType אינו חוקי</exception>
    public static void ValidateSourceShape(CtrlDataSource source)
    {
        var sourceType = (source.SourceType ?? string.Empty).Trim();
        var outputType = (source.OutputType ?? string.Empty).Trim();

        var isTable = string.Equals(sourceType, MetricConstants.SourceTypeTable, StringComparison.OrdinalIgnoreCase);
        var isProcedure = string.Equals(sourceType, MetricConstants.SourceTypeProcedure, StringComparison.OrdinalIgnoreCase);

        if (!isTable && !isProcedure)
        {
            throw Fail(nameof(MetricDraftDto.SourceId), "סוג המקור שנבחר אינו מוכר.");
        }

        var isRows = string.Equals(outputType, MetricConstants.OutputTypeRows, StringComparison.OrdinalIgnoreCase);
        var isScalar = string.Equals(outputType, MetricConstants.OutputTypeScalar, StringComparison.OrdinalIgnoreCase);

        if (!isRows && !isScalar)
        {
            throw Fail(nameof(MetricDraftDto.SourceId), "סוג הפלט של המקור אינו מוכר.");
        }

        if (isTable && !isRows)
        {
            throw Fail(nameof(MetricDraftDto.SourceId), "טבלה מחזירה תמיד שורות (ROWS).");
        }
    }

    /// <summary>כל המזהים הם שדות פעילים של אותו מקור</summary>
    public static async Task<bool> AreFieldsOfSourceAsync(
        IApplicationDbContext context,
        int sourceId,
        IEnumerable<int> fieldIds,
        CancellationToken cancellationToken)
    {
        var distinct = fieldIds.Distinct().ToList();
        if (distinct.Count == 0)
        {
            return true;
        }

        var matches = await context.CtrlDataSourceFields.CountAsync(
            f => f.SourceID == sourceId && f.IsActive && distinct.Contains(f.FieldID), cancellationToken);

        return matches == distinct.Count;
    }

    /// <summary>
    /// סוג החישוב — הטופס שולח את ה-ID מ-CTRL_CalculationTypes, והוא נשמר ישירות
    /// ב-CTRL_Metrics.CalculationTypeID.
    /// </summary>
    /// <exception cref="ValidationException">הערך אינו מתוך הקטלוג</exception>
    public static async Task<CtrlCalculationType> ResolveCalculationTypeAsync(
        IApplicationDbContext context,
        int requestedId,
        CancellationToken cancellationToken)
    {
        var definition = await context.CtrlCalculationTypes
            .AsNoTracking()
            .FirstOrDefaultAsync(type => type.ID == requestedId, cancellationToken);

        return definition
            ?? throw Fail(nameof(MetricDraftDto.CalculationTypeId), "סוג החישוב שנבחר אינו מוכר.");
    }


    public static async Task<ResolvedDateRange> ResolveDateRangeAsync(
        IApplicationDbContext context,
        string? requested,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(requested))
        {
            return ResolvedDateRange.None;
        }

        var trimmed = requested.Trim();

        if (MetricConstants.IsDashboard(trimmed))
        {
            return new ResolvedDateRange(MetricConstants.DateRangeDashboard, null);
        }

        var periods = await context.CalculationDays
            .AsNoTracking()
            .Select(period => new PeriodCode(period.Id, period.Name, period.Value.ToString()))
            .ToListAsync(cancellationToken);

        var match = periods.FirstOrDefault(period => period.Value == trimmed)
            ?? periods.FirstOrDefault(period => period.Name == trimmed);

        if (match is not null)
        {
            return new ResolvedDateRange(match.Value, match.Id);
        }

        if (IsLegacyDateRange(trimmed))
        {
            return new ResolvedDateRange(trimmed.ToUpperInvariant(), null);
        }

        throw Fail(nameof(MetricDraftDto.DateRangeType), "תקופת החישוב שנבחרה אינה מוכרת.");
    }

    public static bool IsLegacyDateRange(string? value) =>
        MetricConstants.AllowedDateRanges.Contains((value ?? string.Empty).Trim(), StringComparer.OrdinalIgnoreCase);


    /// <exception cref="ValidationException">הערך אינו מתוך הקטלוג</exception>
    public static async Task<string> ResolveIconCodeAsync(
        IApplicationDbContext context,
        string requested,
        CancellationToken cancellationToken)
    {
        var icons = await context.CardIcons
            .AsNoTracking()
            .Select(icon => icon.IconClass)
            .ToListAsync(cancellationToken);

        var match = icons.FirstOrDefault(iconClass => iconClass == requested)
            ?? icons.FirstOrDefault(iconClass => iconClass == requested.Trim());

        return match
            ?? throw Fail(nameof(MetricDraftDto.IconCode), "סמל הכרטיס שנבחר אינו מוכר.");
    }

    private static ValidationException Fail(string propertyName, string message) =>
        new([new FluentValidation.Results.ValidationFailure(propertyName, message)]);

    // רשומות פרטיות להקרנה בשאילתה — EF מתרגם אותן לעמודות רגילות
    private sealed record PeriodCode(int Id, string Name, string Value);
}

public sealed record ResolvedDateRange(string? Code, int? CalculationDayId)
{
    public static readonly ResolvedDateRange None = new(null, null);
}

public static class MetricDraftCheck
{
    /// <exception cref="ValidationException">אחד הערכים אינו חוקי או אינו מתוך הקטלוג</exception>
    public static async Task<MetricCanonicalValues> ValidateAndCanonicalizeAsync(
        IApplicationDbContext context,
        MetricDraftDto draft,
        CancellationToken cancellationToken)
    {
        var source = await MetricCatalogCheck.ResolveSourceAsync(context, draft.SourceId, cancellationToken);
        MetricCatalogCheck.ValidateSourceShape(source);

        await ProcedureParameters.ValidateAsync(context, source, cancellationToken);
        var calculationType = await MetricCatalogCheck.ResolveCalculationTypeAsync(
            context, draft.CalculationTypeId, cancellationToken);

        var calculationTypeCode = CalculationTypeMap.ToCode(calculationType);
        var shape = new MetricDraftShapeValidator(calculationTypeCode, source).Validate(draft);
        if (!shape.IsValid)
        {
            throw new ValidationException(shape.Errors);
        }

        var dateRange = await MetricCatalogCheck.ResolveDateRangeAsync(
            context, draft.DateRangeType, cancellationToken);

        var iconCode = string.IsNullOrWhiteSpace(draft.IconCode)
            ? null
            : await MetricCatalogCheck.ResolveIconCodeAsync(context, draft.IconCode, cancellationToken);

        var sourceFields = await context.CtrlDataSourceFields
            .AsNoTracking()
            .Where(f => f.SourceID == draft.SourceId && f.IsActive)
            .Select(f => new SourceField(f.FieldID, f.DataType))
            .ToListAsync(cancellationToken);

        var sourceFieldIds = sourceFields.Select(field => field.FieldId).ToHashSet();

        var failures = new List<FluentValidation.Results.ValidationFailure>();

        if (calculationTypeCode == MetricConstants.CalculationSum
            && draft.SumFieldId is { } sumFieldId
            && !sourceFieldIds.Contains(sumFieldId))
        {
            failures.Add(new(nameof(MetricDraftDto.SumFieldId), "שדה הסיכום אינו שייך למקור שנבחר."));
        }

        var dateFieldId = draft.DateFieldId ?? draft.DateFromFieldId ?? draft.DateToFieldId;

        if (!IsOwnDateField(sourceFields, dateFieldId))
        {
            failures.Add(new(nameof(MetricDraftDto.DateFieldId), "עמודת התאריך אינה שדה תאריך של המקור שנבחר."));
        }

        if (dateRange.Code is null && dateFieldId is null)
        {
            failures.Add(new(
                nameof(MetricDraftDto.DateRangeType),
                "יש לבחור תקופת חישוב, או שדה תאריך לטווח."));
        }

        if (IsRowsSource(source, calculationTypeCode))
        {
            if (draft.GroupFieldId is { } groupFieldId && !sourceFieldIds.Contains(groupFieldId))
            {
                failures.Add(new(nameof(MetricDraftDto.GroupFieldId), "שדה הקיבוץ אינו שייך למקור שנבחר."));
            }

            if (draft.DetailFieldIds.Any(fieldId => !sourceFieldIds.Contains(fieldId)))
            {
                failures.Add(new(nameof(MetricDraftDto.DetailFieldIds), "אחד משדות הפירוט אינו שייך למקור שנבחר."));
            }
        }

        if (failures.Count > 0)
        {
            throw new ValidationException(failures);
        }

        return new MetricCanonicalValues(
            calculationType,
            calculationTypeCode,
            dateRange.Code,
            dateRange.CalculationDayId,
            dateFieldId,
            iconCode,
            source,
            sourceFields.ToDictionary(field => field.FieldId, field => field.DataType));
    }

    public static bool IsRowsSource(CtrlDataSource source, string calculationTypeCode) =>
        string.Equals(source.OutputType, MetricConstants.OutputTypeRows, StringComparison.OrdinalIgnoreCase)
        && calculationTypeCode != MetricConstants.CalculationDirect;

    private static bool IsOwnDateField(List<SourceField> fields, int? fieldId)
    {
        if (fieldId is null)
        {
            return true;
        }

        var match = fields.FirstOrDefault(field => field.FieldId == fieldId);
        return match is not null && MetricDraftShapeValidator.IsDateType(match.DataType);
    }
}

public sealed record SourceField(int FieldId, string DataType);
public sealed record MetricCanonicalValues(
    CtrlCalculationType CalculationType,
    string CalculationTypeCode,
    // DASHBOARD / מספר הימים כמחרוזת ("30") — null כשנבחר טווח תאריכים
    string? DateRangeType,
    // CTRL_CalculationDays.Id — null ל-DASHBOARD ולערך היסטורי שאין לו שורה
    int? CalculationDayId,
    // CTRL_Metrics.DateFieldID — עמודת התאריך של הנתון; null = ברירת המחדל של המקור
    int? DateFieldId,
    string? IconCode,
    CtrlDataSource Source,
    IReadOnlyDictionary<int, string> FieldDataTypes)
{
    public int CalculationTypeId => CalculationType.ID;
    public bool IsRows => MetricDraftCheck.IsRowsSource(Source, CalculationTypeCode);
}

public class MetricDraftShapeValidator : AbstractValidator<MetricDraftDto>
{

    public MetricDraftShapeValidator(string? calculationType = null, CtrlDataSource? source = null)
    {
        var isSum = string.Equals(
            calculationType,
            MetricConstants.CalculationSum,
            StringComparison.OrdinalIgnoreCase);

        var isDirect = string.Equals(
            calculationType,
            MetricConstants.CalculationDirect,
            StringComparison.OrdinalIgnoreCase);

        var isScalarOnly = source is not null
            && string.Equals(source.OutputType, MetricConstants.OutputTypeScalar, StringComparison.OrdinalIgnoreCase);

        RuleFor(x => x.Name)
            .NotEmpty().WithMessage("יש להזין שם לנתון.")
            .MaximumLength(MetricConstants.MetricNameMaxLength);

        RuleFor(x => x.SourceId)
            .GreaterThan(0).WithMessage("יש לבחור מקור נתונים.");

        RuleFor(x => x.CalculationTypeId)
            .GreaterThan(0)
            .WithMessage("יש לבחור סוג חישוב.");

        RuleFor(x => x.CalculationTypeId)
            .Must(_ => !isScalarOnly || isDirect)
            .WithMessage("מקור שאינו מחזיר שורות מחייב חישוב ישיר (DIRECT).");

        RuleFor(x => x.CalculationTypeId)
            .Must(_ => isScalarOnly || !isDirect)
            .WithMessage("חישוב ישיר (DIRECT) מיועד למקור שמחזיר ערך סופי בלבד.");

        RuleFor(x => x.DateRangeType)
            .Must(value => string.IsNullOrWhiteSpace(value)
                || MetricConstants.IsDashboard(value)
                || MetricConstants.AllowedDateRanges.Contains(value.Trim())
                || MetricConstants.IsPeriodDaysValue(value))
            .WithMessage("תקופת החישוב שנבחרה אינה חוקית.");

        RuleFor(x => x.DateRangeType)
            .Must(value => string.IsNullOrWhiteSpace(value)
                || value.Trim().Length <= MetricConstants.DateRangeNameMaxLength)
            .WithMessage("תקופת החישוב שנבחרה אינה חוקית.");

        RuleFor(x => x.DateFromFieldId)
            .Null()
            .When(x => MetricConstants.TryGetPeriodDays(x.DateRangeType, out _))
            .WithMessage("טווח תאריכים אינו נבחר יחד עם תקופת חישוב.");

        RuleFor(x => x.DateToFieldId)
            .Null()
            .When(x => MetricConstants.TryGetPeriodDays(x.DateRangeType, out _))
            .WithMessage("טווח תאריכים אינו נבחר יחד עם תקופת חישוב.");

        RuleFor(x => x.DateToFieldId)
            .Must((draft, toFieldId) => toFieldId is null
                || draft.DateFromFieldId is null
                || toFieldId != draft.DateFromFieldId)
            .WithMessage("שדה תאריך ההתחלה ושדה תאריך הסיום חייבים להיות שונים.");

        RuleFor(x => x.DateFromFieldId)
            .NotNull()
            .When(x => x.DateToFieldId is not null)
            .WithMessage("בטווח תאריכים יש לבחור שדה תאריך התחלה.");

        RuleFor(x => x.DateToFieldId)
            .NotNull()
            .When(x => x.DateFromFieldId is not null)
            .WithMessage("בטווח תאריכים יש לבחור שדה תאריך סיום.");

        RuleFor(x => x.IconCode).MaximumLength(MetricConstants.IconCodeMaxLength);

        // שדות החישוב והפירוט אינם נוגעים למקור ערך יחיד
        RuleFor(x => x.SumFieldId)
            .Null()
            .When(_ => isScalarOnly)
            .WithMessage("מקור שאינו מחזיר שורות אינו כולל שדה סיכום.");

        RuleFor(x => x.GroupFieldId)
            .Null()
            .When(_ => isScalarOnly)
            .WithMessage("מקור שאינו מחזיר שורות אינו כולל קיבוץ.");

        RuleFor(x => x.DetailFieldIds)
            .Empty()
            .When(_ => isScalarOnly)
            .WithMessage("מקור שאינו מחזיר שורות אינו כולל שדות פירוט.");

        RuleFor(x => x.SumFieldId)
            .NotNull()
            .When(_ => isSum && !isScalarOnly)
            .WithMessage("בחישוב סכום יש לבחור שדה לסיכום.");

        RuleFor(x => x.SumFieldId)
            .Null()
            .When(_ => !isSum)
            .WithMessage("שדה הסיכום רלוונטי לחישוב סכום בלבד.");

        RuleFor(x => x.GroupFieldId)
            .Null()
            .When(_ => isDirect && !isScalarOnly)
            .WithMessage("בחישוב ישיר אין קיבוץ.");

        RuleFor(x => x.DetailFieldIds)
            .NotEmpty()
            .When(_ => !isScalarOnly)
            .WithMessage("יש לבחור לפחות שדה אחד להצגה בפירוט.");
    }


    public static bool IsDateType(string? dataType)
    {
        var normalized = (dataType ?? string.Empty).Trim();
        return normalized.Contains("date", StringComparison.OrdinalIgnoreCase)
            || normalized.Contains("time", StringComparison.OrdinalIgnoreCase)
            || normalized.Contains("תאריך", StringComparison.Ordinal);
    }
}
