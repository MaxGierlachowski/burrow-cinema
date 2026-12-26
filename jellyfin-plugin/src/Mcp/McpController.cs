using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

public static class RequestExtensions
{
    /// <summary>
    /// The address of Jellyfin as the client sees it. Jellyfin only reads the headers of proxies it knows, so they are
    /// read here as well; they only end up in the answer to the same client.
    /// </summary>
    public static string PublicUrl(this HttpRequest request)
    {
        string? Forwarded(string name) => request.Headers[name].FirstOrDefault()?.Split(',')[0].Trim();
        return $"{Forwarded("X-Forwarded-Proto") ?? request.Scheme}://{Forwarded("X-Forwarded-Host") ?? request.Host.Value}{request.PathBase}";
    }
}

/// <summary>
/// MCP for Claude and other clients (Streamable HTTP, without sessions). Every call is answered on its own, as the
/// Jellyfin user behind the token.
/// </summary>
[AllowAnonymous]
[Route("BurrowCinema/mcp")]
public class McpController(OAuth oauth, McpTools tools) : BurrowController
{
    private static readonly string[] Versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

    [HttpPost]
    public async Task<ActionResult> Handle(CancellationToken cancel)
    {
        var header = Request.Headers.Authorization.ToString();
        var connection = header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase) ? oauth.Verify(header[7..].Trim()) : null;
        if (connection is null)
        {
            // The pointer to the metadata starts the login in the client.
            Response.Headers.WWWAuthenticate = $"Bearer resource_metadata=\"{Request.PublicUrl()}/BurrowCinema/.well-known/oauth-protected-resource\"";
            return Json(new { error = "invalid_token", error_description = "Sign in required" }, StatusCodes.Status401Unauthorized);
        }

        JsonNode? message;
        try
        {
            message = await JsonNode.ParseAsync(Request.Body, cancellationToken: cancel).ConfigureAwait(false);
        }
        catch (JsonException)
        {
            return Failure(null, -32700, "Parse error", StatusCodes.Status400BadRequest);
        }

        if (message is not JsonObject request || Field(request, "method") is not { Length: > 0 } method)
        {
            return Failure(null, -32600, "Invalid request", StatusCodes.Status400BadRequest);
        }

        if (request["id"] is not { } id)
        {
            return Accepted(); // a notification
        }

        var parameters = request["params"] as JsonObject;
        switch (method)
        {
            case "initialize":
                var version = Field(parameters, "protocolVersion");
                return Success(id, new
                {
                    protocolVersion = Versions.Contains(version) ? version : Versions[0],
                    capabilities = new { tools = new { } },
                    serverInfo = new { name = "burrow-cinema", version = Plugin.Instance!.Version.ToString(3) },
                });
            case "ping":
                return Success(id, new { });
            case "tools/list":
                return Success(id, new { tools = McpTools.List });
            case "tools/call":
                var (text, failed) = await tools.Call(connection, Request.PublicUrl(), Field(parameters, "name"), parameters?["arguments"] as JsonObject, cancel)
                    .ConfigureAwait(false);
                return Success(id, new { content = new[] { new { type = "text", text } }, isError = failed });
            default:
                return Failure(id, -32601, "Method not found");
        }
    }

    /// <summary>There are no sessions and nothing to listen to.</summary>
    [HttpGet]
    [HttpDelete]
    public ActionResult NoSession() => StatusCode(StatusCodes.Status405MethodNotAllowed);

    private static ContentResult Success(JsonNode id, object result) => Json(new { jsonrpc = "2.0", id, result });

    private static ContentResult Failure(JsonNode? id, int code, string message, int status = StatusCodes.Status200OK) =>
        Json(new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id?.DeepClone(), ["error"] = new JsonObject { ["code"] = code, ["message"] = message } }, status);
}
