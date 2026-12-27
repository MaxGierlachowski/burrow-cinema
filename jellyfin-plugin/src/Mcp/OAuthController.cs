using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.WebUtilities;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// OAuth 2.1 for the MCP endpoint, as clients like Claude expect it: discovery (RFC 8414, RFC 9728), dynamic client
/// registration (RFC 7591), authorization code with PKCE and refresh tokens.
/// </summary>
[AllowAnonymous]
[Route("BurrowCinema")]
public class OAuthController(OAuth oauth) : BurrowController
{
    private string Base => Request.PublicUrl() + "/BurrowCinema";

    [HttpGet(".well-known/oauth-protected-resource")]
    [HttpGet("/.well-known/oauth-protected-resource/BurrowCinema/mcp")]
    public ActionResult ProtectedResource() => Json(new
    {
        resource = $"{Base}/mcp",
        authorization_servers = new[] { Base },
        scopes_supported = new[] { OAuth.Scope },
        bearer_methods_supported = new[] { "header" },
        resource_name = "Burrow Cinema",
    });

    // Clients look for this in different places when the server has a path in its address.
    [HttpGet(".well-known/oauth-authorization-server")]
    [HttpGet(".well-known/openid-configuration")]
    [HttpGet("/.well-known/oauth-authorization-server/BurrowCinema")]
    [HttpGet("/.well-known/openid-configuration/BurrowCinema")]
    public ActionResult AuthorizationServer() => Json(new
    {
        issuer = Base,
        authorization_endpoint = $"{Base}/oauth/authorize",
        token_endpoint = $"{Base}/oauth/token",
        registration_endpoint = $"{Base}/oauth/register",
        scopes_supported = new[] { OAuth.Scope },
        response_types_supported = new[] { "code" },
        grant_types_supported = new[] { "authorization_code", "refresh_token" },
        code_challenge_methods_supported = new[] { "S256" },
        token_endpoint_auth_methods_supported = new[] { "none" },
        authorization_response_iss_parameter_supported = true,
    });

    [HttpPost("oauth/register")]
    public async Task<ActionResult> Register()
    {
        var body = await Body<JsonElement>().ConfigureAwait(false);
        var uris = Strings(body, "redirect_uris");
        if (uris.Count is 0 or > 10 || !uris.All(OAuth.IsValidRedirect))
        {
            return Error("invalid_redirect_uri", "At least one valid redirect_uri (https or localhost) is required");
        }

        var name = Strings(body, "client_name").FirstOrDefault()?.Trim();
        var client = oauth.Register(string.IsNullOrEmpty(name) ? "MCP Client" : name[..Math.Min(name.Length, 80)], uris);
        return Json(
            new
            {
                client_id = client.Id,
                client_name = client.Name,
                redirect_uris = uris,
                client_id_issued_at = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                token_endpoint_auth_method = "none",
                grant_types = new[] { "authorization_code", "refresh_token" },
                response_types = new[] { "code" },
                scope = OAuth.Scope,
            },
            StatusCodes.Status201Created);
    }

    [HttpGet("oauth/authorize")]
    public ActionResult Authorize()
    {
        string? Query(string name) => Request.Query[name].FirstOrDefault();
        var client = oauth.FindClient(Query("client_id"));
        var redirect = Query("redirect_uri") ?? (client?.RedirectUris.Count == 1 ? client.RedirectUris[0] : null);
        var state = Query("state");

        // Without a known client and return address there is nowhere safe to send an error to.
        if (client is null || redirect is null || !client.RedirectUris.Contains(redirect))
        {
            return Page(StatusCodes.Status400BadRequest, LoginPage.Error(Language, "unknown"), "text/plain");
        }

        if (Query("response_type") != "code")
        {
            return Return(redirect, state, ("error", "unsupported_response_type"));
        }

        if (string.IsNullOrEmpty(Query("code_challenge")) || Query("code_challenge_method") != "S256")
        {
            return Return(redirect, state, ("error", "invalid_request"), ("error_description", "PKCE with S256 is required"));
        }

        var id = oauth.StartLogin(new LoginRequest(client, redirect, state, Query("code_challenge")!));
        return Page(StatusCodes.Status200OK, LoginPage.Form(Language, $"{Base}/oauth/authorize", id, client.Name));
    }

