namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Library, ratings and watched state.</summary>
public sealed partial class McpTools
{
    private const string Fields = "Overview,Genres,ChildCount,ProductionYear";
    private const long TicksPerMinute = TimeSpan.TicksPerMinute;

    private static readonly Dictionary<string, string> ItemTypes = new()
    {
        ["movie"] = "Movie", ["series"] = "Series", ["episode"] = "Episode", ["season"] = "Season",
    };

    private sealed record UserData(bool Played, bool IsFavorite, double? Rating, long PlaybackPositionTicks, int? UnplayedItemCount);

    private sealed record Item(
        string Id,
        string Name,
        string Type,
        int? ProductionYear,
        double? CommunityRating,
        string? Overview,
        List<string>? Genres,
        long? RunTimeTicks,
        string? SeriesName,
        string? SeriesId,
        int? ParentIndexNumber,
        int? IndexNumber,
        int? ChildCount,
        Dictionary<string, string>? ImageTags,
        UserData? UserData)
    {
        public int? Stars => UserData?.Rating is > 0 ? (int)Math.Round(UserData.Rating.Value / 2, MidpointRounding.AwayFromZero) : null;
    }

    private sealed record ItemList(List<Item> Items, int TotalRecordCount);

    /// <summary>What the model sees of a title: compact, with the user's own state.</summary>
    private sealed record Summary(
        string Id,
        string Title,
        string Type,
        string? Series,
        string? Episode,
        int? Year,
        List<string>? Genres,
        double? CommunityRating,
        int? MyStars,
        bool? Watched,
        bool? Favorite,
        long? ResumeAtMinutes,
        int? UnwatchedEpisodes)
    {
        public string? Overview { get; init; }

        public long? RuntimeMinutes { get; init; }

        public int? EpisodeCount { get; init; }

        public List<Summary>? Seasons { get; init; }

        public List<Summary>? Episodes { get; init; }
    }

    private static Summary Describe(Item item)
    {
        var data = item.UserData;
        return new Summary(
            item.Id,
            item.Name,
            item.Type,
            item.SeriesName,
            item is { Type: "Episode", ParentIndexNumber: not null, IndexNumber: not null } ? $"S{item.ParentIndexNumber}E{item.IndexNumber}" : null,
            item.ProductionYear,
            item.Genres is { Count: > 0 } ? item.Genres : null,
            item.CommunityRating is > 0 ? Math.Round(item.CommunityRating.Value, 1) : null,
            item.Stars,
            data?.Played == true ? true : null,
            data?.IsFavorite == true ? true : null,
            data?.PlaybackPositionTicks > 0 ? data.PlaybackPositionTicks / TicksPerMinute : null,
            item.Type is "Series" or "Season" ? data?.UnplayedItemCount : null);
    }

    private static List<Summary> Describe(ItemList? list) => list!.Items.ConvertAll(Describe);

    private async Task<Item?> Find(string id, string? fields = null) =>
        (await Get<ItemList>("/Items", ("ids", id), ("fields", fields)).ConfigureAwait(false))!.Items.FirstOrDefault();

    private async Task<object> SearchLibrary() =>
        Describe(await Get<ItemList>(
            "/Items",
            ("searchTerm", Text("query")),
            ("includeItemTypes", ItemTypes.GetValueOrDefault(Text("type"), "Movie,Series,Episode")),
            ("recursive", true),
            ("limit", Number("limit")),
            ("fields", Fields)).ConfigureAwait(false));

    private async Task<object> BrowseLibrary()
    {
        var sort = Text("sort") switch { "name" => "SortName", "year" => "ProductionYear", "rating" => "CommunityRating", "random" => "Random", _ => "DateCreated" };
        var filter = Text("filter") switch { "unwatched" => "IsUnplayed", "watched" => "IsPlayed", "favorites" => "IsFavorite", _ => null };
        var found = await Get<ItemList>(
            "/Items",
            ("includeItemTypes", ItemTypes[Text("type")]),
            ("recursive", true),
            ("genres", Text("genre")),
            ("filters", filter),
            ("sortBy", sort),
            ("sortOrder", sort == "SortName" ? "Ascending" : "Descending"),
            ("limit", Number("limit")),
            ("fields", Fields)).ConfigureAwait(false);
        return new { total = found!.TotalRecordCount, items = Describe(found) };
    }

