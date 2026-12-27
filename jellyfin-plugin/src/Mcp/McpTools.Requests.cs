using System.Text.Json;
using System.Text.Json.Nodes;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Radarr and Sonarr, through the same way and rules as the apps (ArrController).</summary>
public sealed partial class McpTools
{
    private sealed record LastRequest(int QualityProfileId, string? RootFolderPath);

    private sealed record Settings(Dictionary<string, LastRequest>? LastRequest);

    private static string Label(string kind) => kind == "radarr" ? "Radarr" : "Sonarr";

    private static bool IsSetUp(string kind)
    {
        var config = Plugin.Instance!.Configuration;
        return (kind == "radarr" ? config.Radarr : config.Sonarr).ApiKey.Length > 0;
    }

    private Task<JsonNode> Arr(string kind, string path, params (string Name, object? Value)[] query) => Arr(HttpMethod.Get, kind, path, null, query);

    private async Task<JsonNode> Arr(HttpMethod method, string kind, string path, JsonNode? body, params (string Name, object? Value)[] query)
    {
        if (!IsSetUp(kind))
        {
            throw Fail($"{Label(kind)} ist im Burrow Cinema Plugin von Jellyfin nicht eingerichtet.");
        }

        using var response = await Send(method, $"/BurrowCinema/Arr/{kind}/api/{path}", body, query).ConfigureAwait(false);
        var text = await response.Content.ReadAsStringAsync(cancel).ConfigureAwait(false);
        var answer = text.Length > 0 ? JsonNode.Parse(text) : null;
        if (!response.IsSuccessStatusCode)
        {
            var message = answer is JsonArray { Count: > 0 } errors ? errors[0]?["errorMessage"] : (answer as JsonObject)?["message"];
            throw Fail($"{Label(kind)}: {(string?)message ?? $"Fehler {(int)response.StatusCode}"}");
        }

        return answer ?? new JsonObject();
    }

    /// <summary>A title by its TMDB id (Radarr) or TVDB id (Sonarr).</summary>
    private async Task<JsonObject> Lookup(string kind, string id)
    {
        var found = kind == "radarr"
            ? await Arr(kind, "movie/lookup/tmdb", ("tmdbId", id)).ConfigureAwait(false)
            : (await Arr(kind, "series/lookup", ("term", $"tvdb:{id}")).ConfigureAwait(false)).AsArray().FirstOrDefault();
        return found is JsonObject title && title["title"] is not null ? title : throw Fail("Titel nicht gefunden");
    }

    private async Task<object> Downloads()
    {
        var downloads = new List<object>();
        foreach (var kind in new[] { "radarr", "sonarr" }.Where(IsSetUp))
        {
            try
            {
                var queue = kind == "radarr"
                    ? await Arr(kind, "queue/details", ("includeMovie", "true")).ConfigureAwait(false)
                    : await Arr(kind, "queue/details", ("includeSeries", "true"), ("includeEpisode", "true")).ConfigureAwait(false);
                downloads.AddRange(queue.AsArray().Select(entry => Download(kind, entry!)));
            }
            catch (UserException error)
            {
                downloads.Add(new { source = kind, error = error.Message }); // the other one's downloads still count
            }
        }

        return downloads;
    }

    private static object Download(string kind, JsonNode entry)
    {
        var episode = entry["episode"];
        var state = (string?)entry["trackedDownloadState"];
        var size = (double?)entry["size"] ?? 0;
        return new
        {
            source = kind,
            title = (string?)(entry["movie"]?["title"] ?? entry["series"]?["title"] ?? entry["title"]),
            episode = episode is null ? null : $"S{episode["seasonNumber"]}E{episode["episodeNumber"]}",
            state = state is "importPending" or "importing" ? state : (string?)entry["status"],
            progressPercent = size > 0 ? (int?)Math.Floor((1 - (((double?)entry["sizeleft"] ?? 0) / size)) * 100) : null,
            timeLeft = (string?)entry["timeleft"],
        };
    }

    private async Task<object> SearchRequestable()
    {
        var movie = Text("type") == "movie";
        var found = await Arr(movie ? "radarr" : "sonarr", movie ? "movie/lookup" : "series/lookup", ("term", Text("query"))).ConfigureAwait(false);
        return found.AsArray().Take(15).Select(title => new
        {
            id = title![movie ? "tmdbId" : "tvdbId"]?.ToString(),
            title = (string?)title["title"],
            year = (int?)title["year"],
            alreadyRequested = ((int?)title["id"] ?? 0) > 0,
            overview = (string?)title["overview"] is { Length: > 200 } text ? text[..200] : (string?)title["overview"],
        }).ToList();
    }

