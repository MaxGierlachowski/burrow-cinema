using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>What all controllers share. JSON is read and written here, so Jellyfin's own options do not rename the fields.</summary>
[ApiController]
[UserErrors]
public abstract class BurrowController : ControllerBase
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    /// <summary>The signed in user, with the id as Jellyfin's API writes it.</summary>
    protected Person Me =>
        Guid.TryParse(User.FindFirstValue("Jellyfin-UserId"), out var id) && id != Guid.Empty
            ? new Person(id.ToString("N"), User.Identity!.Name!)
            : throw new UserException(StatusCodes.Status403Forbidden, "Nicht angemeldet"); // Jellyfin's API keys belong to no user

    protected bool IsAdmin => User.IsInRole("Administrator");

    /// <summary>The same right that shows "Delete media" in Jellyfin, for all libraries: files in Radarr, Sonarr and audiobooks.</summary>
    protected bool CanDelete(IUserManager users)
    {
        // Jellyfin's own API keys belong to no user and act as administrator.
        if (!Guid.TryParse(User.FindFirstValue("Jellyfin-UserId"), out var id) || id == Guid.Empty)
        {
            return IsAdmin;
        }

        return users.GetUserById(id)?.HasPermission(PermissionKind.EnableContentDeletion) == true;
    }

    protected static ContentResult Json(object? body, int status = StatusCodes.Status200OK) =>
        new() { StatusCode = status, ContentType = "application/json", Content = body is null ? string.Empty : JsonSerializer.Serialize(body, Options) };

    protected static ContentResult Message(int status, string message) => Json(new { message }, status);

    protected ActionResult Done(Action run)
    {
        run();
        return NoContent();
    }

    protected async Task<T> Body<T>()
    {
        try
        {
            return await JsonSerializer.DeserializeAsync<T>(Request.Body, Options, HttpContext.RequestAborted).ConfigureAwait(false) ?? throw new JsonException();
        }
        catch (JsonException)
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Ungültige Anfrage");
        }
    }

    protected static string Field(JsonNode? body, string name) =>
        body is JsonObject value && value[name] is JsonValue text && text.TryGetValue<string>(out var found) ? found.Trim() : string.Empty;

    private sealed class UserErrorsAttribute : ExceptionFilterAttribute
    {
        public override void OnException(ExceptionContext context)
        {
            if (context.Exception is UserException error)
            {
                context.Result = Message(error.Status, error.Message);
            }
        }
    }
}
