using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record ProgressRequest(double? CurrentTime, double? TimeListened, bool? Finished);

/// <summary>
/// The audiobooks in Audiobookshelf and playback. Audiobookshelf is often only reachable from Jellyfin, so the app never
/// talks to it: lists, covers and the audio itself come through here, with the user's own Audiobookshelf account.
/// </summary>
[Authorize]
[Route("BurrowCinema/Audiobooks")]
[RequestSizeLimit(16_384)]
public class AudiobookLibraryController(Audiobookshelf abs, Listening listening, AudiobookRequests requests, IUserManager users, IHttpClientFactory factory, ILogger<AudiobookLibraryController> logger) : BurrowController
{
    private const string Base = "/BurrowCinema/Audiobooks";

    private static readonly Dictionary<string, string> Sorts = new()
    {
        ["added"] = "addedAt", ["title"] = "media.metadata.title", ["author"] = "media.metadata.authorNameLF", ["published"] = "media.metadata.publishedYear",
    };

    private static readonly Lock SecretGate = new();

    [HttpGet("libraries")]
    public async Task<ActionResult> Libraries(CancellationToken cancel) =>
        Json((await abs.BookLibraries(Me, cancel).ConfigureAwait(false)).Select(library => new { id = Upstream.Text(library["id"]), name = Upstream.Text(library["name"]) }));

    /// <summary>One page of a library. Ebooks without audio are left out, so a page can hold fewer than the limit.</summary>
    [HttpGet("items")]
    public async Task<ActionResult> Items(string? library, int page = 0, int limit = 30, string sort = "added", CancellationToken cancel = default)
    {
        var libraries = await abs.BookLibraries(Me, cancel).ConfigureAwait(false);
        var id = library ?? Upstream.Text(libraries.FirstOrDefault()?["id"]);
        if (id is null || !libraries.Any(entry => Upstream.Text(entry["id"]) == id) || !Sorts.TryGetValue(sort, out var by))
        {
            return Message(StatusCodes.Status404NotFound, "Bibliothek nicht gefunden");
        }

        (page, limit) = (Math.Clamp(page, 0, 10_000), Math.Clamp(limit, 1, 100));
        var desc = sort is "added" or "published" ? 1 : 0;
        var path = $"libraries/{id}/items?limit={limit}&page={page}&sort={Uri.EscapeDataString(by)}&desc={desc}&minified=1";
        var answer = await abs.Call(Me, HttpMethod.Get, path, null, cancel).ConfigureAwait(false);
        var items = await Summaries(answer?["results"] as JsonArray, cancel).ConfigureAwait(false);
        return Json(new { items, total = Upstream.Number(answer?["total"]) ?? 0, page, limit });
    }

    [HttpGet("items/search")]
    public async Task<ActionResult> Search(string? q, CancellationToken cancel)
    {
        var text = q?.Trim() ?? string.Empty;
        if (text.Length is 0 or > 200)
        {
            return Message(StatusCodes.Status400BadRequest, "Suchbegriff fehlt");
        }

        var found = await abs.Search(Me, text, 20, cancel).ConfigureAwait(false);
        return Json(await Summaries(new JsonArray([.. found.DistinctBy(item => Upstream.Text(item["id"])).Select(item => item.DeepClone())]), cancel).ConfigureAwait(false));
    }

    /// <summary>Everything about one audiobook: people, series, description, chapters, tracks and the user's progress.</summary>
    [HttpGet("items/{id}")]
    public async Task<ActionResult> Item(string id, CancellationToken cancel)
    {
        var item = await Book(id, cancel).ConfigureAwait(false);
        var metadata = item["media"]?["metadata"];
        var details = Summary(item, item["userMediaProgress"]);
        details["description"] = Upstream.Text(metadata?["descriptionPlain"]) ?? Upstream.Text(metadata?["description"]);
        details["authors"] = Names(metadata?["authors"]);
        details["narrators"] = metadata?["narrators"]?.DeepClone();
        details["series"] = new JsonArray([.. (metadata?["series"] as JsonArray ?? []).Select(s => new JsonObject { ["name"] = Upstream.Text(s?["name"]), ["sequence"] = Upstream.Text(s?["sequence"]) })]);
        details["genres"] = metadata?["genres"]?.DeepClone();
        details["year"] = Upstream.Text(metadata?["publishedYear"]);
        details["publisher"] = Upstream.Text(metadata?["publisher"]);
        details["size"] = Upstream.Number(item["media"]?["size"]) ?? Upstream.Number(item["size"]);
        details["canDelete"] = CanDelete(users) ? true : null;
        details["chapters"] = Chapters(item["media"]?["chapters"]);
        // Where each file starts: the apps show the tracks as chapters when a book has none.
        details["tracks"] = new JsonArray([.. (item["media"]?["tracks"] as JsonArray ?? []).Select(t => new JsonObject
        {
            ["startOffset"] = Upstream.Number(t?["startOffset"]), ["duration"] = Upstream.Number(t?["duration"]),
        })]);
        return Json(details);
    }

