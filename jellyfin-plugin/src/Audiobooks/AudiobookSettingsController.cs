using System.Text.Json.Nodes;
using MediaBrowser.Common.Api;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record ServerRequest(string? Url, string? ApiKey);

public sealed record LinkRequest(string? AbsUserId);

/// <summary>
/// The admin's side of audiobooks: Shelfarr and Audiobookshelf are tested and stored like Radarr, and Jellyfin users
/// can be linked to Audiobookshelf accounts that already exist. Whether they are set up is in GET /BurrowCinema/Arr.
/// </summary>
[Authorize(Policy = Policies.RequiresElevation)]
[Route("BurrowCinema/Audiobooks")]
[RequestSizeLimit(16_384)]
public class AudiobookSettingsController(Shelfarr shelfarr, Audiobookshelf abs, IUserManager users) : BurrowController
{
    private static PluginConfiguration Config => Plugin.Instance!.Configuration;

    [HttpPut("shelfarr")]
    public async Task<ActionResult> ConnectShelfarr(CancellationToken cancel)
    {
        var server = await Read(Config.Shelfarr).ConfigureAwait(false);
        await shelfarr.Test(server, cancel).ConfigureAwait(false);
        Config.Shelfarr = server;
        Plugin.Instance!.SaveConfiguration();
        return Json(new JsonObject());
    }

    [HttpPut("audiobookshelf")]
    public async Task<ActionResult> ConnectAudiobookshelf(CancellationToken cancel)
    {
        var server = await Read(Config.Audiobookshelf).ConfigureAwait(false);
        var version = await abs.Test(server, cancel).ConfigureAwait(false);
        Config.Audiobookshelf = server;
        Plugin.Instance!.SaveConfiguration();
        return Json(new JsonObject { ["version"] = version });
    }

    /// <summary>Forgets address and key. The accounts of the users stay, in Audiobookshelf and here.</summary>
    [HttpDelete("{kind:regex(^(shelfarr|audiobookshelf)$)}")]
    public ActionResult Disconnect(string kind) => Done(() =>
    {
        if (kind == "shelfarr")
        {
            Config.Shelfarr = new ArrServer();
        }
        else
        {
            Config.Audiobookshelf = new ArrServer();
        }

        Plugin.Instance!.SaveConfiguration();
    });

    /// <summary>
    /// The accounts the plugin uses, by Jellyfin user id (the settings page lists the Jellyfin users itself), and all
    /// accounts in Audiobookshelf to choose from.
    /// </summary>
    [HttpGet("accounts")]
    public async Task<ActionResult> Accounts(CancellationToken cancel)
    {
        var absUsers = (await abs.Users(cancel).ConfigureAwait(false)).OfType<JsonNode>().Select(user => new JsonObject
        {
            ["id"] = Upstream.Text(user["id"]), ["username"] = Upstream.Text(user["username"]), ["type"] = Upstream.Text(user["type"]), ["isActive"] = user["isActive"]?.DeepClone(),
        }).ToList();
        var accounts = new JsonObject();
        foreach (var account in abs.Accounts())
        {
            accounts[account.UserId] = new JsonObject
            {
                ["id"] = account.AbsUserId,
                ["username"] = Upstream.Text(absUsers.Find(user => Upstream.Text(user["id"]) == account.AbsUserId)?["username"]),
                ["linked"] = account.Linked,
                ["own"] = account.Own,
            };
        }

        return Json(new JsonObject { ["accounts"] = accounts, ["audiobookshelf"] = new JsonArray([.. absUsers]) });
    }

    [HttpPut("accounts/{userId}")]
    public async Task<ActionResult> Link(string userId, CancellationToken cancel)
    {
        var target = (await Body<LinkRequest>().ConfigureAwait(false)).AbsUserId?.Trim();
        if (string.IsNullOrEmpty(target))
        {
            return Message(StatusCodes.Status400BadRequest, "Bitte ein Audiobookshelf Konto wählen");
        }

        await abs.Link(Person(userId), target, cancel).ConfigureAwait(false);
        return NoContent();
    }

    [HttpDelete("accounts/{userId}")]
    public async Task<ActionResult> Unlink(string userId, CancellationToken cancel)
    {
        await abs.Unlink(Person(userId).Id, cancel).ConfigureAwait(false);
        return NoContent();
    }

    private Person Person(string userId) =>
        Guid.TryParse(userId, out var id) && users.GetUserById(id) is { } user
            ? new Person(id.ToString("N"), user.Username)
            : throw new UserException(StatusCodes.Status404NotFound, "Diesen Jellyfin Benutzer gibt es nicht");

    /// <summary>Address and key from the form. Without a key the stored one is kept, for the same address only.</summary>
    private async Task<ArrServer> Read(ArrServer stored)
    {
        var body = await Body<ServerRequest>().ConfigureAwait(false);
        var server = new ArrServer { Url = body.Url?.Trim().TrimEnd('/') ?? string.Empty, ApiKey = body.ApiKey?.Trim() ?? string.Empty };
        if (server.ApiKey.Length == 0 && server.Url == stored.Url)
        {
            server.ApiKey = stored.ApiKey;
        }

        return Uri.TryCreate(server.Url, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" && server.ApiKey.Length > 0
            ? server
            : throw new UserException(StatusCodes.Status400BadRequest, "Adresse und Schlüssel fehlen");
    }
}
