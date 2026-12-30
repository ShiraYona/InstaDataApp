using System.Data;
using System.Data.Common;
using System.Text.RegularExpressions;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.Metrics.Queries;


public static class ExplicitDateRangeResolver
{
    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);


    public static async Task<(DateOnly From, DateOnly To)?> ResolveAsync(
        DbConnection connection,
        CtrlDataSource source,
        string? dateFieldName,
        Func<string?, bool> isDateColumn,
        CancellationToken ct)
    {
        var bounds = await BoundsAsync(connection, source, dateFieldName, isDateColumn, ct);

        if (bounds is null)
        {
            return null;
        }

        var from = ToDateOnly(bounds.Value.Min);
        var to = ToDateOnly(bounds.Value.Max);

        return from is null || to is null ? null : (from.Value, to.Value);
    }

    public static async Task<(object Min, object Max)?> BoundsAsync(
        DbConnection connection,
        CtrlDataSource source,
        string? dateFieldName,
        Func<string?, bool> isDateColumn,
        CancellationToken ct)
    {
        if (ProcedureSource.IsProcedure(source))
        {
            return null;
        }

        if (string.IsNullOrWhiteSpace(dateFieldName) || !Safe.IsMatch(dateFieldName))
        {
            return null;
        }

        if (!isDateColumn(dateFieldName))
        {
            return null;
        }

        var fullName = source.SchemaName is { Length: > 0 } schema
            ? $"[{schema}].[{source.ObjectName}]"
            : $"[{source.ObjectName}]";

        await using var cmd = connection.CreateCommand();
        cmd.CommandType = CommandType.Text;
        cmd.CommandTimeout = 30;
        cmd.CommandText = $"SELECT MIN([{dateFieldName}]) AS MinDate, MAX([{dateFieldName}]) AS MaxDate FROM {fullName}";

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct))
        {
            return null;
        }

        if (reader.IsDBNull(0) || reader.IsDBNull(1))
        {
            return null;
        }

        return (reader.GetValue(0), reader.GetValue(1));
    }

    private static DateOnly? ToDateOnly(object value) => value switch
    {
        DateTime dateTime => DateOnly.FromDateTime(dateTime),
        DateOnly dateOnly => dateOnly,
        DateTimeOffset offset => DateOnly.FromDateTime(offset.DateTime),
        _ => null
    };
}