using InstaDataApp.Application.Common.Exceptions;
using InstaDataApp.Application.Common.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataCatalog.Queries;

public record DataSourceFieldDetailDto(
    int FieldId,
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

public record DataSourceParameterDto(
    string ParameterName,
    string ParameterType,
    bool IsRequired,
    string? ParameterValue,
    int DisplayOrder);

/// <summary>הגדרה מלאה של מקור מידע — לצפייה ולעריכה</summary>
public record DataSourceDetailsDto(
    int SourceId,
    string SourceName,
    string SourceType,
    string SchemaName,
    string ObjectName,
    string OutputType,
    bool IsActive,
    DateTime CreatedDate,
    DateTime? UpdatedDate,
    string? ApprovedBy,
    DateTime? ApprovedDate,
    List<DataSourceFieldDetailDto> Fields,
    List<DataSourceParameterDto> Parameters);

public record GetDataSourceDetailsQuery(int SourceId) : IRequest<DataSourceDetailsDto>;

public class GetDataSourceDetailsQueryHandler
    : IRequestHandler<GetDataSourceDetailsQuery, DataSourceDetailsDto>
{
    private readonly IApplicationDbContext _context;

    public GetDataSourceDetailsQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<DataSourceDetailsDto> Handle(
        GetDataSourceDetailsQuery request, CancellationToken cancellationToken)
    {
        var source = await _context.CtrlDataSources.AsNoTracking()
                         .FirstOrDefaultAsync(s => s.SourceID == request.SourceId, cancellationToken)
                     ?? throw new NotFoundException(nameof(Domain.Entities.CtrlDataSource), request.SourceId.ToString());

        // שם האובייקט הפיזי — SourceName הוא שם התצוגה ולכן אינו משמש לזיהוי האישור
        var objectName = source.ObjectName.Trim().ToUpper();
        var sourceType = source.SourceType.Trim().ToUpper();

        var fields = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == source.SourceID)
            .OrderBy(f => f.DisplayOrder).ThenBy(f => f.FieldID)
            .Select(f => new DataSourceFieldDetailDto(
                f.FieldID, f.FieldName, f.DisplayName, f.DataType,
                f.IsActive, f.IsVisible, f.IsFilterable, f.IsGroupable, f.IsSummable,
                f.IsNullable, f.FilterInputType, f.ValueSource, f.DisplayOrder))
            .ToListAsync(cancellationToken);

        var parameters = await _context.CtrlDataSourceParameters.AsNoTracking()
            .Where(p => p.SourceID == source.SourceID)
            .OrderBy(p => p.DisplayOrder).ThenBy(p => p.ParameterID)
            .Select(p => new DataSourceParameterDto(
                p.ParameterName, p.ParameterType, p.IsRequired, p.ParameterValue, p.DisplayOrder))
            .ToListAsync(cancellationToken);

        // האישור מזוהה לפי שם האובייקט הפיזי במסד (השוואה בצד הלקוח — כמו בשאר השאילתות)
        var approval = (await _context.CtrlApprovalSources.AsNoTracking()
                .Select(a => new { a.ApprovalSourceID, a.SourceName, a.SourceType, a.UserName, a.CreatedDate })
                .ToListAsync(cancellationToken))
            .Where(a => a.SourceName.Trim().ToUpperInvariant() == objectName
                        && a.SourceType.Trim().ToUpperInvariant() == sourceType)
            .OrderBy(a => a.CreatedDate).ThenBy(a => a.ApprovalSourceID)
            .FirstOrDefault();

        return new DataSourceDetailsDto(
            source.SourceID,
            source.SourceName,
            source.SourceType,
            string.IsNullOrWhiteSpace(source.SchemaName) ? "dbo" : source.SchemaName.Trim(),
            source.ObjectName,
            source.OutputType,
            source.IsActive,
            source.CreatedDate,
            source.UpdatedDate,
            approval?.UserName,
            approval?.CreatedDate,
            fields,
            parameters);
    }
}
