using FluentValidation.Results;
using InstaDataApp.Application.Common.Exceptions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DataDefinitions;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.DataCatalog.Commands;

public record DataSourceFieldInput(
    string FieldName,
    string DisplayName,
    string DataType,
    bool IsActive,
    bool IsVisible,
    bool IsFilterable,
    bool IsGroupable,
    bool IsSummable,
    bool? IsNullable,
    string? FilterInputType,
    string? ValueSource,
    int DisplayOrder);

public record DataSourceParameterInput(
    string ParameterName,
    string ParameterType,
    bool IsRequired,
    string? ParameterValue,
    int DisplayOrder);

public record SaveDataSourceCommand(
    int? SourceId,
    string SourceName,
    string SourceType,
    string SchemaName,
    string ObjectName,
    string OutputType,
    List<DataSourceFieldInput> Fields,
    List<DataSourceParameterInput> Parameters) : IRequest<int>;

public class SaveDataSourceCommandHandler : IRequestHandler<SaveDataSourceCommand, int>
{
    private const int NameMaxLength = 150;
    private const int FieldDisplayNameMaxLength = 150;

    private static readonly string[] NumericTypes =
        ["int", "bigint", "smallint", "tinyint", "decimal", "numeric", "money", "smallmoney", "float", "real"];

    private static readonly string[] FilterInputTypes = ["TEXT", "NUMBER", "DATE", "LIST"];
    private static readonly string[] ValueSources = ["CATALOG", "FIXED"];

    private readonly IApplicationDbContext _context;
    private readonly TimeProvider _timeProvider;

    public SaveDataSourceCommandHandler(IApplicationDbContext context, TimeProvider timeProvider)
    {
        _context = context;
        _timeProvider = timeProvider;
    }

    public async Task<int> Handle(SaveDataSourceCommand request, CancellationToken cancellationToken)
    {
        var sourceType = request.SourceType?.Trim().ToUpperInvariant();
        var outputType = request.OutputType?.Trim().ToUpperInvariant();
        if (sourceType is not (MetricConstants.SourceTypeTable or MetricConstants.SourceTypeProcedure)
            || outputType is not (MetricConstants.OutputTypeRows or MetricConstants.OutputTypeScalar))
        {
            throw Validation("SourceType", "סוג מקור או סוג פלט אינו תקין.");
        }

        // טבלה מחזירה תמיד רשימת נתונים
        if (sourceType == MetricConstants.SourceTypeTable)
        {
            outputType = MetricConstants.OutputTypeRows;
        }

        var name = request.SourceName?.Trim() ?? string.Empty;
        var fields = request.Fields ?? [];
        var parameters = request.Parameters ?? [];

        Validate(name, fields);

        var schemaName = string.IsNullOrWhiteSpace(request.SchemaName) ? "dbo" : request.SchemaName.Trim();
        var objectName = request.ObjectName.Trim();

        CtrlDataSource source;
        if (request.SourceId is { } id)
        {
            source = await _context.CtrlDataSources
                         .FirstOrDefaultAsync(s => s.SourceID == id, cancellationToken)
                     ?? throw new NotFoundException(nameof(CtrlDataSource), id.ToString());
            source.UpdatedDate = IsraelDate.Now(_timeProvider);
        }
        else
        {
            // כל טבלה / פרוצדורה ניתנת להגדרה פעם אחת בלבד
            var alreadyConfigured = await _context.CtrlDataSources
                .AnyAsync(s => s.IsActive
                               && s.SourceType == sourceType
                               && s.ObjectName == objectName, cancellationToken);
            if (alreadyConfigured)
            {
                throw Validation("ObjectName", "מקור זה כבר הוגדר. יש לערוך את ההגדרה הקיימת.");
            }

            source = new CtrlDataSource { CreatedDate = IsraelDate.Now(_timeProvider) };
            _context.CtrlDataSources.Add(source);
        }

        source.SourceName = name;
        source.SourceType = sourceType;
        source.SchemaName = schemaName;
        source.ObjectName = objectName;
        source.OutputType = outputType;
        source.IsActive = true;

        // צריך SourceID לפני הוספת השדות והפרמטרים
        await _context.SaveChangesAsync(cancellationToken);

        ReplaceFields(source.SourceID, fields);
        ReplaceParameters(source.SourceID, parameters);

        await _context.SaveChangesAsync(cancellationToken);
        return source.SourceID;
    }