    /// <summary>Requests a title like the button in the apps. One that is already there can get another profile and is searched again.</summary>
    private async Task<object> RequestTitle()
    {
        var kind = Text("type") == "movie" ? "radarr" : "sonarr";
        var path = kind == "radarr" ? "movie" : "series";
        var season = (int?)args["season"];
        if (season is not null && kind == "radarr")
        {
            throw Fail("Staffeln gibt es nur bei Serien.");
        }

        // Radarr's lookup by TMDB id never says whether the movie is already added, so its library is asked first.
        var existing = (await Arr(kind, path, (kind == "radarr" ? "tmdbId" : "tvdbId", Text("id"))).ConfigureAwait(false)).AsArray().FirstOrDefault()?.AsObject();
        var title = existing ?? await Lookup(kind, Text("id")).ConfigureAwait(false);

        var profiles = (await Arr(kind, "qualityprofile").ConfigureAwait(false)).AsArray().ToDictionary(profile => (int)profile!["id"]!, profile => (string)profile!["name"]!);
        var wanted = Text("quality_profile");
        var chosen = profiles.Where(profile => wanted.Length > 0 && Same(profile.Value, wanted)).Select(profile => (int?)profile.Key).FirstOrDefault();
        if (wanted.Length > 0 && chosen is null)
        {
            throw Fail($"Profil nicht gefunden. Vorhanden: {string.Join(", ", profiles.Values)}");
        }

        var previous = existing is null ? null : profiles.GetValueOrDefault((int?)existing["qualityProfileId"] ?? 0);
        if (existing is not null && season is null && chosen is null)
        {
            return new
            {
                title = (string?)title["title"],
                alreadyRequested = true,
                qualityProfile = previous,
                hint = "Mit quality_profile lässt sich das Profil wechseln und neu suchen.",
                profiles = profiles.Values,
            };
        }

        if (season is not null)
        {
            SelectSeason(title, season.Value, existing is not null);
        }

        title["monitored"] = true;
        title["tags"] = await Tags(kind, title["tags"]).ConfigureAwait(false);
        if (existing is not null)
        {
            title["qualityProfileId"] = chosen ?? (int?)existing["qualityProfileId"];
            await Arr(HttpMethod.Put, kind, $"{path}/{existing["id"]}", title).ConfigureAwait(false);
            await Search(kind, (int)existing["id"]!, season).ConfigureAwait(false);
        }
        else
        {
            await SetTarget(kind, title, chosen, profiles).ConfigureAwait(false);
            title["addOptions"] = kind == "radarr"
                ? new JsonObject { ["searchForMovie"] = true }
                : season is null
                    ? new JsonObject { ["monitor"] = "all", ["searchForMissingEpisodes"] = true }
                    : new JsonObject { ["searchForMissingEpisodes"] = false };
            var added = await Arr(HttpMethod.Post, kind, path, title).ConfigureAwait(false);
            if (season is not null)
            {
                await Search(kind, (int)added["id"]!, season).ConfigureAwait(false);
            }
        }

        return new
        {
            title = (string?)title["title"],
            season,
            requested = existing is null,
            qualityProfile = profiles.GetValueOrDefault((int?)title["qualityProfileId"] ?? 0),
            previousProfile = previous,
            download = Flag("download"),
            searching = true,
        };
    }

    /// <summary>Monitors the season; the others stay as they are, or off when the series is new.</summary>
    private static void SelectSeason(JsonObject series, int season, bool exists)
    {
        var seasons = series["seasons"]?.AsArray() ?? [];
        if (seasons.All(entry => (int?)entry!["seasonNumber"] != season))
        {
            var known = seasons.Select(entry => (int?)entry!["seasonNumber"]).Where(number => number > 0);
            throw Fail($"Staffel {season} kennt Sonarr nicht. Vorhanden: {string.Join(", ", known)}");
        }

        foreach (var entry in seasons)
        {
            entry!["monitored"] = (int?)entry["seasonNumber"] == season || (exists && (bool?)entry["monitored"] == true);
        }
    }

    /// <summary>Profile and folder of a new title: the given profile, else what the user chose last in the app, else the first.</summary>
    private async Task SetTarget(string kind, JsonObject title, int? chosen, Dictionary<int, string> profiles)
    {
        var last = (await ReadPreference<Settings>(SettingsDocument, "settings").ConfigureAwait(false))?.LastRequest?.GetValueOrDefault(kind);
        var paths = (await Arr(kind, "rootfolder").ConfigureAwait(false)).AsArray().Select(folder => (string)folder!["path"]!).ToList();
        if (profiles.Count == 0 || paths.Count == 0)
        {
            throw Fail($"{Label(kind)} hat kein Qualitätsprofil oder keinen Speicherort.");
        }

        title["qualityProfileId"] = chosen ?? (last is not null && profiles.ContainsKey(last.QualityProfileId) ? last.QualityProfileId : profiles.Keys.First());
        title["rootFolderPath"] = last?.RootFolderPath is { } path && paths.Contains(path) ? path : paths[0];
        if (kind == "radarr")
        {
            title["minimumAvailability"] = "released";
        }
        else
        {
            title["languageProfileId"] = 1;
            title["seasonFolder"] = true;
        }
    }

    /// <summary>The "download" tag decides between a download and streaming on demand; it is created on first use.</summary>
    private async Task<JsonArray> Tags(string kind, JsonNode? current)
    {
        var all = (await Arr(kind, "tag").ConfigureAwait(false)).AsArray();
        var download = (int?)all.FirstOrDefault(tag => Same((string)tag!["label"]!, "download"))?["id"];
        var tags = (current?.AsArray() ?? []).Select(tag => (int)tag!).Where(tag => tag != download).ToList();
        if (Flag("download"))
        {
            download ??= (int)(await Arr(HttpMethod.Post, kind, "tag", new JsonObject { ["label"] = "download" }).ConfigureAwait(false))["id"]!;
            tags.Add(download.Value);
        }

        return JsonSerializer.SerializeToNode(tags)!.AsArray();
    }

    private Task Search(string kind, int id, int? season) => Arr(HttpMethod.Post, kind, "command", kind == "radarr"
        ? new JsonObject { ["name"] = "MoviesSearch", ["movieIds"] = new JsonArray(id) }
        : season is null
            ? new JsonObject { ["name"] = "SeriesSearch", ["seriesId"] = id }
            : new JsonObject { ["name"] = "SeasonSearch", ["seriesId"] = id, ["seasonNumber"] = season });
}
