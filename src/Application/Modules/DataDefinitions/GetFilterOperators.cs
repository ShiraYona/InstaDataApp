using InstaDataApp.Application.Common.Interfaces;

namespace InstaDataApp.Application.Modules.DataDefinitions;

public class FilterOperatorDto
{
    public string Code { get; init; } = string.Empty;

    public string Label { get; init; } = string.Empty;

    public bool NeedsValue { get; init; }

    public bool IsMultiValue { get; init; }

    public List<string> InputTypes { get; init; } = [];
}

public record GetFilterOperatorsQuery : IRequest<List<FilterOperatorDto>>;

public class GetFilterOperatorsQueryHandler : IRequestHandler<GetFilterOperatorsQuery, List<FilterOperatorDto>>
{
    private readonly IApplicationDbContext _context;

    public GetFilterOperatorsQueryHandler(IApplicationDbContext context) => _context = context;

    public async Task<List<FilterOperatorDto>> Handle(
        GetFilterOperatorsQuery request,
        CancellationToken cancellationToken)
    {
        var operators = await _context.FilterOperators
            .AsNoTracking()
            .Where(op => op.IsActive)
            .OrderBy(op => op.SortOrder)
            .ThenBy(op => op.ID)
            .Select(op => new FilterOperatorDto
            {
                Code = op.Nome,
                Label = op.Name,
                NeedsValue = op.NeedsValue,
                IsMultiValue = op.IsMultiValue
            })
            .ToListAsync(cancellationToken);

        var inputTypesByCode = await FilterOperatorInputTypes.LoadAsync(_context, cancellationToken);

        foreach (var op in operators)
        {
            if (inputTypesByCode.TryGetValue(op.Code, out var types))
            {
                op.InputTypes.AddRange(types);
            }
        }

        return operators;
    }
}