    private void Validate(string name, List<DataSourceFieldInput> fields)
    {
        if (name.Length == 0)
        { throw Validation("SourceName", "יש להזין שם לתצוגה."); }

        if (name.Length > NameMaxLength)
        { throw Validation("SourceName", $"השם ארוך מדי — עד {NameMaxLength} תווים.");}

        var active = fields.Where(f => f.IsActive).ToList();
        if (active.Count == 0)
        { throw Validation("Fields", "יש לבחור לפחות פרט מידע אחד לשימוש.");}

        foreach (var field in active)
        {
            var displayName = field.DisplayName?.Trim() ?? string.Empty;

            if (displayName.Length == 0)
            {
                throw Validation("Fields", $"לשדה {field.FieldName} חסר שם תצוגה.");
            }

            if (displayName.Length > FieldDisplayNameMaxLength)
            {
                throw Validation("Fields", $"שם התצוגה של השדה {field.FieldName} ארוך מדי.");
            }

            // סכימה — רק על שדה מספרי (הטופס לא מציג את האפשרות בכלל בשדות אחרים)
            if (field.IsSummable && !IsNumeric(field.DataType))
            {
                throw Validation("Fields", $"שדה {field.FieldName} אינו מספרי ולכן אינו יכול לשמש לסכימה.");
            }

            if (field.IsFilterable && !FilterInputTypes.Contains(field.FilterInputType))
            {
                throw Validation("Fields", $"יש לבחור סוג קלט לסינון עבור {field.FieldName}.");
            }

            if (field.ValueSource is not null && !ValueSources.Contains(field.ValueSource))
            {
                throw Validation("Fields", $"מקור הערכים של {field.FieldName} אינו תקין.");
            }
        }
    }

    private void ReplaceFields(int sourceId, List<DataSourceFieldInput> fields)
    {
        var existing = _context.CtrlDataSourceFields
            .Where(f => f.SourceID == sourceId)
            .ToList();
        _context.CtrlDataSourceFields.RemoveRange(existing);

        var order = 0;
        foreach (var field in fields)
        {
            var isActive = field.IsActive;

            // שדה שאינו בשימוש אינו נשמר — הוא יוצג שוב בעריכה כ"לא מאושר"
            if (!isActive)
            {
                continue;
            }

            var isFilterable = field.IsFilterable;

            _context.CtrlDataSourceFields.Add(new CtrlDataSourceField
            {
                SourceID = sourceId,
                FieldName = field.FieldName.Trim(),
                DisplayName = string.IsNullOrWhiteSpace(field.DisplayName)
                    ? field.FieldName.Trim()
                    : field.DisplayName.Trim(),
                DataType = field.DataType,
                IsActive = true,
                IsVisible = field.IsVisible,
                IsFilterable = isFilterable,
                IsGroupable = field.IsGroupable,
                IsSummable = field.IsSummable,
                IsNullable = field.IsNullable,
                // סוג קלט ומקור ערכים רלוונטיים רק לשדה שניתן לסנן בו
                FilterInputType = isFilterable ? field.FilterInputType : null,
                ValueSource = isFilterable && field.FilterInputType == "LIST" ? field.ValueSource : null,
                DisplayOrder = field.DisplayOrder > 0 ? field.DisplayOrder : ++order
            });
        }
    }

    private void ReplaceParameters(int sourceId, List<DataSourceParameterInput> parameters)
    {
        var existing = _context.CtrlDataSourceParameters
            .Where(p => p.SourceID == sourceId)
            .ToList();
        _context.CtrlDataSourceParameters.RemoveRange(existing);

        var order = 0;
        foreach (var parameter in parameters)
        {
            _context.CtrlDataSourceParameters.Add(new CtrlDataSourceParameter
            {
                SourceID = sourceId,
                ParameterName = parameter.ParameterName.Trim(),
                ParameterType = parameter.ParameterType.Trim(),
                IsRequired = parameter.IsRequired,
                ParameterValue = string.IsNullOrWhiteSpace(parameter.ParameterValue)
                    ? null
                    : parameter.ParameterValue.Trim(),
                DisplayOrder = parameter.DisplayOrder > 0 ? parameter.DisplayOrder : ++order
            });
        }
    }

    private static bool IsNumeric(string? dataType) =>
        NumericTypes.Contains((dataType ?? string.Empty).Trim(), StringComparer.OrdinalIgnoreCase);

    private static Common.Exceptions.ValidationException Validation(string property, string message) =>
        new([new ValidationFailure(property, message)]);
}
