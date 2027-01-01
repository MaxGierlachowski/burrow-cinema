using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record NewAudiobook(string? WorkId, string? Title, string? Author, string? Language, string? Cover, int? Year, string? Series, string? SeriesPosition);

public sealed record GrabRequest(long ReleaseId);

/// <summary>
/// Searching and requesting audiobooks through Shelfarr. Every user sees, cancels and grabs only their own requests
/// (an admin all of them); the plugin knows whose a request is, Shelfarr does not.
/// </summary>
[Authorize]
[Route("BurrowCinema/Audiobooks")]
[RequestSizeLimit(16_384)]
public partial class AudiobookRequestsController(Shelfarr shelfarr, Audiobookshelf abs, AudiobookRequests requests) : BurrowController
{
    /// <summary>When a finished request was last matched against the library, so the search does not run on every list.</summary>
    private static readonly ConcurrentDictionary<long, DateTimeOffset> Matched = new();

    /// <summary>Shelfarr's states in which a request is over without a book.</summary>
    private static readonly string[] Ended = ["failed", "not_found"];

    /// <summary>
    /// Books to request. Each says whether it is already requested or in the library, and what helps to tell equal titles
    /// apart: author, year, series, publishers of editions, where the entry comes from. Hits that fit the words and have
    /// an author and a cover come first; entries with the same title, author and year are one hit (the first one's work).
    /// </summary>
    [HttpGet("search")]
    public async Task<ActionResult> Search(string? q, int limit = 20, CancellationToken cancel = default)
    {
        var text = q?.Trim() ?? string.Empty;
        if (text.Length is 0 or > 200)
        {
            return Message(StatusCodes.Status400BadRequest, "Suchbegriff fehlt");
        }

        var found = await shelfarr.Call(HttpMethod.Get, $"search?q={Uri.EscapeDataString(text)}&limit={Math.Clamp(limit, 1, 20)}", null, cancel).ConfigureAwait(false);
        var library = await Library(text, cancel).ConfigureAwait(false);
        var words = Matching.Normalize(text).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var hits = (found?["results"] as JsonArray ?? []).OfType<JsonNode>()
            .Where(result => result["available_book_types"] is not JsonArray types || types.Any(type => Upstream.Text(type) == "audiobook"))
            .Select((result, index) => (Result: result, Index: index, Fit: Fit(result, words)))
            .OrderByDescending(hit => hit.Fit.Level)
            .ThenBy(hit => hit.Fit.Extra)
            .ThenByDescending(hit => Upstream.Text(hit.Result["author"]) is { Length: > 0 })
            .ThenByDescending(hit => Upstream.Text(hit.Result["cover_url"]) is { Length: > 0 })
            .ThenBy(hit => hit.Index)
            .GroupBy(hit => Twin(hit.Result) ?? $"#{hit.Index}")
            .Select(group => View(group.First().Result, group.Count() - 1, library));
        return Json(hits);
    }

