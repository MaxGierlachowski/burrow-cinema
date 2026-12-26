using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Enums;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// Radarr and Sonarr for everyone who is signed in to Jellyfin. An administrator stores the API keys once; the app
/// only ever talks to Jellyfin and never sees them.
/// </summary>
[ApiController]
[Authorize]
[Route("BurrowCinema/Arr")]
public class ArrController(IHttpClientFactory factory, IUserManager users) : ControllerBase
{
    private static PluginConfiguration Config => Plugin.Instance!.Configuration;

    /// <summary>What is set up and what the user may do. The addresses are for administrators only.</summary>
    [HttpGet]
    public ActionResult Status()
    {
        var admin = User.IsInRole("Administrator");
        JsonNode? Describe(ArrServer server) => server.ApiKey.Length == 0 ? null : new JsonObject { ["url"] = admin ? server.Url : null };
        return Json(new JsonObject
        {
            ["radarr"] = Describe(Config.Radarr),
            ["sonarr"] = Describe(Config.Sonarr),
            ["isAdmin"] = admin,
            ["canDelete"] = CanDelete(),
        });
    }

    /// <summary>Tests the connection and stores it. Without a key the stored one is kept, for the same address only.</summary>
    [HttpPut("{kind:regex(^(radarr|sonarr)$)}")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public async Task<ActionResult> Connect(string kind, CancellationToken cancel)
    {
        var body = await ReadBody(cancel).ConfigureAwait(false);
        var server = new ArrServer { Url = Field(body, "url").TrimEnd('/'), ApiKey = Field(body, "apiKey") };
        var stored = Server(kind);
        if (server.ApiKey.Length == 0 && server.Url == stored.Url)
        {
            server.ApiKey = stored.ApiKey;
        }

        if (!Uri.TryCreate(server.Url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") || server.ApiKey.Length == 0)
        {
            return Message(StatusCodes.Status400BadRequest, "Address and API key are required");
        }

        var status = await new ArrClient(factory, server).Send("GET", "system/status", string.Empty, null, cancel).ConfigureAwait(false);
        if (!status.Ok)
        {
            return Json(status.Body, status.Status);
        }

        if (!string.Equals(Field(status.Body, "appName"), kind, StringComparison.OrdinalIgnoreCase))
        {
            return Message(StatusCodes.Status400BadRequest, "This is the address of another app");
        }

        Store(kind, server);
        return Json(new JsonObject { ["version"] = Field(status.Body, "version") });
    }

    [HttpDelete("{kind:regex(^(radarr|sonarr)$)}")]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult Disconnect(string kind)
    {
        Store(kind, new ArrServer());
        return NoContent();
    }

    /// <summary>Passes a call on to Radarr or Sonarr, if the rules allow it.</summary>
    [AcceptVerbs("GET", "POST", "PUT", "DELETE", Route = "{kind:regex(^(radarr|sonarr)$)}/api/{**path}")]
    public async Task<ActionResult> Forward(string kind, string path, CancellationToken cancel)
    {
        var method = Request.Method;
        var server = Server(kind);
        if (server.ApiKey.Length == 0)
        {
            return Message(StatusCodes.Status503ServiceUnavailable, $"{kind} is not set up in the Burrow Cinema plugin");
        }

        if (!ArrRules.IsAllowed(method, path))
        {
            return Message(StatusCodes.Status403Forbidden, "This call is not allowed");
        }

        var arr = new ArrClient(factory, server);
        var body = method is "POST" or "PUT" ? await ReadBody(cancel).ConfigureAwait(false) : null;
        var query = Request.QueryString.Value ?? string.Empty;

        if (path == "command" && method == "POST" && !ArrRules.IsAllowedCommand(body))
        {
            return Message(StatusCodes.Status403Forbidden, "This command is not allowed");
        }

        if (method == "DELETE" && ArrRules.IsFile(path) && !CanDelete())
        {
            return Message(StatusCodes.Status403Forbidden, "Your Jellyfin account may not delete media");
        }

        if (method is "PUT" or "DELETE" && ArrRules.IsTitle(path))
        {
            var current = await arr.Send("GET", path, string.Empty, null, cancel).ConfigureAwait(false);
            if (!current.Ok || current.Body is null)
            {
                return Json(current.Body, current.Status);
            }

            if (method == "PUT")
            {
                body = ArrRules.MergeTitle(current.Body, body);
                query = string.Empty;
            }
            else if (CanDelete())
            {
                query = "?deleteFiles=true";
            }
            else if (ArrRules.IsFreshRequest(current.Body))
            {
                query = "?deleteFiles=false";
            }
            else
            {
                return Message(StatusCodes.Status403Forbidden, "Your Jellyfin account may not delete media");
            }
        }

        var response = await arr.Send(method, path, query, body, cancel).ConfigureAwait(false);
        ArrRules.RemovePrivate(response.Body);
        return Json(response.Body, response.Status);
    }

    /// <summary>The same right that shows "Delete media" in Jellyfin, for all libraries.</summary>
    private bool CanDelete()
    {
        // Jellyfin's own API keys belong to no user and act as administrator.
        if (!Guid.TryParse(User.FindFirstValue("Jellyfin-UserId"), out var id) || id == Guid.Empty)
        {
            return User.IsInRole("Administrator");
        }

        return users.GetUserById(id)?.HasPermission(PermissionKind.EnableContentDeletion) == true;
    }

    private static ArrServer Server(string kind) => kind == "radarr" ? Config.Radarr : Config.Sonarr;

    private static void Store(string kind, ArrServer server)
    {
        if (kind == "radarr")
        {
            Config.Radarr = server;
        }
        else
        {
            Config.Sonarr = server;
        }

        Plugin.Instance!.SaveConfiguration();
    }

    private async Task<JsonNode?> ReadBody(CancellationToken cancel)
    {
        try
        {
            return await JsonNode.ParseAsync(Request.Body, cancellationToken: cancel).ConfigureAwait(false);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string Field(JsonNode? body, string name) =>
        body is JsonObject value && value[name] is JsonValue text && text.TryGetValue<string>(out var found) ? found.Trim() : string.Empty;

    private static ContentResult Message(int status, string message) => Json(new JsonObject { ["message"] = message }, status);

    // As text, so Jellyfin's own JSON options do not rename the fields.
    private static ContentResult Json(JsonNode? body, int status = StatusCodes.Status200OK) =>
        new() { StatusCode = status, ContentType = "application/json", Content = body?.ToJsonString() ?? string.Empty };
}
