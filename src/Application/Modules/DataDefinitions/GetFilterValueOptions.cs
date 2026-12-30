using System.Data;
using System.Text.RegularExpressions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.Metrics.Queries;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public record GetFilterValueOptionsQuery(int FieldId) : IRequest<List<FilterValueOptionDto>>;

public class GetFilterValueOptionsQueryHandler
    : IRequestHandler<GetFilterValueOptionsQuery, List<FilterValueOptionDto>>
{
    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);

    private const int MaxOptions = 500;
    private readonly IApplicationDbContext _context;
    public GetFilterValueOptionsQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<FilterValueOptionDto>> Handle(
        GetFilterValueOptionsQuery request,
        CancellationToken cancellationToken)
    {
        var list = await _context.CtrlFilterValueLists
            .AsNoTracking()
            .FirstOrDefaultAsync(item => item.FieldID == request.FieldId, cancellationToken);

        if (list is null)
        {
            return [];
        }

        if (string.Equals(list.ListSourceType, "FIXED", StringComparison.OrdinalIgnoreCase))
        {
            return await _context.CtrlFilterListValues
                .AsNoTracking()
                .Where(value => value.ListID == list.ListID)
                .OrderBy(value => value.DisplayOrder)
                .ThenBy(value => value.Value)
                .Select(value => new FilterValueOptionDto { Value = value.Value, Label = value.Label })
                .ToListAsync(cancellationToken);
        }

        return await LoadFromCatalogAsync(list, cancellationToken);
    }

    private async Task<List<FilterValueOptionDto>> LoadFromCatalogAsync(
        CtrlFilterValueList list,
        CancellationToken cancellationToken)
    {
        var source = await _context.CtrlDataSources
            .AsNoTracking()
            .FirstOrDefaultAsync(item => item.SourceID == list.CatalogSourceID, cancellationToken);

        if (source is null || ProcedureSource.IsProcedure(source))
        {
            return [];
        }

        var fieldIds = new[] { list.ValueFieldID, list.LabelFieldID }
            .Where(fieldId => fieldId is not null)
            .Select(fieldId => fieldId!.Value)
            .Distinct()
            .ToList();

        var fieldNames = await _context.CtrlDataSourceFields
            .AsNoTracking()
            .Where(field => fieldIds.Contains(field.FieldID))
            .ToDictionaryAsync(field => field.FieldID, field => field.FieldName, cancellationToken);

        var valueColumn = fieldNames.GetValueOrDefault(list.ValueFieldID ?? 0);
        var labelColumn = fieldNames.GetValueOrDefault(list.LabelFieldID ?? 0);

        if (!IsSafeName(valueColumn) || !IsSafeName(labelColumn)
            || (source.SchemaName is { Length: > 0 } schema && !Safe.IsMatch(schema))
            || !Safe.IsMatch(source.ObjectName))
        {
            return [];
        }

        var fullName = source.SchemaName is { Length: > 0 }
            ? $"[{source.SchemaName}].[{source.ObjectName}]"
            : $"[{source.ObjectName}]";

        var connection = _context.Database.GetDbConnection();

        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        await using var command = connection.CreateCommand();
        command.CommandType = CommandType.Text;
        command.CommandTimeout = 30;
        command.CommandText = $"""
            SELECT DISTINCT TOP ({MaxOptions})
                   CONVERT(NVARCHAR(400), [{valueColumn}]) AS FilterValue,
                   CONVERT(NVARCHAR(400), [{labelColumn}]) AS FilterLabel
            FROM {fullName}
            WHERE [{valueColumn}] IS NOT NULL
            ORDER BY FilterLabel, FilterValue
            """;

        var options = new List<FilterValueOptionDto>();

        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var value = reader.IsDBNull(0) ? string.Empty : reader.GetString(0);
            var label = reader.IsDBNull(1) ? value : reader.GetString(1);

            options.Add(new FilterValueOptionDto { Value = value, Label = label });
        }

        return options;
    }

    private static bool IsSafeName(string? name) => !string.IsNullOrWhiteSpace(name) && Safe.IsMatch(name);
}
