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

    public GetSourceApprovalCatalogQueryHandler(IApplicationDbContext context)
    {
        _context = context;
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

        if (includeTables)
        {
            dbObjects.AddRange(await ReadObjectsAsync(connection, TablesQuery, "TABLE", cancellationToken));
        }

        if (includeProcedures)
        {
            dbObjects.AddRange(await ReadObjectsAsync(connection, ProceduresQuery, "PROCEDURE", cancellationToken));
        }

        // מצב האישור הוא כללי — נקבע לפי קיום רשומה ב-DB מכל משתמש, ולא לפי המשתמש המחובר.
        // "אושר על ידי" מציג את המאשר הראשון (המוקדם ביותר) ואינו מתחלף עם אישורים נוספים.
        var approvals = await _context.CtrlApprovalSources.AsNoTracking()
            .Select(a => new { a.ApprovalSourceID, a.SourceName, a.SourceType, a.CreatedDate, a.UserName })
            .ToListAsync(cancellationToken);
        var approvedByKey = approvals
            .GroupBy(a => (a.SourceName.ToUpperInvariant(), a.SourceType.ToUpperInvariant()))
            .ToDictionary(
                g => g.Key,
                g => g.OrderBy(a => a.CreatedDate).ThenBy(a => a.ApprovalSourceID).First());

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
