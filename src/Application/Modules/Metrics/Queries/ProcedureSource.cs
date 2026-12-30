using System.Data;
using System.Data.Common;
using System.Text;
using System.Text.RegularExpressions;
using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DataDefinitions;
using InstaDataApp.Domain.Entities;

namespace InstaDataApp.Application.Modules.Metrics.Queries;

public static class ProcedureSource
{
    public const string TempTable = "#src";

    private static readonly Regex Safe = new("^[A-Za-z_][A-Za-z0-9_$#]*$", RegexOptions.Compiled);

    public static bool IsProcedure(CtrlDataSource source) =>
        string.Equals(source.SourceType, MetricConstants.SourceTypeProcedure, StringComparison.OrdinalIgnoreCase);

    public static bool IsScalar(CtrlDataSource source) =>
        string.Equals(source.OutputType, MetricConstants.OutputTypeScalar, StringComparison.OrdinalIgnoreCase);

    public static string FullName(CtrlDataSource source)
    {
        var schema = string.IsNullOrWhiteSpace(source.SchemaName) ? "dbo" : source.SchemaName;
        return Safe.IsMatch(schema) && Safe.IsMatch(source.ObjectName)
            ? $"[{schema}].[{source.ObjectName}]"
            : $"[{source.ObjectName}]";
    }

    public static async Task<List<CtrlDataSourceParameter>> LoadParametersAsync(
        IApplicationDbContext context, int sourceId, CancellationToken ct)
    {
        var parameters = await context.CtrlDataSourceParameters.AsNoTracking()
            .Where(parameter => parameter.SourceID == sourceId)
            .OrderBy(parameter => parameter.DisplayOrder)
            .ToListAsync(ct);

        return parameters;
    }

    public static async Task<List<CtrlDataSourceField>> LoadOutputFieldsAsync(
        IApplicationDbContext context, int sourceId, CancellationToken ct)
    {
        var fields = await context.CtrlDataSourceFields.AsNoTracking()
            .Where(field => field.SourceID == sourceId && field.IsActive)
            .OrderBy(field => field.DisplayOrder)
            .ToListAsync(ct);

        return fields;
    }

    public static string BuildInvocation(
        CtrlDataSource source,
        IReadOnlyList<ProcedureParameterBinding> bindings,
        Dictionary<string, object?> parameters)
    {
        var builder = new StringBuilder("EXEC ");
        builder.Append(FullName(source));

        var index = 0;
        foreach (var binding in bindings)
        {
            var name = $"@pp{index++}";
            parameters[name] = binding.Value;
            builder.Append(index == 1 ? " " : ", ");
            builder.Append(binding.ParameterName);
            builder.Append(" = ");
            builder.Append(name);
        }

        builder.Append(';');
        return builder.ToString();
    }

    public static string BuildTempTable(IReadOnlyList<CtrlDataSourceField> outputFields)
    {
        if (outputFields.Count == 0)
        {
            return string.Empty;
        }

        var columns = outputFields.Select(field => $"[{field.FieldName}] {SqlType(field.DataType)}");
        return $"CREATE TABLE {TempTable} ({string.Join(", ", columns)});";
    }

    public static string SqlType(string? dataType)
    {
        var normalized = (dataType ?? string.Empty).Trim().ToLowerInvariant();

        if (normalized.Contains("date", StringComparison.Ordinal) || normalized.Contains("time", StringComparison.Ordinal))
        {
            return normalized.StartsWith("datetime2", StringComparison.Ordinal) ? "datetime2" : "datetime";
        }

        if (normalized.Contains("int", StringComparison.Ordinal))
        {
            return "bigint";
        }

        if (normalized.Contains("decimal", StringComparison.Ordinal)
            || normalized.Contains("numeric", StringComparison.Ordinal)
            || normalized.Contains("money", StringComparison.Ordinal)
            || normalized.Contains("float", StringComparison.Ordinal)
            || normalized.Contains("real", StringComparison.Ordinal))
        {
            return "decimal(38,4)";
        }

        if (normalized.Contains("bit", StringComparison.Ordinal) || normalized.Contains("bool", StringComparison.Ordinal))
        {
            return "bit";
        }

        return "nvarchar(400)";
    }

    public static async Task<DbCommand> CreateCommandAsync(
        DbConnection connection,
        CtrlDataSource source,
        IApplicationDbContext context,
        DateOnly? fromDate,
        DateOnly? toDate,
        string select,
        CancellationToken ct)
    {
        var command = connection.CreateCommand();
        command.CommandType = CommandType.Text;
        command.CommandTimeout = 60;

        var parameters = new Dictionary<string, object?>(StringComparer.Ordinal);

        if (!IsProcedure(source))
        {
            command.CommandText = select.Replace("{src}", FullName(source), StringComparison.Ordinal);
            return command;
        }

        var bindings = ProcedureParameters.Resolve(
            await LoadParametersAsync(context, source.SourceID, ct), fromDate, toDate);
        var outputFields = await LoadOutputFieldsAsync(context, source.SourceID, ct);

        var builder = new StringBuilder();
        var tempTable = BuildTempTable(outputFields);

        if (tempTable.Length > 0)
        {
            builder.Append(tempTable).Append(' ');
            builder.Append($"INSERT INTO {TempTable} ");
        }

        builder.Append(BuildInvocation(source, bindings, parameters));
        builder.Append(' ');
        builder.Append(select.Replace("{src}", TempTable, StringComparison.Ordinal));

        command.CommandText = builder.ToString();

        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value ?? DBNull.Value;
            command.Parameters.Add(parameter);
        }

        return command;
    }

    public static async Task<object?> ScalarAsync(
        DbConnection connection,
        CtrlDataSource source,
        IApplicationDbContext context,
        DateOnly? fromDate,
        DateOnly? toDate,
        string select,
        CancellationToken ct)
    {
        await using var command = await CreateCommandAsync(
            connection, source, context, fromDate, toDate, select, ct);

        return await command.ExecuteScalarAsync(ct);
    }
}
