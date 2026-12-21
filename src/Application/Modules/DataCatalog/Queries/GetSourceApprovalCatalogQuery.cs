using System.Data;
using System.Data.Common;
using InstaDataApp.Application.Common.Interfaces;
using MediatR;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataCatalog.Queries;

/// <summary>שורת קטלוג — אובייקט שקיים במסד (טבלה/פרוצדורה) ומצב האישור שלו.</summary>
public record SourceApprovalDto(
    string SourceName,
    string SourceType,
    string SchemaName,
    bool IsApproved,
    DateTime? ApprovedDate,
    string? ApprovedBy);

/// <summary>
/// שליפת כל הטבלאות והפרוצדורות שקיימות פיזית במסד הנתונים,
/// </summary>
public record GetSourceApprovalCatalogQuery(string? SourceType = null)
    : IRequest<List<SourceApprovalDto>>;

public class GetSourceApprovalCatalogQueryHandler
    : IRequestHandler<GetSourceApprovalCatalogQuery, List<SourceApprovalDto>>
{
    private const string TablesQuery = @"
SELECT s.name AS SchemaName, t.name AS ObjectName
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
WHERE t.is_ms_shipped = 0 AND s.name <> 'sys'
ORDER BY s.name, t.name";

    private const string ProceduresQuery = @"
SELECT s.name AS SchemaName, p.name AS ObjectName
FROM sys.procedures p
JOIN sys.schemas s ON s.schema_id = p.schema_id
WHERE p.is_ms_shipped = 0 AND s.name <> 'sys'
ORDER BY s.name, p.name";

    private readonly IApplicationDbContext _context;
    private readonly IUser _user;

    public GetSourceApprovalCatalogQueryHandler(IApplicationDbContext context, IUser user)
    {
        _context = context;
        _user = user;
    }

    public async Task<List<SourceApprovalDto>> Handle(
        GetSourceApprovalCatalogQuery request, CancellationToken cancellationToken)
    {
        var type = request.SourceType?.Trim().ToUpperInvariant();
        var includeTables = type is null or "TABLE" or "";
        var includeProcedures = type is null or "PROCEDURE" or "";

        var connection = _context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        var dbObjects = new List<(string Schema, string Name, string Type)>();

        // השורות של המשתמש המחובר מסומנות כמאושרות אצלו; שורות של משתמשים אחרים לא מוצגות.
        var currentUser = _user.Id;
        if (includeTables)
        {
            dbObjects.AddRange(await ReadObjectsAsync(connection, TablesQuery, "TABLE", cancellationToken));
        }

        if (includeProcedures)
        {
            dbObjects.AddRange(await ReadObjectsAsync(connection, ProceduresQuery, "PROCEDURE", cancellationToken));
        }

        var approvals = await _context.CtrlApprovalSources.AsNoTracking()
            .Where(a => a.UserName == null || a.UserName == currentUser)
            .Select(a => new { a.SourceName, a.SourceType, a.CreatedDate, a.UserName })
            .ToListAsync(cancellationToken);
        var approvedByKey = approvals
            .GroupBy(a => (a.SourceName.ToUpperInvariant(), a.SourceType.ToUpperInvariant()))
            .ToDictionary(
                g => g.Key,
                g => g.OrderByDescending(a => a.CreatedDate).First());

        return dbObjects
            .Select(o =>
            {
                var isApproved = approvedByKey.TryGetValue(
                    (o.Name.ToUpperInvariant(), o.Type), out var approval);
                return new SourceApprovalDto(
                    o.Name,
                    o.Type,
                    o.Schema,
                    isApproved,
                    approval?.CreatedDate,
                    approval?.UserName);
            })
            .OrderBy(o => o.SourceName, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
    }

    private static async Task<List<(string Schema, string Name, string Type)>> ReadObjectsAsync(
        DbConnection connection, string sql, string type, CancellationToken cancellationToken)
    {
        var result = new List<(string, string, string)>();

        await using var command = connection.CreateCommand();
        command.CommandType = CommandType.Text;
        command.CommandTimeout = 30;
        command.CommandText = sql;

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            result.Add((reader.GetString(0), reader.GetString(1), type));
        }

        return result;
    }
}
