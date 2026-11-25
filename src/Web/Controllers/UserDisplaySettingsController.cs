using InstaDataApp.Application.Common.Interfaces;
using InstaDataApp.Application.Modules.DisplaySettings;
using InstaDataApp.Application.Modules.UserDisplaySettings;
using InstaDataApp.Application.Modules.UserMetricSettings;
using InstaDataApp.Domain.Entities;
using MediatR;
using Microsoft.AspNetCore.Mvc;

namespace InstaDataApp.Web.Controllers;

/// <summary>הגדרות התצוגה של המשתמש המחובר.</summary>
[ApiController]
[Route("api/user-display-settings")]
public class UserDisplaySettingsController(IMediator mediator, IUser currentUser) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<DisplaySettingsDto>> Get(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        var userId = currentUser.Id!;
        return Ok(await mediator.Send(new GetUserDisplaySettingsQuery(userId), ct));
    }

    [HttpGet("me")]
    public ActionResult<UserIdDto> Me()
    {
        return string.IsNullOrWhiteSpace(currentUser.Id)
            ? Unauthorized()
            : Ok(new UserIdDto(currentUser.Id));
    }

    [HttpGet("period")]
    public async Task<ActionResult<UserDisplayPeriodDto>> GetPeriod(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        var days = await mediator.Send(new GetUserDisplayPeriodQuery(currentUser.Id!), ct);
        return Ok(new UserDisplayPeriodDto(days));
    }

    [HttpPut("period")]
    public async Task<IActionResult> PutPeriod(
        [FromBody] SaveDisplayPeriodRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        if (request.Days <= 0)
        {
            ModelState.AddModelError(nameof(request.Days), "מספר הימים חייב להיות חיובי.");
            return ValidationProblem(ModelState);
        }

        var saved = await mediator.Send(
            new UpdateUserDisplayPeriodCommand(currentUser.Id!, request.Days), ct);

        if (!saved)
        {
            ModelState.AddModelError(nameof(request.Days), "תקופת החישוב לא נמצאה.");
            return ValidationProblem(ModelState);
        }

        return NoContent();
    }

    /// <summary>סעיף 7.3.2 / 7.3.5 — התצוגה המהירה השמורה של המשתמש.</summary>
    [HttpGet("last-task-view")]
    public async Task<ActionResult<LastTaskViewDto>> GetLastTaskView(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        return Ok(await mediator.Send(new GetLastTaskViewQuery(currentUser.Id!), ct));
    }

    /// <summary>סעיף 7.3.2 / 7.3.5 — שמירת התצוגה המהירה בזמן החלפתה.</summary>
    [HttpPut("last-task-view")]
    public async Task<IActionResult> PutLastTaskView(
        [FromBody] SaveLastTaskViewRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        if (!UserDisplaySettings.IsValidTaskView(request.View))
        {
            ModelState.AddModelError(
                nameof(request.View),
                "התצוגה חייבת להיות אחת מ: ALL, MY_TASKS, TEAM, OVERDUE.");
            return ValidationProblem(ModelState);
        }

        await mediator.Send(new UpdateLastTaskViewCommand(currentUser.Id!, request.View), ct);
        return NoContent();
    }

    [HttpGet("metrics")]
    public async Task<ActionResult<MetricSettingsDto>> GetMetrics(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        var userId = currentUser.Id!;
        return Ok(await mediator.Send(new GetUserMetricSettingsQuery(userId), ct));
    }

    [HttpPut]
    public async Task<IActionResult> Put([FromBody] SaveDisplaySettingsRequest request, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        if (!UserDisplaySettings.IsValidCardsPerRow(request.CardsPerRow))
        {
            ModelState.AddModelError(nameof(request.CardsPerRow), "הערך חייב להיות 2, 3 או 4.");
            return ValidationProblem(ModelState);
        }

        await mediator.Send(new UpdateUserDisplaySettingsCommand(currentUser.Id!, request.CardsPerRow), ct);
        return NoContent();
    }

    [HttpPut("metrics")]
    public async Task<IActionResult> PutMetrics(
        [FromBody] SaveMetricSettingsRequest request,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(currentUser.Id))
        {
            return Unauthorized();
        }

        if (request.Items is null || request.Items.Count == 0)
        {
            ModelState.AddModelError(nameof(request.Items), "יש לשלוח לפחות כרטיס אחד.");
            return ValidationProblem(ModelState);
        }

        await mediator.Send(
            new UpdateUserMetricSettingsCommand(currentUser.Id!, request.Items),
            ct);

        return NoContent();
    }
}

public record SaveDisplaySettingsRequest(int CardsPerRow);

public record UserIdDto(string Id);

public record UserDisplayPeriodDto(int PeriodDays);

public record SaveDisplayPeriodRequest(int Days);

public record SaveMetricSettingsRequest(IReadOnlyList<MetricSettingsItemDto> Items);

public record SaveLastTaskViewRequest(string View);