    /// <summary>
    /// Known audiobook recordings of a work, from Audiobookshelf's own metadata search (Audible of the language). Only
    /// recordings with the same title and author count; nothing rather than something wrong. Without Audiobookshelf, a
    /// language without an Audible shop or an answer within a few seconds, the list is empty.
    /// </summary>
    [HttpGet("editions")]
    public async Task<ActionResult> Editions(string? title, string? author, string? language, CancellationToken cancel)
    {
        (title, author) = (title?.Trim() ?? string.Empty, author?.Trim() ?? string.Empty);
        if (title.Length is 0 or > 300 || author.Length is 0 or > 300 || !Audiobookshelf.IsSetUp || language is null || !Shops.TryGetValue(language, out var shop))
        {
            return Json(Array.Empty<object>());
        }

        var key = $"{shop}\n{Matching.Normalize(title)}\n{Matching.Normalize(author)}";
        if (!Known.TryGetValue(key, out var known) || DateTimeOffset.UtcNow - known.At > TimeSpan.FromHours(12))
        {
            using var soon = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            soon.CancelAfter(TimeSpan.FromSeconds(8));
            JsonArray? answer;
            try
            {
                var path = $"search/books?provider={shop}&title={Uri.EscapeDataString(title)}&author={Uri.EscapeDataString(author)}";
                answer = await abs.Call(Me, HttpMethod.Get, path, null, soon.Token).ConfigureAwait(false) as JsonArray;
            }
            catch (Exception e) when (e is UserException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
            {
                return Json(Array.Empty<object>()); // not cached: next time it may answer
            }

            var recordings = new JsonArray([.. (answer ?? []).OfType<JsonNode>()
                .Where(r => Matching.SameTitle(Upstream.Text(r["title"]) ?? string.Empty, title) && Matching.SameAuthor(Upstream.Text(r["author"]), author))
                .Where(r => Matching.LanguageCode(Upstream.Text(r["language"])) is not { } code || Matching.SameLanguage(code, language))
                .Take(5)
                .Select(Recording)]);
            if (Known.Count > 200)
            {
                Known.Clear();
            }

            known = Known[key] = (DateTimeOffset.UtcNow, recordings);
        }

        return Json(known.Recordings);
    }

    /// <summary>Audible's shops by language, as Audiobookshelf names them as providers.</summary>
    private static readonly Dictionary<string, string> Shops = new()
    {
        ["de"] = "audible.de", ["en"] = "audible", ["fr"] = "audible.fr", ["it"] = "audible.it", ["es"] = "audible.es", ["ja"] = "audible.jp",
    };

    /// <summary>Recordings found lately, so opening a hit twice asks once.</summary>
    private static readonly ConcurrentDictionary<string, (DateTimeOffset At, JsonArray Recordings)> Known = new();

    private static JsonObject Recording(JsonNode r) => new()
    {
        ["title"] = Upstream.Text(r["title"]),
        ["subtitle"] = Upstream.Text(r["subtitle"]),
        ["author"] = Upstream.Text(r["author"]),
        ["narrator"] = Upstream.Text(r["narrator"]),
        ["publisher"] = Upstream.Text(r["publisher"]),
        ["year"] = Upstream.Text(r["publishedYear"]),
        ["cover"] = Web(Upstream.Text(r["cover"])),
        ["description"] = Upstream.Text(r["descriptionPlain"]) ?? Upstream.Text(r["description"]),
        ["language"] = Matching.LanguageCode(Upstream.Text(r["language"])),
        // Audible gives minutes, 0 when unknown.
        ["duration"] = Upstream.Number(r["duration"]) is > 0 and var minutes ? minutes * 60 : null,
        ["abridged"] = r["abridged"]?.GetValueKind() == System.Text.Json.JsonValueKind.True ? true : null,
    };

    /// <summary>
    /// How well a hit fits the search. Level 3: the title is the search, also when the search adds the hit's author.
    /// Level 2: the same up to a subtitle or a volume number. Level 1: every word starts a word of title or author,
    /// with Extra the title words the search does not name. Extra stays 0 when the search names no whole title word (the
    /// start of a title, an author), so Shelfarr's order holds there as before.
    /// </summary>
    private static (int Level, int Extra) Fit(JsonNode result, string[] words)
    {
        string[] Words(string text) => Matching.Normalize(text).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var text = Upstream.Text(result["title"]) ?? string.Empty;
        var (title, author) = (Words(text), Words(Upstream.Text(result["author"]) ?? string.Empty));
        var rest = words.Where(word => !author.Contains(word)).ToArray();
        string[][] searches = rest.Length < words.Length && rest.Length > 0 ? [words, rest] : [words];
        if (searches.Any(title.SequenceEqual))
        {
            return (3, 0);
        }

        var main = Words(Subtitle().Split(text, 2)[0]);
        bool Volume(string[] search) => title.Take(search.Length).SequenceEqual(search) && title.Length - search.Length is 1 or 2 && title.Skip(search.Length).Any(word => word.Any(char.IsDigit));
        if (searches.Any(search => main.SequenceEqual(search) || Volume(search)))
        {
            return (2, 0);
        }

        var all = $" {string.Join(' ', title.Concat(author))}";
        if (!words.All(word => all.Contains($" {word}", StringComparison.Ordinal)))
        {
            return (0, 0);
        }

        var named = title.Count(words.Contains);
        return (1, named == 0 ? 0 : title.Length - named);
    }

    [GeneratedRegex(@":|\s[-\u2013\u2014]\s|\(")]
    private static partial Regex Subtitle();

    /// <summary>The key of obvious twins: same title, author and year, all known. Null keeps the hit on its own.</summary>
    private static string? Twin(JsonNode result)
    {
        var (title, author, year) = (Matching.Normalize(Upstream.Text(result["title"]) ?? string.Empty), Matching.Normalize(Upstream.Text(result["author"]) ?? string.Empty), result["year"]?.ToString());
        return title.Length == 0 || author.Length == 0 || string.IsNullOrEmpty(year) ? null : $"{title}\n{author}\n{year}";
    }

    private JsonObject View(JsonNode result, int twins, List<Candidate> library)
    {
        var (workId, title, author) = (Upstream.Text(result["work_id"]) ?? string.Empty, Upstream.Text(result["title"]) ?? string.Empty, Upstream.Text(result["author"]));
        var sources = (result["sources"] as JsonArray ?? []).OfType<JsonNode>()
            .Select(source => (Name: Upstream.Text(source["source_name"]), Url: Web(Upstream.Text(source["source_url"]))))
            .Where(source => source.Name is not null)
            .DistinctBy(source => source.Name)
            .ToList();
        if (sources.Count == 0 && Upstream.Text(result["source_name"]) is { } name)
        {
            sources.Add((name, Web(Upstream.Text(result["source_url"]))));
        }

        var publishers = (result["editions"] as JsonArray ?? []).Select(edition => Upstream.Text(edition?["publisher"])).OfType<string>().Distinct().Take(3);
        return new JsonObject
        {
            ["workId"] = workId,
            ["title"] = title,
            ["author"] = author,
            ["year"] = result["year"]?.DeepClone(),
            ["cover"] = Upstream.Text(result["cover_url"]),
            ["series"] = Upstream.Text(result["series_name"]),
            ["seriesPosition"] = result["series_position"]?.ToString(),
            ["publishers"] = new JsonArray([.. publishers.Select(p => JsonValue.Create(p))]),
            ["sources"] = new JsonArray([.. sources.Select(source => new JsonObject { ["name"] = source.Name, ["url"] = source.Url })]),
            ["hasAudiobook"] = result["has_audiobook"]?.GetValueKind() == System.Text.Json.JsonValueKind.True ? true : null,
            ["twins"] = twins > 0 ? twins : null,
            ["requests"] = new JsonArray([.. requests.ForWork(workId).Where(r => !r.Cancelled).Select(r => new JsonObject
            {
                ["id"] = r.UserId == Me.Id ? r.Id : null, ["language"] = r.Language, ["mine"] = r.UserId == Me.Id,
            })]),
            ["inLibrary"] = new JsonArray([.. Matching.Same(library, title, author).Select(c => new JsonObject { ["id"] = c.Id, ["language"] = Matching.LanguageCode(c.Language) })]),
        };
    }

    /// <summary>Only web addresses are passed on, to open in a browser.</summary>
    private static string? Web(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" && url!.Length < 1000 ? url : null;

    /// <summary>Requests an audiobook in one language. Refused when it is already requested or in the library.</summary>
    [HttpPost("requests")]
    public async Task<ActionResult> Create(CancellationToken cancel)
    {
        var book = await Body<NewAudiobook>().ConfigureAwait(false);
        var (workId, title, author) = (book.WorkId?.Trim() ?? string.Empty, book.Title?.Trim() ?? string.Empty, book.Author?.Trim());
        if (!WorkId().IsMatch(workId) || title.Length is 0 or > 300 || author?.Length > 300)
        {
            return Message(StatusCodes.Status400BadRequest, "Titel fehlt");
        }

        if (!Matching.IsLanguage(book.Language))
        {
            return Message(StatusCodes.Status400BadRequest, "Bitte eine Sprache wählen");
        }

        var cover = Uri.TryCreate(book.Cover, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" && book.Cover!.Length < 1000 ? book.Cover : null;
        await RefuseDuplicate(workId, title, author, book.Language!, cancel).ConfigureAwait(false);

        var body = new JsonObject
        {
            ["work_id"] = workId, ["book_type"] = "audiobook", ["title"] = title, ["author"] = author, ["language"] = book.Language,
            ["cover_url"] = cover, ["year"] = book.Year, ["series"] = book.Series, ["series_position"] = book.SeriesPosition,
            ["external_source"] = "burrow-cinema", ["notes"] = $"Burrow Cinema: {Me.Name}",
        };
        JsonNode? created;
        try
        {
            created = await shelfarr.Call(HttpMethod.Post, "requests", body, cancel).ConfigureAwait(false);
        }
        catch (UserException error) when (error.Message == Shelfarr.InLibrary)
        {
            // Not in Audiobookshelf (checked above), but Shelfarr still has the book as downloaded, e.g. after it was
            // deleted. Its API cannot undo that; an admin removes the book in Shelfarr's library first.
            throw new UserException(StatusCodes.Status409Conflict, "Shelfarr führt das Hörbuch noch als vorhanden. Ein Admin muss es in Shelfarr unter Bibliothek entfernen, dann geht die Anfrage");
        }

        var made = created?["requests"]?[0] ?? throw new UserException(StatusCodes.Status502BadGateway, "Shelfarr hat keine Anfrage angelegt");
        var stored = new StoredRequest(made["id"]!.GetValue<long>(), Me.Id, Me.Name, workId, title, author, book.Language!, cover, book.Year, null, false, Database.Now);
        requests.Add(stored);
        return Json(View(stored, made), StatusCodes.Status201Created);
    }

    /// <summary>The user's requests with their state in Shelfarr; an admin may ask for everyone's.</summary>
    [HttpGet("requests")]
    public async Task<ActionResult> List(bool all = false, CancellationToken cancel = default)
    {
        var mine = requests.List(all && IsAdmin ? null : Me.Id);
        var known = (await shelfarr.Call(HttpMethod.Get, "requests?limit=100", null, cancel).ConfigureAwait(false))?["requests"] as JsonArray ?? [];
        var states = known.OfType<JsonNode>().ToDictionary(r => r["id"]!.GetValue<long>());
        var views = new JsonArray();
        var lookups = 0;
        foreach (var request in mine)
        {
            // Older requests than the newest hundred are asked one by one, a few per list.
            var state = states.GetValueOrDefault(request.Id) ?? (request.Cancelled || lookups++ >= 10 ? null : await State(request.Id, cancel).ConfigureAwait(false));
            views.Add(await Linked(request, state, cancel).ConfigureAwait(false));
        }

        return Json(views);
    }

    [HttpGet("requests/{id:long}")]
    public async Task<ActionResult> Get(long id, CancellationToken cancel)
    {
        var request = Own(id);
        return Json(await Linked(request, await State(id, cancel).ConfigureAwait(false), cancel).ConfigureAwait(false));
    }

    [HttpDelete("requests/{id:long}")]
    public async Task<ActionResult> Cancel(long id, CancellationToken cancel)
    {
        var request = Own(id);
        var state = await shelfarr.Call(HttpMethod.Delete, $"requests/{id}", null, cancel).ConfigureAwait(false);
        requests.SetCancelled(id);
        return Json(View(request with { Cancelled = true }, state));
    }

    /// <summary>The releases Shelfarr found, for a request that waits for someone to choose (auto select off).</summary>
    [HttpGet("requests/{id:long}/releases")]
    public async Task<ActionResult> Releases(long id, CancellationToken cancel)
    {
        Own(id);
        var found = await shelfarr.Call(HttpMethod.Get, $"requests/{id}/search_results", null, cancel).ConfigureAwait(false);
        return Json((found?["search_results"] as JsonArray ?? []).OfType<JsonNode>().Select(release => new JsonObject
        {
            ["id"] = release["id"]?.DeepClone(),
            ["title"] = Upstream.Text(release["title"]),
            ["indexer"] = Upstream.Text(release["indexer"]),
            ["seeders"] = release["seeders"]?.DeepClone(),
            ["size"] = release["size_bytes"]?.DeepClone(),
            ["language"] = Upstream.Text(release["detected_language"]),
            ["confidence"] = release["confidence_score"]?.DeepClone(),
            ["status"] = Upstream.Text(release["status"]),
            ["downloadable"] = release["downloadable"]?.DeepClone(),
            ["blocklisted"] = release["blocklisted"]?.DeepClone(),
        }));
    }

    [HttpPost("requests/{id:long}/grab")]
    public async Task<ActionResult> Grab(long id, CancellationToken cancel)
    {
        var request = Own(id);
        var grab = await Body<GrabRequest>().ConfigureAwait(false);
        var state = await shelfarr.Call(HttpMethod.Post, $"requests/{id}/grab", new JsonObject { ["search_result_id"] = grab.ReleaseId }, cancel).ConfigureAwait(false);
        return Json(View(request, state));
    }

    /// <summary>The request, when it belongs to the user (or the user is an admin). Others' requests do not exist for them.</summary>
    private StoredRequest Own(long id) =>
        requests.Get(id) is { } request && (request.UserId == Me.Id || IsAdmin) ? request : throw new UserException(StatusCodes.Status404NotFound, "Anfrage nicht gefunden");

    private async Task<JsonNode?> State(long id, CancellationToken cancel)
    {
        try
        {
            return await shelfarr.Call(HttpMethod.Get, $"requests/{id}", null, cancel).ConfigureAwait(false);
        }
        catch (UserException error) when (error.Status == StatusCodes.Status404NotFound)
        {
            return null;
        }
    }

    private async Task RefuseDuplicate(string workId, string title, string? author, string language, CancellationToken cancel)
    {
        foreach (var other in requests.ForWork(workId).Where(r => !r.Cancelled && Matching.SameLanguage(r.Language, language)))
        {
            var state = Upstream.Text((await State(other.Id, cancel).ConfigureAwait(false))?["status"]);
            // A finished request only blocks while its book is in the library; the check below looks at that.
            if (state is not null && !Ended.Contains(state) && state != "completed")
            {
                throw new UserException(StatusCodes.Status409Conflict, other.UserId == Me.Id ? "Du hast dieses Hörbuch schon angefragt" : "Dieses Hörbuch hat schon jemand angefragt");
            }
        }

        var library = await Library(title, cancel).ConfigureAwait(false);
        if (Matching.Same(library, title, author).Any(item => Matching.LanguageCode(item.Language) is { } code && Matching.SameLanguage(code, language)))
        {
            throw new UserException(StatusCodes.Status409Conflict, "Das Hörbuch ist schon in der Bibliothek");
        }
    }

    /// <summary>Books in Audiobookshelf for the text; empty without Audiobookshelf or when it does not answer.</summary>
    private async Task<List<Candidate>> Library(string text, CancellationToken cancel)
    {
        if (!Audiobookshelf.IsSetUp)
        {
            return [];
        }

        try
        {
            return (await abs.Search(Me, text, 20, cancel).ConfigureAwait(false)).Select(Matching.Read).ToList();
        }
        catch (UserException)
        {
            return [];
        }
    }

    /// <summary>The view, after linking a finished request to its book when exactly one book fits.</summary>
    private async Task<JsonObject> Linked(StoredRequest request, JsonNode? state, CancellationToken cancel)
    {
        var due = !Matched.TryGetValue(request.Id, out var last) || DateTimeOffset.UtcNow - last > TimeSpan.FromMinutes(10);
        if (request.ItemId is null && Upstream.Text(state?["status"]) == "completed" && due)
        {
            Matched[request.Id] = DateTimeOffset.UtcNow;
            if (Matching.Pick(await Library(request.Title, cancel).ConfigureAwait(false), request.Title, request.Author, request.Language) is { } itemId)
            {
                requests.SetItem(request.Id, itemId);
                request = request with { ItemId = itemId };
            }
        }

        return View(request, state);
    }

    private JsonObject View(StoredRequest request, JsonNode? state) => new()
    {
        ["id"] = request.Id,
        ["workId"] = request.WorkId,
        ["title"] = request.Title,
        ["author"] = request.Author,
        ["language"] = request.Language,
        ["cover"] = request.Cover,
        ["year"] = request.Year,
        ["status"] = request.Cancelled ? "cancelled" : Upstream.Text(state?["status"]) ?? "unknown",
        ["attention"] = state?["attention_needed"]?.GetValue<bool>() == true,
        ["issue"] = Upstream.Text(state?["issue_description"]),
        ["itemId"] = request.ItemId,
        ["createdAt"] = request.CreatedAt,
        ["mine"] = request.UserId == Me.Id,
        ["requestedBy"] = request.UserName,
    };

    [GeneratedRegex(@"\A[A-Za-z0-9_]{1,30}:[A-Za-z0-9_.:\-]{1,120}\z")]
    private static partial Regex WorkId();
}
