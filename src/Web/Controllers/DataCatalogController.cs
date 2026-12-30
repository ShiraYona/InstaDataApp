using InstaDataApp.Application.Modules.DataCatalog.Commands;

using InstaDataApp.Application.Modules.DataCatalog.Queries;
using InstaDataApp.Application.Modules.DataDefinitions;
using InstaDataApp.Domain.Entities;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace InstaDataApp.Web.Controllers;

[ApiController]
[Route("api/[controller]")]
[AllowAnonymous]
public class DataCatalogController : ControllerBase
{
    private readonly ISender _sender;

    public DataCatalogController(ISender sender) => _sender = sender;

    [HttpGet]
    public async Task<ActionResult<List<MetricListItemDto>>> Get(CancellationToken cancellationToken) =>
        Ok(await _sender.Send(new GetMetricsQuery(), cancellationToken));


    /// <summary>עדכון נתון קיים — מעדכן את השורה, לא יוצר חדשה</summary>
    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(
        int id,
        [FromBody] MetricDraftDto draft,
        [FromHeader(Name = "If-Match")] string? rowVersion,
        CancellationToken cancellationToken)
    {
        // If-Match: ערך ה-RowVersion (Base64) שהלקוח שלף — מזהה התנגשות עדכון (409)
        byte[]? version = null;
        if (!string.IsNullOrWhiteSpace(rowVersion))
        {
            try
            {
                version = Convert.FromBase64String(rowVersion.Trim('"'));
            }
            catch (FormatException)
            {
                return BadRequest("If-Match אינו RowVersion תקין.");
            }
        }

        var updated = await _sender.Send(new UpdateMetricCommand(id, draft, version), cancellationToken);
        return updated ? NoContent() : NotFound();
    }

    [HttpPut("{id:int}/active")]
    public async Task<IActionResult> SetActive(
        int id,
        [FromBody] SetMetricActiveRequest body,
        CancellationToken cancellationToken)
    {
        var updated = await _sender.Send(new SetMetricActiveCommand(id, body.IsActive), cancellationToken);
        return updated ? NoContent() : NotFound();
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken cancellationToken)
    {
        var deleted = await _sender.Send(new DeleteMetricCommand(id), cancellationToken);
        return deleted ? NoContent() : NotFound();
    }

    [HttpGet("calculation-days")]
    public async Task<ActionResult<List<CalculationDayDto>>> GetCalculationDays(CancellationToken cancellationToken) =>
        Ok(await _sender.Send(new GetCalculationDaysQuery(), cancellationToken));

    /// <summary>קטלוג מקורות — כל הטבלאות והפרוצדורות שקיימות במסד ומצב האישור שלהן</summary>
    [HttpGet("sources")]
    public async Task<ActionResult<List<SourceApprovalDto>>> GetSourceCatalog(
        [FromQuery] string? sourceType, CancellationToken cancellationToken) =>
        Ok(await _sender.Send(new GetSourceApprovalCatalogQuery(sourceType), cancellationToken));

    /// <summary>אישור / ביטול אישור של אובייקט במסד לפי שמו</summary>
    [HttpPut("sources/approval")]
    public async Task<IActionResult> SetSourceApproval(
        [FromBody] SetSourceApprovalRequest body,
        CancellationToken cancellationToken)
    {
        var updated = await _sender.Send(
            new SetSourceApprovalCommand(body.SourceName, body.SourceType, body.IsApproved), cancellationToken);

        return updated ? NoContent() : BadRequest();
    }

    //ניהול מקורות מידע

    [HttpGet("approved-sources")]
    public async Task<ActionResult<List<ApprovedSourceDto>>> GetApprovedSources(CancellationToken ct) =>
        Ok(await _sender.Send(new GetApprovedSourcesQuery(), ct));

    [HttpGet("approved-sources/fields")]
    public async Task<ActionResult<List<DataSourceFieldDto>>> GetApprovedSourceFields(
        [FromQuery] string schemaName, [FromQuery] string objectName, [FromQuery] string sourceType,
        CancellationToken ct) =>
        Ok(await _sender.Send(new GetSourceFieldsByNameQuery(schemaName, objectName, sourceType), ct));

    [HttpPost("data-sources")]
    public async Task<ActionResult<int>> SaveDataSource(
        [FromBody] SaveDataSourceCommand body, CancellationToken ct) =>
        Ok(await _sender.Send(body, ct));

    /// <summary>הגדרה מלאה של מקור מידע — לצפייה ולעריכה</summary>
    [HttpGet("data-sources/{id:int}")]
    public async Task<ActionResult<DataSourceDetailsDto>> GetDataSourceDetails(
        int id, CancellationToken ct) =>
        Ok(await _sender.Send(new GetDataSourceDetailsQuery(id), ct));
}

public record SetMetricActiveRequest(bool IsActive);

public record SetSourceApprovalRequest(string SourceName, string SourceType, bool IsApproved);

