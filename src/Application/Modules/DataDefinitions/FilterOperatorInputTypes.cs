using System.Data.Common;
using InstaDataApp.Application.Common.Interfaces;
using Microsoft.EntityFrameworkCore;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public static class FilterOperatorInputTypes
{
    public static async Task<Dictionary<string, List<string>>> LoadAsync(
        IApplicationDbContext context,
        CancellationToken cancellationToken)
    {
        List<OperatorInputTypeRow> rows;

        try
        {
            rows = await context.FilterOperatorInputTypes.AsNoTracking()
                .Select(row => new OperatorInputTypeRow(row.OperatorID, row.InputType))
                .ToListAsync(cancellationToken);
        }
        catch (DbException)
        {
            return new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        }

        if (rows.Count == 0)
        {
            return new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
        }

        var codesById = await context.FilterOperators.AsNoTracking()
            .Select(op => new { op.ID, op.Nome })
            .ToDictionaryAsync(op => op.ID, op => op.Nome, cancellationToken);

        return rows
            .Where(row => codesById.ContainsKey(row.OperatorID))
            .GroupBy(row => codesById[row.OperatorID], StringComparer.OrdinalIgnoreCase)
            .ToDictionary(
                group => group.Key,
                group => group
                    .Select(row => (row.InputType ?? string.Empty).Trim().ToUpperInvariant())
                    .Where(type => type.Length > 0)
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList(),
                StringComparer.OrdinalIgnoreCase);
    }

    private sealed record OperatorInputTypeRow(int OperatorID, string? InputType);
}
