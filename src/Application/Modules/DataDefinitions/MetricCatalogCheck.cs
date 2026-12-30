using System.Globalization;
using InstaDataApp.Application.Common.Exceptions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Domain.Entities;

using ValidationException = InstaDataApp.Application.Common.Exceptions.ValidationException;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public static class MetricCatalogCheck
{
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
        int? requestedId,
        CancellationToken cancellationToken)
    {
        if (requestedId is null)
        {
            return ResolvedDateRange.None;
        }

        var match = await context.CalculationDays
            .AsNoTracking()
            .Where(period => period.Id == requestedId.Value)
            .Select(period => new ResolvedDateRange(period.Id, period.Value))
            .FirstOrDefaultAsync(cancellationToken);

        return match
            ?? throw Fail(nameof(MetricDraftDto.CalculationDayId), "תקופת החישוב שנבחרה אינה מוכרת.");
    }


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
}

public sealed record ResolvedDateRange(int? CalculationDayId, int? PeriodDays)
{
    public static readonly ResolvedDateRange None = new(null, null);

    public bool HasExplicitRangeFields => CalculationDayId is null;
}

public static class MetricDraftCheck
{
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
            context, draft.CalculationDayId, cancellationToken);

        var isProcedureSource = string.Equals(
            source.SourceType, MetricConstants.SourceTypeProcedure, StringComparison.OrdinalIgnoreCase);

        var iconCode = string.IsNullOrWhiteSpace(draft.IconCode)
            ? null
            : await MetricCatalogCheck.ResolveIconCodeAsync(context, draft.IconCode, cancellationToken);

        var sourceFields = await context.CtrlDataSourceFields
            .AsNoTracking()
            .Where(f => f.SourceID == draft.SourceId && f.IsActive)
            .Select(f => new SourceField(
                f.FieldID, f.DataType, f.IsSummable, f.IsGroupable, f.IsFilterable, f.IsNullable, f.IsVisible))
            .ToListAsync(cancellationToken);

        var sourceFieldIds = sourceFields.Select(field => field.FieldId).ToHashSet();

        var sourceFieldsById = sourceFields.ToDictionary(field => field.FieldId);

        var failures = new List<FluentValidation.Results.ValidationFailure>();

        if (calculationTypeCode == MetricConstants.CalculationSum
            && draft.SumFieldId is { } sumFieldId
            && !sourceFieldIds.Contains(sumFieldId))
        {
            failures.Add(new(nameof(MetricDraftDto.SumFieldId), "שדה הסיכום אינו שייך למקור שנבחר."));
        }

        if (calculationTypeCode == MetricConstants.CalculationSum
            && draft.SumFieldId is { } summableFieldId
            && sourceFieldIds.Contains(summableFieldId)
            && !sourceFieldsById[summableFieldId].IsSummable)
        {
            failures.Add(new(nameof(MetricDraftDto.SumFieldId), "שדה הסיכום שנבחר אינו מורשה לסכימה."));
        }

        if (calculationTypeCode == MetricConstants.CalculationSum
            && draft.SumFieldId is { } numericFieldId
            && sourceFieldIds.Contains(numericFieldId)
            && !MetricDraftShapeValidator.IsNumericType(sourceFieldsById[numericFieldId].DataType))
        {
            failures.Add(new(nameof(MetricDraftDto.SumFieldId), "שדה הסיכום שנבחר אינו מספרי."));
        }

        var hasExplicitRange = draft.DateFromFieldId is not null || draft.DateToFieldId is not null;

        var dateFieldId = hasExplicitRange
            ? draft.DateFromFieldId
            : draft.DateFieldId;

        var fromFieldId = hasExplicitRange ? draft.DateFromFieldId : null;
        var toFieldId = hasExplicitRange ? draft.DateToFieldId : null;

        if (!IsOwnDateField(sourceFields, dateFieldId)
            || !IsOwnDateField(sourceFields, fromFieldId)
            || !IsOwnDateField(sourceFields, toFieldId))
        {
            failures.Add(new(nameof(MetricDraftDto.DateFieldId), "עמודת התאריך אינה שדה תאריך של המקור שנבחר."));
        }

        if (!isProcedureSource && dateRange.CalculationDayId is null && dateFieldId is null)
        {
            failures.Add(new(
                nameof(MetricDraftDto.CalculationDayId),
                "יש לבחור תקופת חישוב, או שדה תאריך לטווח."));
        }

        if (hasExplicitRange && (draft.DateFromFieldId is null || draft.DateToFieldId is null))
        {
            failures.Add(new(
                nameof(MetricDraftDto.DateFromFieldId),
                "בטווח תאריכים יש למלא את שני קצוות הטווח יחד."));
        }

        DateTime? rangeFromValue = null;
        DateTime? rangeToValue = null;

        if (hasExplicitRange)
        {
            if (!TryParseRangeDate(draft.DateFromValue, out var parsedFrom)
                || !TryParseRangeDate(draft.DateToValue, out var parsedTo))
            {
                failures.Add(new(
                    nameof(MetricDraftDto.DateFromValue),
                    "יש לבחור תאריך התחלה ותאריך סיום לטווח."));
            }
            else if (parsedFrom > parsedTo)
            {
                rangeFromValue = parsedTo;
                rangeToValue = parsedFrom;
            }
            else
            {
                rangeFromValue = parsedFrom;
                rangeToValue = parsedTo;
            }
        }

        if (hasExplicitRange && dateRange.CalculationDayId is not null)
        {
            failures.Add(new(
                nameof(MetricDraftDto.CalculationDayId),
                "אין לשלב תקופת חישוב עם טווח תאריכים מפורש."));
        }

        if (IsRowsSource(source, calculationTypeCode))
        {
            if (draft.GroupFieldId is { } groupFieldId && !sourceFieldIds.Contains(groupFieldId))
            {
                failures.Add(new(nameof(MetricDraftDto.GroupFieldId), "שדה הקיבוץ אינו שייך למקור שנבחר."));
            }

            if (draft.GroupFieldId is { } groupableFieldId
                && sourceFieldIds.Contains(groupableFieldId)
                && !sourceFieldsById[groupableFieldId].IsGroupable)
            {
                failures.Add(new(nameof(MetricDraftDto.GroupFieldId), "שדה הקיבוץ שנבחר אינו מורשה לקיבוץ."));
            }

            if (draft.DetailFieldIds.Any(fieldId => !sourceFieldIds.Contains(fieldId)))
            {
                failures.Add(new(nameof(MetricDraftDto.DetailFieldIds), "אחד משדות הפירוט אינו שייך למקור שנבחר."));
            }

            if (draft.DetailFieldIds.Any(fieldId =>
                sourceFieldsById.TryGetValue(fieldId, out var detailField) && !detailField.IsVisible))
            {
                failures.Add(new(nameof(MetricDraftDto.DetailFieldIds), "אחד משדות הפירוט אינו מורשה להצגה."));
            }
        }

        if (failures.Count > 0)
        {
            throw new ValidationException(failures);
        }

        return new MetricCanonicalValues(
            calculationType,
            calculationTypeCode,
            dateRange.CalculationDayId,
            dateFieldId,
            fromFieldId,
            toFieldId,
            rangeFromValue,
            rangeToValue,
            iconCode,
            source,
            sourceFields.ToDictionary(field => field.FieldId, field => field.DataType));
    }

    private static bool TryParseRangeDate(string? raw, out DateTime parsed)
    {
        parsed = default;

        if (string.IsNullOrWhiteSpace(raw))
        {
            return false;
        }

        return DateTime.TryParseExact(
            raw.Trim(),
            new[] { "yyyy-MM-dd", "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-dd HH:mm:ss" },
            CultureInfo.InvariantCulture,
            DateTimeStyles.None,
            out parsed);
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

public sealed record SourceField(
    int FieldId,
    string DataType,
    bool IsSummable,
    bool IsGroupable,
    bool IsFilterable,
    bool? IsNullable,
    bool IsVisible);
public sealed record MetricCanonicalValues(
    CtrlCalculationType CalculationType,
    string CalculationTypeCode,
    int? CalculationDayId,
    int? DateFieldId,
    int? DateFromFieldId,
    int? DateToFieldId,
    DateTime? DateFromValue,
    DateTime? DateToValue,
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

        RuleFor(x => x.DateFromFieldId)
            .Must((draft, fromFieldId) => draft.DateFieldId is null || fromFieldId is null
                || fromFieldId == draft.DateFieldId)
            .WithMessage("עמודת הטווח חייבת להיות עמודת התאריך של הנתון.");

        RuleFor(x => x.DateToFieldId)
            .Must((draft, toFieldId) => draft.DateFieldId is null || toFieldId is null
                || toFieldId == draft.DateFieldId)
            .WithMessage("עמודת הטווח חייבת להיות עמודת התאריך של הנתון.");

        RuleFor(x => x.DateToFieldId)
            .Must((draft, toFieldId) => (toFieldId is null) == (draft.DateFromFieldId is null))
            .WithMessage("בטווח תאריכים יש למלא את שני קצוות הטווח יחד.");

        RuleFor(x => x.IconCode).MaximumLength(MetricConstants.IconCodeMaxLength);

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

    private static readonly string[] NumericTypes =
        ["int", "bigint", "smallint", "tinyint", "decimal", "numeric", "money", "smallmoney", "float", "real"];

    public static bool IsNumericType(string? dataType) =>
        NumericTypes.Contains((dataType ?? string.Empty).Trim(), StringComparer.OrdinalIgnoreCase);
}
