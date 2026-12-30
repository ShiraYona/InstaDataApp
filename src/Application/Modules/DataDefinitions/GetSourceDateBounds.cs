using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Text.RegularExpressions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.Metrics.Queries;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public record SourceDateBoundsDto
{
    public string? MinDate { get; init; }

    public string? MaxDate { get; init; }
}

public record GetSourceDateBoundsQuery(int SourceId, int? FieldId) : IRequest<SourceDateBoundsDto?>;

public class GetSourceDateBoundsQueryHandler : IRequestHandler<GetSourceDateBoundsQuery, SourceDateBoundsDto?>
{
    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);

    private readonly IApplicationDbContext _context;

    public GetSourceDateBoundsQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<SourceDateBoundsDto?> Handle(
        GetSourceDateBoundsQuery request, CancellationToken cancellationToken)
    {
        var source = await _context.CtrlDataSources.AsNoTracking()
            .FirstOrDefaultAsync(s => s.SourceID == request.SourceId, cancellationToken);

        if (source is null || !Safe.IsMatch(source.ObjectName))
        {
            return null;
        }

        if (ProcedureSource.IsProcedure(source))
        {
            return null;
        }

        var fieldId = request.FieldId ?? source.DateFieldID;
        if (fieldId is null)
        {
            return null;
        }

        var column = await _context.CtrlDataSourceFields.AsNoTracking()
            .Where(f => f.SourceID == source.SourceID && f.FieldID == fieldId)
            .Select(f => f.FieldName)
            .FirstOrDefaultAsync(cancellationToken);

        if (column is null || !Safe.IsMatch(column))
        {
            return null;
        }

        var connection = _context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        var actual = await SourceColumns.OfAsync(connection, source, cancellationToken);
        if (!SourceColumns.IsDateColumn(actual, column))
        {
            return null;
        }

        var schema = source.SchemaName is { Length: > 0 } schemaName ? schemaName : "dbo";
        var fullName = $"[{schema}].[{source.ObjectName}]";

        var (min, max) = await ReadBoundsAsync(connection, fullName, column, cancellationToken);
        if (min is null || max is null)
        {
            return new SourceDateBoundsDto();
        }

        return new SourceDateBoundsDto
        {
            MinDate = min.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            MaxDate = max.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
        };
    }

    private static async Task<(DateTime? Min, DateTime? Max)> ReadBoundsAsync(
        DbConnection connection, string fullName, string column, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandType = CommandType.Text;
        command.CommandTimeout = 30;
        command.CommandText = $"SELECT MIN([{column}]), MAX([{column}]) FROM {fullName}";

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken))
        {
            return (null, null);
        }

        return (
            reader.IsDBNull(0) ? null : reader.GetDateTime(0),
            reader.IsDBNull(1) ? null : reader.GetDateTime(1));
    }
}
