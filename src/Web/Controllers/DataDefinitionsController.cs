using InstaDataApp.Application.Modules.DataDefinitions;

namespace InstaDataApp.Web.Controllers;

[ApiController]
[Route("api/data-definitions")]
public class DataDefinitionsController : ControllerBase
{
    private readonly ISender _sender;

    public DataDefinitionsController(ISender sender) => _sender = sender;

    [HttpGet("sources")]
    public async Task<ActionResult<List<LookupOptionDto>>> GetSources(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetDataSourcesQuery(), cancellationToken));

    [HttpGet("managed-sources")]
    public async Task<ActionResult<List<ManagedDataSourceDto>>> GetManagedSources(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetManagedDataSourcesQuery(), cancellationToken));

    [HttpGet("sources/{sourceId:int}")]
    public async Task<ActionResult<DataSourceDto>> GetSource(int sourceId, CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetDataSourceByIdQuery(sourceId), cancellationToken));

    [HttpGet("card-icons")]
    public async Task<ActionResult<List<LookupOptionDto>>> GetCardIcons(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetCardIconsQuery(), cancellationToken));

    [HttpGet("calculation-periods")]
    public async Task<ActionResult<List<LookupOptionDto>>> GetCalculationPeriods(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetEditingCalculationPeriodsQuery(), cancellationToken));

    [HttpGet("date-range-types")]
    public async Task<ActionResult<List<LookupOptionDto>>> GetDateRangeTypes(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetDateRangeTypesQuery(), cancellationToken));

    [HttpGet("calculation-types")]
    public async Task<ActionResult<List<LookupOptionDto>>> GetCalculationTypes(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetCalculationTypesQuery(), cancellationToken));

    [HttpGet("filter-operators")]
    public async Task<ActionResult<List<FilterOperatorDto>>> GetFilterOperators(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetFilterOperatorsQuery(), cancellationToken));

    [HttpGet("filter-value-options/{fieldId:int}")]
    public async Task<ActionResult<List<FilterValueOptionDto>>> GetFilterValueOptions(
        int fieldId, [FromQuery] string? search, [FromQuery] int page, CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetFilterValueOptionsQuery(fieldId, search, page), cancellationToken));

    [HttpGet("source-date-bounds/{sourceId:int}")]
    public async Task<ActionResult<SourceDateBoundsDto>> GetSourceDateBounds(
        int sourceId, [FromQuery] int? fieldId, CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetSourceDateBoundsQuery(sourceId, fieldId), cancellationToken));

    [HttpGet("current-date")]
    public async Task<ActionResult<DateTime>> GetCurrentDate(CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetCurrentDateQuery(), cancellationToken));

    [ApiExplorerSettings(IgnoreApi = true)]
    [HttpPost("preview")]
    public async Task<ActionResult<PreviewResultDto>> Preview([FromBody] MetricDraftDto draft, CancellationToken cancellationToken)
        => Ok(await _sender.Send(new GetMetricPreviewQuery(draft), cancellationToken));

    [HttpPost]
    public async Task<ActionResult<int>> Create([FromBody] MetricDraftDto draft, CancellationToken cancellationToken)
        => Ok(await _sender.Send(new CreateMetricCommand(draft), cancellationToken));

}
