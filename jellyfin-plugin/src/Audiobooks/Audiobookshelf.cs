using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// The Audiobookshelf account of a Jellyfin user, with the key the plugin uses for it. Own is the account the plugin
/// created for the user, kept while a linked one is in use, so unlinking goes back to it and its progress.
/// </summary>
public sealed record Account(string UserId, string AbsUserId, string KeyId, string Key, bool Linked, string? Own);

/// <summary>
/// Audiobookshelf with one account per Jellyfin user, so progress counts per person, also in the Audiobookshelf app.
/// The admin's key only creates and links these accounts; every call for a user runs with that user's own key.
/// </summary>
public sealed class Audiobookshelf(IHttpClientFactory factory, Database db)
{
    private const string App = "Audiobookshelf";

    /// <summary>Creating and repairing accounts one at a time, so two first calls of a user make one account.</summary>
    private readonly SemaphoreSlim gate = new(1, 1);

    public static ArrServer Server => Plugin.Instance!.Configuration.Audiobookshelf;

    public static bool IsSetUp => Server.ApiKey.Length > 0;

    /// <summary>Calls Audiobookshelf as the user. A key that stopped working is repaired once, never replaced by another account's.</summary>
    public async Task<JsonNode?> Call(Person me, HttpMethod method, string path, JsonNode? body, CancellationToken cancel)
    {
        var answer = await Send(me, method, path, body, cancel).ConfigureAwait(false);
        return answer.Ok ? answer.Body : throw Error(answer);
    }

    /// <summary>Like Call, but hands every answer back, for callers that handle a missing session themselves.</summary>
    public async Task<Answer> Send(Person me, HttpMethod method, string path, JsonNode? body, CancellationToken cancel)
    {
        var account = await Find(me, cancel).ConfigureAwait(false);
        var answer = await Upstream.Send(factory, App, method, Url(path), account.Key, body, cancel).ConfigureAwait(false);
        if (answer.Status != StatusCodes.Status401Unauthorized)
        {
            return answer;
        }

        account = await Repair(me, account, cancel).ConfigureAwait(false);
        answer = await Upstream.Send(factory, App, method, Url(path), account.Key, body, cancel).ConfigureAwait(false);
        return answer.Status == StatusCodes.Status401Unauthorized
            ? throw new UserException(StatusCodes.Status502BadGateway, "Audiobookshelf nimmt den Schlüssel deines Kontos nicht an")
            : answer;
    }