    /// <summary>The cover. Image elements send no login, so the address is signed for the user and the book instead.</summary>
    [AllowAnonymous]
    [HttpGet("covers/{userId}/{id}/{signature}")]
    public async Task<ActionResult> Cover(string userId, string id, string signature, int width = 400, CancellationToken cancel = default)
    {
        if (!Guid.TryParse(userId, out var guid) || users.GetUserById(guid) is not { } user || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(signature), Encoding.ASCII.GetBytes(Sign(userId, id))))
        {
            return NotFound();
        }

        using var response = await abs.Open(new Person(userId, user.Username), $"items/{Uri.EscapeDataString(id)}/cover?width={Math.Clamp(width, 50, 1200)}&format=jpeg", cancel).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode || response.Content.Headers.ContentType?.MediaType?.StartsWith("image/", StringComparison.Ordinal) != true)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "private, max-age=86400";
        return File(await response.Content.ReadAsByteArrayAsync(cancel).ConfigureAwait(false), response.Content.Headers.ContentType.MediaType);
    }

    /// <summary>What the user started and has not finished, newest first.</summary>
    [HttpGet("continue")]
    public async Task<ActionResult> Continue(CancellationToken cancel)
    {
        var answer = await abs.Call(Me, HttpMethod.Get, "me/items-in-progress?limit=20", null, cancel).ConfigureAwait(false);
        var books = (answer?["libraryItems"] as JsonArray ?? []).Where(item => Upstream.Text(item?["mediaType"]) == "book").Select(item => item!.DeepClone());
        return Json(await Summaries(new JsonArray([.. books]), cancel).ConfigureAwait(false));
    }

    /// <summary>Marks a book as finished or not, or stores a position (when a playback was lost or offline).</summary>
    [HttpPut("items/{id}/progress")]
    public async Task<ActionResult> SetProgress(string id, CancellationToken cancel)
    {
        var change = await Body<ProgressRequest>().ConfigureAwait(false);
        var body = new JsonObject();
        if (change.Finished is { } finished)
        {
            body["isFinished"] = finished;
        }

        if (change.CurrentTime is { } time)
        {
            body["currentTime"] = Check(time, 1_000_000);
        }

        if (body.Count == 0)
        {
            return Message(StatusCodes.Status400BadRequest, "Ungültige Anfrage");
        }

        await Book(id, cancel).ConfigureAwait(false);
        await abs.Call(Me, HttpMethod.Patch, $"me/progress/{Uri.EscapeDataString(id)}", body, cancel).ConfigureAwait(false);
        return NoContent();
    }

    /// <summary>
    /// Starts playing: an Audiobookshelf session for this device and the addresses of the tracks. Always direct play, the
    /// files as they are; the app checks the mime types it gets (README of the plugin, limits).
    /// </summary>
    [HttpPost("items/{id}/play")]
    public async Task<ActionResult> Play(string id, CancellationToken cancel)
    {
        if (Audiobookshelf.IsMissing(await Book(id, cancel).ConfigureAwait(false)))
        {
            return Message(StatusCodes.Status409Conflict, "Die Dateien dieses Hörbuchs fehlen auf dem Server");
        }

        var device = Device();
        var session = await Open(Me, id, device, cancel).ConfigureAwait(false);
        var tracks = (session["audioTracks"] as JsonArray ?? []).OfType<JsonNode>().ToList();
        var playback = listening.Start(Me, id, device, Upstream.Text(session["id"])!, tracks.Select(track => (int)(Upstream.Number(track["index"]) ?? -1)).ToHashSet());
        return Json(new JsonObject
        {
            ["id"] = playback.Id,
            ["itemId"] = id,
            ["currentTime"] = Upstream.Number(session["currentTime"]) ?? 0,
            ["duration"] = Upstream.Number(session["duration"]) ?? 0,
            ["tracks"] = new JsonArray([.. tracks.Select(track => new JsonObject
            {
                ["index"] = Upstream.Number(track["index"]),
                ["startOffset"] = Upstream.Number(track["startOffset"]),
                ["duration"] = Upstream.Number(track["duration"]),
                ["mimeType"] = Upstream.Text(track["mimeType"]),
                ["url"] = $"{Base}/stream/{playback.Id}/{Upstream.Number(track["index"])}",
            })]),
            ["chapters"] = Chapters(session["chapters"]),
        });
    }

    /// <summary>
    /// Deletes a book and its files for everybody, for users who may delete media in Jellyfin. Playbacks of it end, and
    /// requests stop pointing to it. The admin's key does it, the users' own Audiobookshelf accounts may not delete.
    /// filesLeft: the entry is gone, but Audiobookshelf could not remove every file; a later scan brings the book back.
    /// </summary>
    [HttpDelete("items/{id}")]
    public async Task<ActionResult> Delete(string id, CancellationToken cancel)
    {
        if (!CanDelete(users))
        {
            return Message(StatusCodes.Status403Forbidden, "Du darfst in Jellyfin keine Medien löschen");
        }

        await Book(id, cancel, withoutAudio: true).ConfigureAwait(false);
        listening.EndItem(id);
        var left = await abs.Remove(id, cancel).ConfigureAwait(false);
        requests.ClearItem(id);
        logger.LogInformation("Deleted an audiobook on request of a user; files left: {Left}", left);
        return left ? Json(new { filesLeft = true }) : NoContent();
    }

    /// <summary>Saves the position every few seconds. A session Audiobookshelf lost (restart, long pause) is opened again.</summary>
    [HttpPost("sessions/{id}/sync")]
    public async Task<ActionResult> Sync(string id, CancellationToken cancel) => await Report(id, "sync", cancel).ConfigureAwait(false);

    [HttpPost("sessions/{id}/close")]
    public async Task<ActionResult> Close(string id, CancellationToken cancel) => await Report(id, "close", cancel).ConfigureAwait(false);

    /// <summary>
    /// One track, passed through as it comes, with ranges for seeking and without holding the file in memory. Anonymous
    /// because audio elements send no login; the long random id of the playback is the only way in.
    /// </summary>
    [AllowAnonymous]
    [AcceptVerbs("GET", "HEAD", Route = "stream/{id}/{index:int:range(0,9999)}")]
    public async Task<ActionResult> Stream(string id, int index, CancellationToken cancel)
    {
        if (listening.Find(id) is not { } playback || !playback.Tracks.Contains(index))
        {
            return NotFound();
        }

        var session = playback.AbsSessionId;
        var response = await Track(session, index, cancel).ConfigureAwait(false);
        if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
        {
            response.Dispose();
            response = await Track(await Reopen(playback, session, cancel).ConfigureAwait(false), index, cancel).ConfigureAwait(false);
        }

        using (response)
        {
            Response.StatusCode = (int)response.StatusCode;
            if (!response.IsSuccessStatusCode)
            {
                return new EmptyResult();
            }

            var content = response.Content.Headers;
            Response.ContentType = content.ContentType?.ToString() ?? "application/octet-stream";
            Response.ContentLength = content.ContentLength;
            Response.Headers.AcceptRanges = "bytes";
            Response.Headers.CacheControl = "private, no-store";
            if (content.ContentRange is { } range)
            {
                Response.Headers.ContentRange = range.ToString();
            }

            if (Request.Method == "GET")
            {
                await using var body = await response.Content.ReadAsStreamAsync(cancel).ConfigureAwait(false);
                await body.CopyToAsync(Response.Body, cancel).ConfigureAwait(false);
            }

            return new EmptyResult();
        }
    }

    private async Task<HttpResponseMessage> Track(string session, int index, CancellationToken cancel)
    {
        // The public track route of Audiobookshelf needs no key; its session id stays on the server.
        using var request = Upstream.Request(new HttpMethod(Request.Method), $"{Audiobookshelf.Server.Url}/public/session/{session}/track/{index}", null);
        if (Request.Headers.Range.Count > 0)
        {
            request.Headers.TryAddWithoutValidation("Range", Request.Headers.Range.ToString());
        }

        try
        {
            return await Upstream.Client(factory, Timeout.InfiniteTimeSpan).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancel).ConfigureAwait(false);
        }
        catch (HttpRequestException)
        {
            throw Upstream.Unreachable("Audiobookshelf");
        }
    }

    private async Task<ActionResult> Report(string id, string action, CancellationToken cancel)
    {
        var playback = listening.Find(id, Me.Id) ?? throw new UserException(StatusCodes.Status404NotFound, "Die Wiedergabe ist beendet");
        var position = await Body<ProgressRequest>().ConfigureAwait(false);
        var body = new JsonObject { ["currentTime"] = Check(position.CurrentTime ?? -1, 1_000_000), ["timeListened"] = Check(position.TimeListened ?? 0, 86_400) };
        var session = playback.AbsSessionId;
        var answer = await abs.Send(Me, HttpMethod.Post, $"session/{session}/{action}", body, cancel).ConfigureAwait(false);
        if (answer.Status == StatusCodes.Status404NotFound && action == "sync")
        {
            session = await Reopen(playback, session, cancel).ConfigureAwait(false);
            answer = await abs.Send(Me, HttpMethod.Post, $"session/{session}/sync", body, cancel).ConfigureAwait(false);
        }
        else if (answer.Status == StatusCodes.Status404NotFound)
        {
            // Closing a session Audiobookshelf already forgot: the position is stored directly.
            answer = await abs.Send(Me, HttpMethod.Patch, $"me/progress/{playback.ItemId}", new JsonObject { ["currentTime"] = body["currentTime"]!.DeepClone() }, cancel).ConfigureAwait(false);
        }

        if (action == "close")
        {
            listening.End(id);
        }

        return answer.Ok ? NoContent() : Message(StatusCodes.Status502BadGateway, $"Audiobookshelf: Fehler {answer.Status}");
    }

    /// <summary>
    /// Opens the Audiobookshelf session again after it answered 404 for the dead one. Calls at the same time (several
    /// ranges, a sync) wait for the first and use its session: each new one would end the one before for this device.
    /// </summary>
    private async Task<string> Reopen(Playback playback, string dead, CancellationToken cancel)
    {
        await playback.Reopening.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            if (playback.AbsSessionId == dead)
            {
                playback.AbsSessionId = Upstream.Text((await Open(playback.User, playback.ItemId, playback.Device, cancel).ConfigureAwait(false))["id"])!;
                logger.LogInformation("Reopened an Audiobookshelf session for a playback");
            }

            return playback.AbsSessionId;
        }
        finally
        {
            playback.Reopening.Release();
        }
    }

    private async Task<JsonNode> Open(Person user, string itemId, string device, CancellationToken cancel)
    {
        var body = new JsonObject
        {
            ["deviceInfo"] = new JsonObject { ["deviceId"] = device, ["clientName"] = "Burrow Cinema", ["clientVersion"] = "1" },
            ["forceDirectPlay"] = true,
            ["mediaPlayer"] = "Burrow Cinema",
        };
        var session = await abs.Call(user, HttpMethod.Post, $"items/{Uri.EscapeDataString(itemId)}/play", body, cancel).ConfigureAwait(false);
        return Upstream.Text(session?["id"]) is null ? throw new UserException(StatusCodes.Status502BadGateway, "Audiobookshelf hat die Wiedergabe nicht gestartet") : session!;
    }

    /// <summary>A book with audio the user may see, or 404 (also for podcasts and ebooks, unless any book will do).</summary>
    private async Task<JsonNode> Book(string id, CancellationToken cancel, bool withoutAudio = false)
    {
        if (!Audiobookshelf.IsId(id))
        {
            throw new UserException(StatusCodes.Status404NotFound, "Hörbuch nicht gefunden");
        }

        var item = await abs.Call(Me, HttpMethod.Get, $"items/{id}?expanded=1&include=progress", null, cancel).ConfigureAwait(false);
        return item is not null && Upstream.Text(item["mediaType"]) == "book" && (withoutAudio || Audiobookshelf.HasAudio(item))
            ? item
            : throw new UserException(StatusCodes.Status404NotFound, "Hörbuch nicht gefunden");
    }

    private async Task<JsonArray> Summaries(JsonArray? items, CancellationToken cancel)
    {
        var me = await abs.Call(Me, HttpMethod.Get, "me", null, cancel).ConfigureAwait(false);
        var progress = (me?["mediaProgress"] as JsonArray ?? [])
            .Where(p => p?["episodeId"] is null && Upstream.Text(p?["libraryItemId"]) is not null)
            .DistinctBy(p => Upstream.Text(p!["libraryItemId"]))
            .ToDictionary(p => Upstream.Text(p!["libraryItemId"])!, p => p);
        return new JsonArray([.. (items ?? []).OfType<JsonNode>().Where(Audiobookshelf.HasAudio).Select(item => Summary(item, progress.GetValueOrDefault(Upstream.Text(item["id"]) ?? string.Empty)))]);
    }

    private JsonObject Summary(JsonNode item, JsonNode? progress)
    {
        var id = Upstream.Text(item["id"])!;
        var media = item["media"];
        var metadata = media?["metadata"];
        return new JsonObject
        {
            ["id"] = id,
            ["title"] = Upstream.Text(metadata?["title"]),
            ["subtitle"] = Upstream.Text(metadata?["subtitle"]),
            ["author"] = Upstream.Text(metadata?["authorName"]),
            ["narrator"] = Upstream.Text(metadata?["narratorName"]),
            ["series"] = Upstream.Text(metadata?["seriesName"]),
            ["language"] = Upstream.Text(metadata?["language"]),
            ["duration"] = Upstream.Number(media?["duration"]),
            ["cover"] = $"{Base}/covers/{Me.Id}/{id}/{Sign(Me.Id, id)}",
            ["missing"] = Audiobookshelf.IsMissing(item) ? true : null,
            ["progress"] = progress is null ? null : new JsonObject
            {
                ["currentTime"] = Upstream.Number(progress["currentTime"]) ?? 0,
                ["progress"] = Upstream.Number(progress["progress"]) ?? 0,
                ["isFinished"] = progress["isFinished"]?.GetValue<bool>() == true,
                ["lastUpdate"] = Upstream.Number(progress["lastUpdate"]),
            },
        };
    }

    private static JsonArray Chapters(JsonNode? chapters) => new([.. (chapters as JsonArray ?? []).Select(c => new JsonObject
    {
        ["start"] = Upstream.Number(c?["start"]), ["end"] = Upstream.Number(c?["end"]), ["title"] = Upstream.Text(c?["title"]),
    })]);

    private static JsonArray Names(JsonNode? people) => new([.. (people as JsonArray ?? []).Select(p => JsonValue.Create(Upstream.Text(p?["name"])))]);

    private static double Check(double value, double max) =>
        double.IsFinite(value) && value >= 0 && value <= max ? value : throw new UserException(StatusCodes.Status400BadRequest, "Ungültige Anfrage");

    /// <summary>The Jellyfin device as Audiobookshelf sees it, so each device has its own session.</summary>
    private string Device()
    {
        var device = User.FindFirstValue("Jellyfin-DeviceId") ?? string.Empty;
        return "burrow-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"{Me.Id}/{device}")))[..24].ToLowerInvariant();
    }

    private static string Sign(string userId, string itemId)
    {
        var config = Plugin.Instance!.Configuration;
        lock (SecretGate)
        {
            if (config.CoverSecret.Length == 0)
            {
                config.CoverSecret = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
                Plugin.Instance.SaveConfiguration();
            }
        }

        var hash = HMACSHA256.HashData(Convert.FromBase64String(config.CoverSecret), Encoding.UTF8.GetBytes($"{userId}/{itemId}"));
        return Convert.ToBase64String(hash, 0, 16).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }
}