    private async Task<object> ListGenres()
    {
        var genres = await Get<ItemList>("/Genres", ("includeItemTypes", ItemTypes[Text("type")]), ("recursive", true), ("sortBy", "SortName")).ConfigureAwait(false);
        return genres!.Items.ConvertAll(genre => genre.Name);
    }

    private async Task<object> GetTitle()
    {
        var item = await Find(Text("id"), Fields).ConfigureAwait(false) ?? throw Fail("Titel nicht gefunden");
        var details = Describe(item) with { Overview = item.Overview, RuntimeMinutes = item.RunTimeTicks / TicksPerMinute };
        if (item.Type == "Series")
        {
            var seasons = await Get<ItemList>($"/Shows/{item.Id}/Seasons", ("fields", "ChildCount")).ConfigureAwait(false);
            return details with { Seasons = seasons!.Items.ConvertAll(season => Describe(season) with { EpisodeCount = season.ChildCount }) };
        }

        if (item is { Type: "Season", SeriesId: not null })
        {
            var episodes = await Get<ItemList>($"/Shows/{item.SeriesId}/Episodes", ("seasonId", item.Id)).ConfigureAwait(false);
            return details with { Episodes = Describe(episodes) };
        }

        return details;
    }

    private async Task<object> ContinueWatching() =>
        Describe(await Get<ItemList>("/UserItems/Resume", ("limit", Number("limit")), ("mediaTypes", "Video"), ("fields", Fields)).ConfigureAwait(false));

    private async Task<object> NextUp() =>
        Describe(await Get<ItemList>("/Shows/NextUp", ("limit", Number("limit")), ("fields", Fields)).ConfigureAwait(false));

    private async Task<object> RecentlyAdded()
    {
        var types = ItemTypes.GetValueOrDefault(Text("type"), "Movie,Series");
        return (await Get<List<Item>>("/Items/Latest", ("includeItemTypes", types), ("limit", Number("limit")), ("fields", Fields)).ConfigureAwait(false))!.ConvertAll(Describe);
    }

    private async Task<object> MyRatings()
    {
        var types = ItemTypes.GetValueOrDefault(Text("type"), "Movie,Season");
        var all = await Get<ItemList>("/Items", ("includeItemTypes", types), ("recursive", true), ("fields", "Genres,ProductionYear"), ("enableImages", false)).ConfigureAwait(false);
        return all!.Items.Where(item => item.Stars is not null).OrderByDescending(item => item.Stars).Select(Describe).ToList();
    }

    private async Task<object> RateTitle()
    {
        var item = await Find(Text("id")).ConfigureAwait(false) ?? throw Fail("Titel nicht gefunden");
        if (item.Type is not ("Movie" or "Season"))
        {
            throw Fail("Bewertet werden Filme und einzelne Staffeln. Mit get_title bekommst du die Staffel ids einer Serie.");
        }

        var stars = Number("stars");
        await Jellyfin<object>(HttpMethod.Post, $"/UserItems/{item.Id}/UserData", new { Rating = stars * 2 }).ConfigureAwait(false);
        return new { id = item.Id, title = item.Type == "Season" ? $"{item.SeriesName} {item.Name}" : item.Name, myStars = stars };
    }

    private async Task<object> SetWatched()
    {
        var watched = Flag("watched");
        await Jellyfin<object>(watched ? HttpMethod.Post : HttpMethod.Delete, $"/UserPlayedItems/{Uri.EscapeDataString(Text("id"))}").ConfigureAwait(false);
        return new { id = Text("id"), watched };
    }
}
