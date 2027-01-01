using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Shelfarr's API (docs/api.md there) with the token of the admin. Its errors become short German texts.</summary>
public sealed class Shelfarr(IHttpClientFactory factory)
{
    public const string InLibrary = "Das Hörbuch ist schon in der Bibliothek";

    /// <summary>Known errors of Shelfarr (RequestsController, DuplicateDetectionService) and what the user reads.</summary>
    private static readonly (string Part, string Text)[] Errors =
    [
        ("already in your library", InLibrary),
        ("already has an active request", "Das Hörbuch ist schon angefragt"),
        ("User not found", "Der Shelfarr Token gehört zu keinem Benutzer. Bitte einen Token aus dem Profil eines Benutzers nehmen"),
        ("Cannot cancel", "Die Anfrage lässt sich nicht mehr abbrechen"),
        ("Cannot grab", "Gerade lässt sich kein Release wählen"),
        ("Search result not found", "Dieses Release gibt es nicht"),
        ("not downloadable", "Dieses Release lässt sich nicht laden"),
    ];

    public static ArrServer Server => Plugin.Instance!.Configuration.Shelfarr;

    public static bool IsSetUp => Server.ApiKey.Length > 0;

    public async Task<JsonNode?> Call(HttpMethod method, string path, JsonNode? body, CancellationToken cancel)
    {
        if (!IsSetUp)
        {
            throw new UserException(StatusCodes.Status503ServiceUnavailable, "Shelfarr ist im Burrow Cinema Plugin von Jellyfin nicht eingerichtet");
        }

        var answer = await Send(Server, method, path, body, cancel).ConfigureAwait(false);
        return answer.Ok ? answer.Body : throw Error(answer);
    }

    /// <summary>
    /// Whether the address is Shelfarr and the token has the three rights the plugin needs. Every check is harmless:
    /// Shelfarr tests the right before it looks at the empty query or the request 0, which does not exist.
    /// </summary>
    public async Task Test(ArrServer server, CancellationToken cancel)
    {
        var list = await Send(server, HttpMethod.Get, "requests?limit=1", null, cancel).ConfigureAwait(false);
        if (list.Status == StatusCodes.Status401Unauthorized)
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Der Shelfarr Token ist ungültig");
        }

        if (list.Status != StatusCodes.Status403Forbidden && list["requests"] is not JsonArray)
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Unter dieser Adresse läuft kein Shelfarr");
        }

        Need(list, "requests:read");
        Need(await Send(server, HttpMethod.Get, "search?q=", null, cancel).ConfigureAwait(false), "search:read");
        Need(await Send(server, HttpMethod.Delete, "requests/0", null, cancel).ConfigureAwait(false), "requests:write");
    }

    private static void Need(Answer answer, string scope)
    {
        if (answer.Status == StatusCodes.Status403Forbidden)
        {
            throw new UserException(StatusCodes.Status400BadRequest, $"Dem Shelfarr Token fehlt das Recht {scope}");
        }
    }

    private Task<Answer> Send(ArrServer server, HttpMethod method, string path, JsonNode? body, CancellationToken cancel) =>
        Upstream.Send(factory, "Shelfarr", method, $"{server.Url}/api/v1/{path}", server.ApiKey, body, cancel);

    private static UserException Error(Answer answer)
    {
        var detail = Upstream.Text((answer["errors"] as JsonArray)?.FirstOrDefault()) ?? string.Empty;
        var known = Errors.FirstOrDefault(error => detail.Contains(error.Part, StringComparison.OrdinalIgnoreCase)).Text;
        return answer.Status switch
        {
            _ when known is not null => new(known.StartsWith("Das Hörbuch", StringComparison.Ordinal) ? StatusCodes.Status409Conflict : StatusCodes.Status422UnprocessableEntity, known),
            StatusCodes.Status401Unauthorized => new(StatusCodes.Status502BadGateway, "Der Shelfarr Token ist ungültig"),
            StatusCodes.Status403Forbidden => new(StatusCodes.Status502BadGateway, "Dem Shelfarr Token fehlen Rechte"),
            StatusCodes.Status404NotFound => new(StatusCodes.Status404NotFound, "Shelfarr kennt diese Anfrage nicht"),
            StatusCodes.Status422UnprocessableEntity => new(StatusCodes.Status422UnprocessableEntity, $"Shelfarr lehnt das ab: {(detail.Length > 160 ? detail[..160] : detail)}"),
            _ => new(StatusCodes.Status502BadGateway, $"Shelfarr: Fehler {answer.Status}"),
        };
    }
}