    /// <summary>A raw answer for covers, for the user's account.</summary>
    public async Task<HttpResponseMessage> Open(Person me, string path, CancellationToken cancel)
    {
        var account = await Find(me, cancel).ConfigureAwait(false);
        using var request = Upstream.Request(HttpMethod.Get, Url(path), account.Key);
        try
        {
            return await Upstream.Client(factory, TimeSpan.FromSeconds(30)).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancel).ConfigureAwait(false);
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw Upstream.Unreachable(App);
        }
    }

    public static string Url(string path) => $"{Server.Url}/api/{path}";

    /// <summary>The user's libraries of books; podcasts are left out.</summary>
    public async Task<List<JsonNode>> BookLibraries(Person me, CancellationToken cancel)
    {
        var answer = await Call(me, HttpMethod.Get, "libraries", null, cancel).ConfigureAwait(false);
        return (answer?["libraries"] as JsonArray ?? []).OfType<JsonNode>().Where(library => Upstream.Text(library["mediaType"]) == "book").ToList();
    }

    /// <summary>
    /// Books with audio that match the text, from all book libraries of the user. Audiobookshelf matches books by title
    /// only and authors separately, so the books of the first few matching authors are added.
    /// </summary>
    public async Task<List<JsonNode>> Search(Person me, string text, int limit, CancellationToken cancel)
    {
        var found = new List<JsonNode>();
        foreach (var library in await BookLibraries(me, cancel).ConfigureAwait(false))
        {
            var libraryId = Upstream.Text(library["id"]);
            var path = $"libraries/{libraryId}/search?q={Uri.EscapeDataString(text)}&limit={limit}";
            var answer = await Call(me, HttpMethod.Get, path, null, cancel).ConfigureAwait(false);
            found.AddRange((answer?["book"] as JsonArray ?? []).Select(match => match?["libraryItem"]).OfType<JsonNode>());
            foreach (var author in (answer?["authors"] as JsonArray ?? []).Select(a => Upstream.Text(a?["id"])).Where(IsId).Take(3))
            {
                var books = await Call(me, HttpMethod.Get, $"authors/{author}?include=items&library={libraryId}", null, cancel).ConfigureAwait(false);
                found.AddRange((books?["libraryItems"] as JsonArray ?? []).OfType<JsonNode>());
            }
        }

        return found.Where(HasAudio).DistinctBy(item => Upstream.Text(item["id"])).Take(limit).ToList();
    }

    /// <summary>Audiobookshelf's ids are UUIDs, older ones li_ or aut_ and letters.</summary>
    public static bool IsId(string? id) => id is { Length: > 0 and <= 64 } && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_');

    /// <summary>Audiobookshelf knows the entry but its files are gone (isMissing) or unreadable (isInvalid).</summary>
    public static bool IsMissing(JsonNode item) => item["isMissing"]?.GetValueKind() == System.Text.Json.JsonValueKind.True || item["isInvalid"]?.GetValueKind() == System.Text.Json.JsonValueKind.True;

    /// <summary>Books that are only an ebook have no audio files. A book whose files are gone counts, it is listed as missing.</summary>
    public static bool HasAudio(JsonNode item)
    {
        var media = item["media"];
        return IsMissing(item) || Upstream.Number(media?["numAudioFiles"]) > 0 || Upstream.Number(media?["numTracks"]) > 0
            || media?["tracks"] is JsonArray { Count: > 0 } || media?["audioFiles"] is JsonArray { Count: > 0 };
    }

    /// <summary>Whether the address is Audiobookshelf and the key belongs to an admin, and the version.</summary>
    public async Task<string> Test(ArrServer server, CancellationToken cancel)
    {
        var status = await Upstream.Send(factory, App, HttpMethod.Get, $"{server.Url}/status", null, null, cancel).ConfigureAwait(false);
        if (Upstream.Text(status["app"]) != "audiobookshelf")
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Unter dieser Adresse läuft kein Audiobookshelf");
        }

        var me = await Upstream.Send(factory, App, HttpMethod.Get, $"{server.Url}/api/me", server.ApiKey, null, cancel).ConfigureAwait(false);
        if (!me.Ok)
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Der Audiobookshelf API Key ist ungültig");
        }

        return Upstream.Text(me["type"]) is "admin" or "root"
            ? Upstream.Text(status["serverVersion"]) ?? string.Empty
            : throw new UserException(StatusCodes.Status400BadRequest, "Der Audiobookshelf API Key muss einem Admin gehören");
    }

    /// <summary>The user's account; created on first use.</summary>
    public async Task<Account> Find(Person me, CancellationToken cancel)
    {
        if (!IsSetUp)
        {
            throw new UserException(StatusCodes.Status503ServiceUnavailable, "Audiobookshelf ist im Burrow Cinema Plugin von Jellyfin nicht eingerichtet");
        }

        if (Stored(me.Id) is { } known)
        {
            return known;
        }

        await gate.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            return Stored(me.Id) ?? await Create(me, cancel).ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>All accounts with the Jellyfin user they belong to.</summary>
    public List<Account> Accounts() => db.Query($"SELECT user_id, abs_user_id, key_id, api_key, linked, own_abs_user_id FROM audiobook_accounts WHERE server = {Server.Url}", Read);

    /// <summary>The users of Audiobookshelf, for the admin who links accounts.</summary>
    public async Task<JsonArray> Users(CancellationToken cancel) => (await Admin(HttpMethod.Get, "users", null, cancel).ConfigureAwait(false))?["users"] as JsonArray ?? [];

    /// <summary>
    /// Links a Jellyfin user to an account that already exists, chosen by the admin. Nothing is deleted: the account used
    /// before stays in Audiobookshelf, only the plugin's key for it is switched off.
    /// </summary>
    public async Task Link(Person user, string absUserId, CancellationToken cancel)
    {
        var target = await Admin(HttpMethod.Get, $"users/{Uri.EscapeDataString(absUserId)}", null, cancel, allowMissing: true).ConfigureAwait(false)
            ?? throw new UserException(StatusCodes.Status404NotFound, "Dieses Audiobookshelf Konto gibt es nicht");
        if (Upstream.Text(target["type"]) == "root")
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Das Root Konto von Audiobookshelf wird nicht verknüpft");
        }

        if (Accounts().Any(account => account.UserId != user.Id && (account.AbsUserId == absUserId || account.Own == absUserId)))
        {
            throw new UserException(StatusCodes.Status409Conflict, "Dieses Audiobookshelf Konto ist schon mit einem anderen Jellyfin Benutzer verknüpft");
        }

        await gate.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            var current = Stored(user.Id);
            var own = current?.Linked == false ? current.AbsUserId : current?.Own;
            if (absUserId == own)
            {
                await BackToOwn(user.Id, cancel).ConfigureAwait(false);
                return;
            }

            var (keyId, key) = await Issue(absUserId, cancel).ConfigureAwait(false);
            await SwitchOff(current, cancel).ConfigureAwait(false);
            Store(new Account(user.Id, absUserId, keyId, key, true, own));
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Back to the account the plugin created for the user, with a new key, when it still exists; otherwise a new one
    /// is made on the next use. The linked account stays in Audiobookshelf.
    /// </summary>
    public async Task Unlink(string userId, CancellationToken cancel)
    {
        await gate.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            await BackToOwn(userId, cancel).ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task BackToOwn(string userId, CancellationToken cancel)
    {
        if (Stored(userId) is not { Linked: true } current)
        {
            return;
        }

        await SwitchOff(current, cancel).ConfigureAwait(false);
        var own = current.Own is null ? null : await Admin(HttpMethod.Get, $"users/{Uri.EscapeDataString(current.Own)}", null, cancel, allowMissing: true).ConfigureAwait(false);
        if (own is null)
        {
            db.Run($"DELETE FROM audiobook_accounts WHERE server = {Server.Url} AND user_id = {userId}");
            return;
        }

        var (keyId, key) = await Issue(current.Own!, cancel).ConfigureAwait(false);
        Store(new Account(userId, current.Own!, keyId, key, false, current.Own));
    }

    private static UserException Error(Answer answer) => answer.Status switch
    {
        StatusCodes.Status400BadRequest => new(StatusCodes.Status400BadRequest, "Audiobookshelf versteht die Anfrage nicht"),
        StatusCodes.Status403Forbidden => new(StatusCodes.Status403Forbidden, "Audiobookshelf erlaubt das deinem Konto nicht"),
        StatusCodes.Status404NotFound => new(StatusCodes.Status404NotFound, "Hörbuch nicht gefunden"),
        _ => new(StatusCodes.Status502BadGateway, $"Audiobookshelf: Fehler {answer.Status}"),
    };

    private async Task<Account> Create(Person me, CancellationToken cancel)
    {
        var taken = (await Users(cancel).ConfigureAwait(false)).Select(user => Upstream.Text(user?["username"])?.ToLowerInvariant()).ToHashSet();
        var name = FreeName(me.Name, taken);
        var permissions = new JsonObject
        {
            ["download"] = false, ["update"] = false, ["delete"] = false, ["upload"] = false, ["createEreader"] = false,
            ["accessExplicitContent"] = false, ["accessAllLibraries"] = true, ["accessAllTags"] = true,
        };
        var body = new JsonObject { ["username"] = name, ["password"] = Secret(), ["type"] = "user", ["isActive"] = true, ["permissions"] = permissions };
        var created = await Admin(HttpMethod.Post, "users", body, cancel).ConfigureAwait(false);
        var absUserId = Upstream.Text(created?["user"]?["id"]) ?? throw new UserException(StatusCodes.Status502BadGateway, "Audiobookshelf hat kein Konto angelegt");
        try
        {
            var (keyId, key) = await Issue(absUserId, cancel).ConfigureAwait(false);
            var account = new Account(me.Id, absUserId, keyId, key, false, absUserId);
            Store(account);
            return account;
        }
        catch
        {
            // An account without a key would block the name; it was made a moment ago and holds nothing yet.
            await Admin(HttpMethod.Delete, $"users/{absUserId}", null, CancellationToken.None, allowMissing: true).ConfigureAwait(false);
            throw;
        }
    }

    /// <summary>
    /// After a 401 for the user's key. A key that was revoked is issued again for the same account. An account created
    /// by the plugin that was deleted is created again; one the admin linked has to be linked again.
    /// </summary>
    private async Task<Account> Repair(Person me, Account broken, CancellationToken cancel)
    {
        await gate.WaitAsync(cancel).ConfigureAwait(false);
        try
        {
            if (Stored(me.Id) is { } current && current.Key != broken.Key)
            {
                return current; // repaired by a call at the same time
            }

            var user = await Admin(HttpMethod.Get, $"users/{broken.AbsUserId}", null, cancel, allowMissing: true).ConfigureAwait(false);
            if (user is null)
            {
                if (broken.Linked)
                {
                    throw new UserException(StatusCodes.Status409Conflict, "Dein Audiobookshelf Konto gibt es nicht mehr. Der Admin muss es im Burrow Cinema Plugin neu verknüpfen");
                }

                db.Run($"DELETE FROM audiobook_accounts WHERE server = {Server.Url} AND user_id = {me.Id}");
                return await Create(me, cancel).ConfigureAwait(false);
            }

            if (user["isActive"]?.GetValue<bool>() != true)
            {
                throw new UserException(StatusCodes.Status403Forbidden, "Dein Audiobookshelf Konto ist gesperrt");
            }

            var (keyId, key) = await Issue(broken.AbsUserId, cancel).ConfigureAwait(false);
            await SwitchOff(broken, cancel).ConfigureAwait(false);
            var repaired = broken with { KeyId = keyId, Key = key };
            Store(repaired);
            return repaired;
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<(string Id, string Key)> Issue(string absUserId, CancellationToken cancel)
    {
        var body = new JsonObject { ["name"] = "Burrow Cinema", ["userId"] = absUserId, ["isActive"] = true };
        var created = (await Admin(HttpMethod.Post, "api-keys", body, cancel).ConfigureAwait(false))?["apiKey"];
        return (Upstream.Text(created?["id"]), Upstream.Text(created?["apiKey"])) is (string id, string key)
            ? (id, key)
            : throw new UserException(StatusCodes.Status502BadGateway, "Audiobookshelf hat keinen Schlüssel ausgegeben");
    }

    private async Task SwitchOff(Account? account, CancellationToken cancel)
    {
        if (account is not null)
        {
            await Admin(HttpMethod.Patch, $"api-keys/{account.KeyId}", new JsonObject { ["isActive"] = false }, cancel, allowMissing: true).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// Removes a book with its files (hard delete), with the admin's key: the users' own accounts may not delete. Only
    /// books, never podcasts. Audiobookshelf removes the entry first and then the folder, and only logs when a file could
    /// not be removed. So afterwards the folder is looked up: true when files are left, which a later scan brings back.
    /// </summary>
    public async Task<bool> Remove(string id, CancellationToken cancel)
    {
        var item = await Admin(HttpMethod.Get, $"items/{id}", null, cancel, allowMissing: true).ConfigureAwait(false);
        if (item is null || Upstream.Text(item["mediaType"]) != "book")
        {
            throw new UserException(StatusCodes.Status404NotFound, "Hörbuch nicht gefunden");
        }

        var library = await Admin(HttpMethod.Get, $"libraries/{Upstream.Text(item["libraryId"])}", null, cancel, allowMissing: true).ConfigureAwait(false);
        var folder = Upstream.Text((library?["folders"] as JsonArray ?? []).FirstOrDefault(f => Upstream.Text(f?["id"]) == Upstream.Text(item["folderId"]))?["fullPath"]);
        var answer = await Upstream.Send(factory, App, HttpMethod.Delete, Url($"items/{id}?hard=1"), Server.ApiKey, null, cancel).ConfigureAwait(false);
        if (answer.Status == StatusCodes.Status403Forbidden)
        {
            throw new UserException(StatusCodes.Status502BadGateway, "Der Audiobookshelf API Key im Burrow Cinema Plugin darf nicht löschen. Bitte in Audiobookshelf das Recht Löschen geben oder den Key von root nehmen");
        }

        if (!answer.Ok && answer.Status != StatusCodes.Status404NotFound)
        {
            throw new UserException(StatusCodes.Status502BadGateway, $"Audiobookshelf: Fehler {answer.Status}");
        }

        if (await Admin(HttpMethod.Get, $"items/{id}", null, cancel, allowMissing: true).ConfigureAwait(false) is not null)
        {
            throw new UserException(StatusCodes.Status502BadGateway, "Audiobookshelf hat das Hörbuch nicht gelöscht");
        }

        if (folder is null || Upstream.Text(item["relPath"]) is not { Length: > 0 } relPath)
        {
            return false;
        }

        var left = await Upstream.Send(factory, App, HttpMethod.Post, Url("filesystem/pathexists"), Server.ApiKey, new JsonObject { ["directory"] = relPath, ["folderPath"] = folder }, cancel).ConfigureAwait(false);
        return left.Ok && left["exists"]?.GetValueKind() == System.Text.Json.JsonValueKind.True;
    }

    /// <summary>A call with the admin's key, only for accounts, keys and deleting books. Null for a missing entry when allowed.</summary>
    private async Task<JsonNode?> Admin(HttpMethod method, string path, JsonNode? body, CancellationToken cancel, bool allowMissing = false)
    {
        var answer = await Upstream.Send(factory, App, method, Url(path), Server.ApiKey, body, cancel).ConfigureAwait(false);
        return answer switch
        {
            { Ok: true } => answer.Body,
            { Status: StatusCodes.Status404NotFound } when allowMissing => null,
            { Status: StatusCodes.Status401Unauthorized } => throw new UserException(StatusCodes.Status502BadGateway, "Der Audiobookshelf API Key im Burrow Cinema Plugin ist ungültig"),
            { Status: StatusCodes.Status403Forbidden } => throw new UserException(StatusCodes.Status502BadGateway, "Der Audiobookshelf API Key im Burrow Cinema Plugin muss einem Admin gehören"),
            _ => throw new UserException(StatusCodes.Status502BadGateway, $"Audiobookshelf: Fehler {answer.Status}"),
        };
    }

    /// <summary>The Jellyfin name, or with "-burrow" when an account of that name already exists (maybe the admin's).</summary>
    public static string FreeName(string name, ISet<string?> taken)
    {
        var candidates = new[] { name, $"{name}-burrow" }.Concat(Enumerable.Range(2, 98).Select(n => $"{name}-burrow-{n}"));
        return candidates.FirstOrDefault(candidate => !taken.Contains(candidate.ToLowerInvariant()))
            ?? throw new UserException(StatusCodes.Status409Conflict, "Für dich ist kein freier Name in Audiobookshelf übrig");
    }

    private static string Secret() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));

    private Account? Stored(string userId) => db.Query(
        $"SELECT user_id, abs_user_id, key_id, api_key, linked, own_abs_user_id FROM audiobook_accounts WHERE server = {Server.Url} AND user_id = {userId}", Read).FirstOrDefault();

    private void Store(Account account) => db.Run(
        $"INSERT OR REPLACE INTO audiobook_accounts (server, user_id, abs_user_id, key_id, api_key, linked, own_abs_user_id, created_at) VALUES ({Server.Url}, {account.UserId}, {account.AbsUserId}, {account.KeyId}, {account.Key}, {(account.Linked ? 1 : 0)}, {account.Own}, {Database.Now})");

    private static Account Read(Microsoft.Data.Sqlite.SqliteDataReader row) =>
        new(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetInt32(4) == 1, row.IsDBNull(5) ? null : row.GetString(5));
}
