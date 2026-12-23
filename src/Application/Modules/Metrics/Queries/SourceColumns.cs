using System.Data;
using System.Data.Common;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.Metrics.Queries;

public static class SourceColumns
{
    private static readonly Dictionary<string, Dictionary<string, string>> Cache = new();

    public static async Task<Dictionary<string, string>> OfAsync(
        DbConnection conn, CtrlDataSource source, CancellationToken ct)
    {
        var schema = source.SchemaName is { Length: > 0 } value ? value : "dbo";
        var full = $"{schema}.{source.ObjectName}";
        if (Cache.TryGetValue(full, out var cached)) return cached;

        if (ProcedureSource.IsProcedure(source))
        {
            var catalog = await CatalogColumnsAsync(conn, source, ct);
            Cache[full] = catalog;
            return catalog;
        }

        await using var cmd = conn.CreateCommand();
        cmd.CommandType = CommandType.Text;
        cmd.CommandTimeout = 30;
        cmd.CommandText =
            "SELECT COLUMN_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS " +
            "WHERE TABLE_SCHEMA = @s AND TABLE_NAME = @t";
        AddParam(cmd, "@s", schema);
        AddParam(cmd, "@t", source.ObjectName);

        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            map[reader.GetString(0)] = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
        }

        Cache[full] = map;
        return map;
    }

    private static async Task<Dictionary<string, string>> CatalogColumnsAsync(
        DbConnection conn, CtrlDataSource source, CancellationToken ct)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandType = CommandType.Text;
        cmd.CommandTimeout = 30;
        cmd.CommandText =
            "SELECT FieldName, DataType FROM CTRL_DataSourceFields " +
            "WHERE SourceID = @sid AND IsActive = 1";
        AddParam(cmd, "@sid", source.SourceID);

        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            map[reader.GetString(0)] = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
        }

        return map;
    }

    public static bool IsDateColumn(Dictionary<string, string> actual, string? column)
    {
        if (string.IsNullOrWhiteSpace(column)) return false;
        if (!actual.TryGetValue(column, out var type)) return false;
        return type.Equals("date", StringComparison.OrdinalIgnoreCase)
            || type.Equals("datetime", StringComparison.OrdinalIgnoreCase)
            || type.Equals("datetime2", StringComparison.OrdinalIgnoreCase)
            || type.Equals("smalldatetime", StringComparison.OrdinalIgnoreCase)
            || type.Equals("datetimeoffset", StringComparison.OrdinalIgnoreCase);
    }

    private static void AddParam(DbCommand cmd, string name, object? value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value ?? DBNull.Value;
        cmd.Parameters.Add(p);
    }
}
