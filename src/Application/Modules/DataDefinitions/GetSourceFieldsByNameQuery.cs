using System.Data;
using System.Data.Common;
using InstaDataApp.Application.Common.Interfaces;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public record GetSourceFieldsByNameQuery(string SchemaName, string ObjectName, string SourceType)
    : IRequest<List<DataSourceFieldDto>>;

public class GetSourceFieldsByNameQueryHandler
    : IRequestHandler<GetSourceFieldsByNameQuery, List<DataSourceFieldDto>>
{
    private const string TableColumnsSql = @"
SELECT COLUMN_NAME, DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = @s AND TABLE_NAME = @t
ORDER BY ORDINAL_POSITION";

    private const string ProcedureColumnsSql = @"
SELECT c.name, c.system_type_name
FROM sys.dm_exec_describe_first_result_set(@full, NULL, 0) AS c
WHERE c.name IS NOT NULL
ORDER BY c.column_ordinal";

    private const string ProcedureParametersSql = @"
SELECT p.name, TYPE_NAME(p.user_type_id)
FROM sys.parameters p
JOIN sys.objects o ON o.object_id = p.object_id
JOIN sys.schemas s ON s.schema_id = o.schema_id
WHERE s.name = @s AND o.name = @t AND p.parameter_id > 0
ORDER BY p.parameter_id";

    private readonly IApplicationDbContext _context;

    public GetSourceFieldsByNameQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<DataSourceFieldDto>> Handle(
        GetSourceFieldsByNameQuery request, CancellationToken cancellationToken)
    {
        var schema = string.IsNullOrWhiteSpace(request.SchemaName) ? "dbo" : request.SchemaName.Trim();
        var objectName = request.ObjectName.Trim();
        var isProcedure = string.Equals(
            request.SourceType, MetricConstants.SourceTypeProcedure, StringComparison.OrdinalIgnoreCase);

        var connection = _context.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        var rows = isProcedure
            ? await ReadAsync(connection, ProcedureColumnsSql,
                [("@full", $"[{schema}].[{objectName}]")], cancellationToken)
            : await ReadAsync(connection, TableColumnsSql,
                [("@s", schema), ("@t", objectName)], cancellationToken);

        if (isProcedure && rows.Count == 0)
        {
            rows = await ReadAsync(connection, ProcedureParametersSql,
                [("@s", schema), ("@t", objectName)], cancellationToken);
        }

        return rows
            .Select((row, index) => new DataSourceFieldDto
            {
                FieldId = 0,                  
                FieldName = row.Name,
                Label = row.Name,
                DataType = row.DataType,
                IsVisible = true,
                IsFilterable = false,
                IsGroupable = false,
                IsSummable = false
            })
            .ToList();
    }

    private static async Task<List<(string Name, string DataType)>> ReadAsync(
        DbConnection connection,
        string sql,
        (string Name, string Value)[] parameters,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandType = CommandType.Text;
        command.CommandTimeout = 30;
        command.CommandText = sql;

        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value;
            command.Parameters.Add(parameter);
        }

        var result = new List<(string, string)>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var name = reader.IsDBNull(0) ? string.Empty : reader.GetString(0);
            var dataType = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
            if (name.Length > 0)
            {
                result.Add((name, dataType));
            }
        }

        return result;
    }
}
