using System.Text.Json;
using System.Text.Json.Nodes;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Folders: the personal ones in the Jellyfin display preferences, the shared ones in the plugin.</summary>
public sealed partial class McpTools
{
    // The same documents and client as in the apps (shared/jellyfin.ts, prefsPath).
    private const string FolderDocument = "burrowcinema";
    private const string SettingsDocument = "burrowcinema-settings";
    private const string PreferencesClient = "BurrowCinema";

    private sealed record JellyfinUser(string Id, string Name);

    private async Task<T?> ReadPreference<T>(string document, string key)
    {
        var preferences = await Get<JsonObject>($"/DisplayPreferences/{document}", ("client", PreferencesClient)).ConfigureAwait(false);
        var value = (string?)preferences?["CustomPrefs"]?[key];
        return string.IsNullOrEmpty(value) ? default : JsonSerializer.Deserialize<T>(value, BurrowController.Options);
    }

    private async Task<List<Folder>> PersonalFolders() => await ReadPreference<List<Folder>>(FolderDocument, "folders").ConfigureAwait(false) ?? [];

    private async Task SavePersonalFolders(List<Folder> personal)
    {
        var path = $"/DisplayPreferences/{FolderDocument}";
        var preferences = (await Get<JsonObject>(path, ("client", PreferencesClient)).ConfigureAwait(false))!;
        preferences["CustomPrefs"] ??= new JsonObject();
        preferences["CustomPrefs"]!["folders"] = JsonSerializer.Serialize(personal, BurrowController.Options);
        await Jellyfin<object>(HttpMethod.Post, path, preferences, ("client", PreferencesClient)).ConfigureAwait(false);
    }

    /// <summary>All folders of the user, like the apps show them.</summary>
    private async Task<List<Folder>> AllFolders() => [.. await PersonalFolders().ConfigureAwait(false), .. folders.List(Me)];

    /// <summary>The same shape as fromJellyfin in shared/folders.ts.</summary>
    private Title ToTitle(Item item) => new(
        $"jellyfin:{item.Id}",
        "jellyfin",
        item.Id,
        item.Type == "Series" ? "series" : "movie",
        item.Name,
        item.ProductionYear,
        item.CommunityRating,
        item.ImageTags?.ContainsKey("Primary") == true ? $"{publicUrl}/Items/{item.Id}/Images/Primary?maxWidth=400&quality=85" : null);

    private static UserException UnknownFolder(List<Folder> known) =>
        Fail($"Ordner nicht gefunden. Vorhanden: {(known.Count > 0 ? string.Join(", ", known.Select(folder => folder.Name)) : "keine")}");

    private List<string>? SharedWith(Folder folder) => folder.Shared?.Members.Where(member => member.Id != Me.Id).Select(member => member.Name).ToList();

    private async Task<object> ListFolders() =>
        (await AllFolders().ConfigureAwait(false)).ConvertAll(folder => new
        {
            id = folder.Id,
            name = folder.Name,
            sharedWith = SharedWith(folder),
            titles = folder.Items.ConvertAll(item => new { id = item.Id, title = item.Name, year = item.Year, inLibrary = item.Source == "jellyfin" }),
        });

    private async Task<object> AddToFolder()
    {
        var (name, source) = (Text("folder"), Text("source"));
        var inLibrary = source == "library";
        var title = inLibrary ? await LibraryTitle(Text("id")).ConfigureAwait(false) : await WishTitle(source, Text("id")).ConfigureAwait(false);

        var shared = folders.List(Me).Find(folder => Same(folder.Name, name));
        var personal = shared is null ? await PersonalFolders().ConfigureAwait(false) : [];
        var folder = shared ?? personal.Find(folder => Same(folder.Name, name));
        if (folder is null)
        {
            folder = new Folder(Guid.NewGuid().ToString(), name, Database.Now, []);
            personal.Add(folder);
        }

        var added = folder.Items.All(item => item.Key != title.Key);
        if (added)
        {
            folder.Items.Add(title);
            if (shared is null)
            {
                await SavePersonalFolders(personal).ConfigureAwait(false);
            }
            else
            {
                folders.Add(folder.Id, Me, title);
            }
        }

        return new { folder = folder.Name, title = title.Name, added, inLibrary, titles = folder.Items.Count };
    }

    private async Task<Title> LibraryTitle(string id) =>
        await Find(id).ConfigureAwait(false) is { Type: "Movie" or "Series" } item
            ? ToTitle(item)
            : throw Fail("Nur Filme und Serien aus der Bibliothek können in Ordner.");

    /// <summary>A title that is not in the library yet, the same shape as fromArr in shared/folders.ts.</summary>
    private async Task<Title> WishTitle(string kind, string id)
    {
        var found = await Lookup(kind, id).ConfigureAwait(false);
        var poster = found["images"]?.AsArray().FirstOrDefault(image => (string?)image!["coverType"] == "poster")?["remoteUrl"];
        var ratings = found["ratings"];
        var rating = ratings?["tmdb"]?["value"] ?? ratings?["imdb"]?["value"] ?? ratings?["value"];
        var year = (int?)found["year"];
        return new Title(
            $"{kind}:{id}",
            kind,
            id,
            kind == "radarr" ? "movie" : "series",
            (string)found["title"]!,
            year > 0 ? year : null,
            (double?)rating,
            ((string?)poster)?.Replace("/t/p/original/", "/t/p/w342/", StringComparison.Ordinal));
    }

    private async Task<object> ShareFolder()
    {
        var name = Text("folder");
        var members = await FindUsers(Names("with")).ConfigureAwait(false);
        var shared = folders.List(Me).Find(folder => Same(folder.Name, name));
        if (shared is not null && shared.Shared!.Owner.Id != Me.Id)
        {
            throw Fail($"Nur {shared.Shared.Owner.Name} kann ändern, mit wem der Ordner geteilt ist.");
        }

        var personal = shared is null ? await PersonalFolders().ConfigureAwait(false) : [];
        var folder = shared ?? personal.Find(folder => Same(folder.Name, name)) ?? throw UnknownFolder(personal);
        var saved = folders.Share(folder.Id, Me, new ShareRequest(folder.Name, folder.CreatedAt, folder.Items, members));
        if (shared is null)
        {
            // The same move as in the apps: the folder leaves the personal ones and lives in the plugin from now on.
            personal.Remove(folder);
            await SavePersonalFolders(personal).ConfigureAwait(false);
        }

        return new { folder = saved.Name, sharedWith = SharedWith(saved) };
    }

    private async Task<List<Person>> Users()
    {
        List<JellyfinUser>? all;
        try
        {
            all = await Get<List<JellyfinUser>>("/Users").ConfigureAwait(false);
        }
        catch (UserException)
        {
            all = await Get<List<JellyfinUser>>("/Users/Public").ConfigureAwait(false); // when only admins may list everyone
        }

        return all!.Where(user => user.Id != Me.Id).Select(user => new Person(user.Id, user.Name)).ToList();
    }

    private async Task<List<Person>> FindUsers(List<string> names)
    {
        if (names.Count == 0)
        {
            return [];
        }

        var users = await Users().ConfigureAwait(false);
        var unknown = names.Where(name => users.All(user => !Same(user.Name, name))).ToList();
        return unknown.Count == 0
            ? users.Where(user => names.Any(name => Same(user.Name, name))).ToList()
            : throw Fail($"Unbekannte Benutzer: {string.Join(", ", unknown)}. Vorhanden: {string.Join(", ", users.Select(user => user.Name))}");
    }

    private async Task<object> ListUsers() => (await Users().ConfigureAwait(false)).ConvertAll(user => user.Name);
}