    [HttpPost("oauth/authorize")]
    public async Task<ActionResult> SignIn()
    {
        var form = await Form().ConfigureAwait(false);
        var id = form.GetValueOrDefault("request_id", string.Empty);
        var login = oauth.FindLogin(id);
        if (login is null)
        {
            return Page(StatusCodes.Status400BadRequest, LoginPage.Error(Language, "expired"), "text/plain");
        }

        if (form.GetValueOrDefault("action") == "deny")
        {
            oauth.CancelLogin(id);
            return Return(login.RedirectUri, login.State, ("error", "access_denied"));
        }

        var name = form.GetValueOrDefault("username", string.Empty);
        ActionResult Again(int status, string error) =>
            Page(status, LoginPage.Form(Language, $"{Base}/oauth/authorize", id, login.Client.Name, name, error));

        var address = HttpContext.Connection.RemoteIpAddress?.ToString() ?? string.Empty;
        if (oauth.IsBlocked(address))
        {
            return Again(StatusCodes.Status429TooManyRequests, "blocked");
        }

        var code = await oauth.Login(id, login, name, form.GetValueOrDefault("password", string.Empty), address).ConfigureAwait(false);
        return code is null
            ? Again(StatusCodes.Status401Unauthorized, "wrong")
            : Return(login.RedirectUri, login.State, ("code", code), ("iss", Base));
    }

    [HttpPost("oauth/token")]
    public async Task<ActionResult> Token()
    {
        Response.Headers.CacheControl = "no-store";
        var form = await Form().ConfigureAwait(false);
        string Value(string name) => form.GetValueOrDefault(name, string.Empty);
        if (Value("grant_type") is not ("authorization_code" or "refresh_token"))
        {
            return Error("unsupported_grant_type", "Only authorization_code and refresh_token");
        }

        var tokens = Value("grant_type") == "refresh_token"
            ? oauth.Refresh(Value("refresh_token"), Value("client_id"))
            : oauth.Exchange(Value("code"), Value("client_id"), Value("redirect_uri"), Value("code_verifier"));
        return tokens is null ? Error("invalid_grant", "The code or refresh token is not valid") : Json(tokens);
    }

    private string? Language => Request.Headers.AcceptLanguage;

    private async Task<Dictionary<string, string>> Form() =>
        Request.HasFormContentType
            ? (await Request.ReadFormAsync(HttpContext.RequestAborted).ConfigureAwait(false)).ToDictionary(field => field.Key, field => field.Value.ToString())
            : [];

    private ContentResult Page(int status, string content, string type = "text/html")
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers.ContentSecurityPolicy = "frame-ancestors 'none'"; // no other site may put the login into a frame
        return new ContentResult { StatusCode = status, ContentType = $"{type}; charset=utf-8", Content = content };
    }

    private RedirectResult Return(string uri, string? state, params (string Name, string Value)[] values)
    {
        var query = values.ToDictionary(value => value.Name, string? (value) => value.Value);
        if (state is not null)
        {
            query["state"] = state;
        }

        return Redirect(QueryHelpers.AddQueryString(uri, query));
    }

    private static ContentResult Error(string error, string description) =>
        Json(new { error, error_description = description }, StatusCodes.Status400BadRequest);

    /// <summary>A text or a list of texts from a JSON object.</summary>
    private static List<string> Strings(JsonElement body, string name)
    {
        if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty(name, out var value))
        {
            return [];
        }

        var values = value.ValueKind == JsonValueKind.Array ? value.EnumerateArray().ToList() : [value];
        return values.Where(entry => entry.ValueKind == JsonValueKind.String).Select(entry => entry.GetString()!).ToList();
    }
}
