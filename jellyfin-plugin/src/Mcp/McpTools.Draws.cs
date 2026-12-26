using System.Globalization;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Auslosung, with the same rules as in the apps (Draws.cs).</summary>
public sealed partial class McpTools
{
    private static string Iso(long time) => DateTimeOffset.FromUnixTimeMilliseconds(time).ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);

    private long? Time(string name)
    {
        if (Text(name).Length == 0)
        {
            return null;
        }

        return DateTimeOffset.TryParse(Text(name), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var time)
            ? time.ToUnixTimeMilliseconds()
            : throw Fail("Start oder Ende ist kein gültiges Datum (ISO, zum Beispiel 2026-12-01T20:00:00+01:00).");
    }

    private object ListDraws() =>
        draws.List(Me).ConvertAll(draw => new
        {
            id = draw.Id,
            title = draw.Title,
            status = draw.Status,
            source = draw.SourceLabel,
            type = draw.ItemType,
            titles = draw.ItemCount,
            startsAt = Iso(draw.StartsAt),
            endsAt = Iso(draw.EndsAt),
            owner = draw.Owner.Name,
            isOwner = draw.IsOwner,
            participants = draw.Participants.ConvertAll(person => $"{person.Name}: {person.Swiped}/{draw.ItemCount}"),
        });

    private async Task<object> CreateDraw()
    {
        var itemType = Text("type") == "both" ? "Movie,Series" : ItemTypes[Text("type")];
        var (items, source) = Text("source") == "folder"
            ? await FolderTitles().ConfigureAwait(false)
            : await LibraryTitles(itemType).ConfigureAwait(false);
        if (items.Count == 0)
        {
            throw Fail("Für diese Auswahl gibt es keine Titel.");
        }

        var invitees = await FindUsers(Names("invite")).ConfigureAwait(false);
        var startsAt = Time("starts_at") ?? Database.Now;
        var endsAt = Time("ends_at") ?? startsAt + (long)TimeSpan.FromHours(args["duration_hours"]?.GetValue<double>() ?? 24).TotalMilliseconds;
        var draw = draws.Create(Me, new NewDraw(Text("title"), itemType, source, startsAt, endsAt, invitees, items));
        return new
        {
            id = draw.Id,
            title = draw.Title,
            status = draw.Status,
            titles = draw.ItemCount,
            source,
            startsAt = Iso(draw.StartsAt),
            endsAt = Iso(draw.EndsAt),
            participants = draw.Participants.ConvertAll(person => person.Name),
        };
    }

    private async Task<(List<Title> Items, string Source)> FolderTitles()
    {
        var all = await AllFolders().ConfigureAwait(false);
        var folder = all.Find(folder => Same(folder.Name, Text("folder"))) ?? throw UnknownFolder(all);
        return (folder.Items.FindAll(item => Text("type") == "both" || item.Type == Text("type")), folder.Name);
    }

    private async Task<(List<Title> Items, string Source)> LibraryTitles(string itemType)
    {
        var (genre, unwatched) = (Text("genre"), Flag("unwatched_only"));
        var found = await Get<ItemList>(
            "/Items",
            ("includeItemTypes", itemType),
            ("recursive", true),
            ("genres", genre),
            ("filters", unwatched ? "IsUnplayed" : null),
            ("fields", "ProductionYear"),
            ("limit", 2000)).ConfigureAwait(false);
        var source = string.Join(", ", new[] { "Bibliothek", genre, unwatched ? "ungesehen" : string.Empty }.Where(part => part.Length > 0));
        return (found!.Items.ConvertAll(ToTitle), source);
    }

    private object StartDraw()
    {
        var draw = draws.Start(Text("id"), Me);
        return new { id = draw.Id, title = draw.Title, status = draw.Status, endsAt = Iso(draw.EndsAt) };
    }

    private object EndDraw()
    {
        draws.End(Text("id"), Me);
        return new { id = Text("id"), status = "ended" };
    }

    private object DeleteDraw()
    {
        draws.Delete(Text("id"), Me);
        return new { id = Text("id"), deleted = true };
    }

    private object DrawResults()
    {
        var draw = draws.Get(Text("id"), Me);
        var progress = draw.Participants.ConvertAll(person => new { name = person.Name, swiped = person.Swiped, of = draw.ItemCount });
        var summary = new { id = draw.Id, title = draw.Title, status = draw.Status, source = draw.SourceLabel, titles = draw.ItemCount, startsAt = Iso(draw.StartsAt), endsAt = Iso(draw.EndsAt) };
        if (draw.Results is null)
        {
            return new { draw = summary, progress, mySwipes = draw.MySwipes!.Count, note = "Stimmen sind sichtbar, sobald die Auslosung vorbei ist." };
        }

        var items = draw.Items!.ToDictionary(item => item.Key);
        var ranking = draw.Results
            .Where(votes => items.ContainsKey(votes.Key))
            .OrderByDescending(votes => votes.Likes)
            .ThenBy(votes => votes.Count)
            .Select(votes => new
            {
                title = items[votes.Key].Name,
                id = items[votes.Key].Id,
                year = items[votes.Key].Year,
                likes = votes.Likes,
                votes = votes.Count,
                match = votes.Count > 1 && votes.Likes == votes.Count,
            })
            .ToList();
        return new
        {
            draw = summary,
            progress,
            winner = ranking.Find(title => title.likes > 0),
            matches = ranking.FindAll(title => title.match),
            ranking = ranking.Take(30),
            withoutVotes = draw.ItemCount - ranking.Count,
        };
    }

    private object DrawStats()
    {
        var titles = draws.Stats(Me)
            .Select(title => new
            {
                title = title.Title,
                id = title.Id,
                year = title.Year,
                inLibrary = title.Source == "jellyfin",
                likes = title.Likes,
                votes = title.Votes,
                likeRate = (int)Math.Round(100.0 * title.Likes / title.Votes),
                draws = title.Draws,
            })
            .OrderByDescending(title => title.likes)
            .ThenByDescending(title => title.likeRate)
            .ToList();
        return new { finishedDrawTitles = titles.Count, top = titles.Take(Number("limit")) };
    }
}
