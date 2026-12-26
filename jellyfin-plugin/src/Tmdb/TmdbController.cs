using System.Text.RegularExpressions;
using MediaBrowser.Common.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record TokenRequest(string? Token);

/// <summary>Entdecken asks TMDB through here, so one token of the administrator serves every user and device.</summary>
[Authorize]
[Route("BurrowCinema/tmdb")]
public partial class TmdbController(TmdbClient tmdb) : BurrowController
{
    [HttpGet("{**path}")]
    public async Task<ActionResult> Get(string path, CancellationToken cancel)
    {
        if (Plugin.Instance!.Configuration.TmdbToken.Length == 0)
        {
            return Message(StatusCodes.Status503ServiceUnavailable, "TMDB ist im Burrow Cinema Plugin von Jellyfin nicht eingerichtet");
        }

        if (!Allowed().IsMatch(path))
        {
            return Message(StatusCodes.Status404NotFound, "Unbekannter Pfad");
        }

        var query = Request.Query.Where(entry => entry.Key != "api_key").Select(entry => KeyValuePair.Create(entry.Key, entry.Value.ToString()));
        return Content(await tmdb.Get(path, query, cancel).ConfigureAwait(false), "application/json");
    }

    /// <summary>Tests the token and stores it.</summary>
    [HttpPut]
    [Authorize(Policy = Policies.RequiresElevation)]
    public async Task<ActionResult> Connect(CancellationToken cancel)
    {
        var token = (await Body<TokenRequest>().ConfigureAwait(false)).Token?.Trim();
        if (string.IsNullOrEmpty(token))
        {
            return Message(StatusCodes.Status400BadRequest, "Der Token fehlt");
        }

        await tmdb.Send(token, "genre/movie/list", string.Empty, cancel).ConfigureAwait(false);
        Store(token);
        return NoContent();
    }

    [HttpDelete]
    [Authorize(Policy = Policies.RequiresElevation)]
    public ActionResult Disconnect() => Done(() => Store(string.Empty));

    private static void Store(string token)
    {
        Plugin.Instance!.Configuration.TmdbToken = token;
        Plugin.Instance.SaveConfiguration();
    }

    [GeneratedRegex(@"\A(trending|movie|tv|discover|search|genre)/[\w/]+\z")]
    private static partial Regex Allowed();
}
