using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// What users may do in Radarr and Sonarr: only the calls the app makes. Everything else stays closed, above all
/// the settings, which contain the API key itself.
/// </summary>
public static class ArrRules
{
    private static readonly Dictionary<string, Regex> Allowed = new()
    {
        ["GET"] = Paths(
            @"(movie|series)(/\d+)?", "movie/lookup(/tmdb)?", "series/lookup", "episode", "(movie|episode)file", @"episodefile/\d+",
            "tag", "qualityprofile", "rootfolder", "release", "command", "downloadclient",
            "queue/details", "history(/movie|/series)?", "wanted/missing"),
        ["POST"] = Paths("movie", "series", "tag", "release", "command"),
        ["PUT"] = Paths(@"(movie|series)/\d+", "episode/monitor"),
        ["DELETE"] = Paths(@"queue/\d+", @"(movie|episode)file/\d+", @"(movie|series)/\d+"),
    };

    private static readonly string[] Commands = ["MoviesSearch", "SeriesSearch", "SeasonSearch", "EpisodeSearch"];

    /// <summary>What a user may change on a title. The rest, such as its folder, stays as it is.</summary>
    private static readonly string[] Editable = ["monitored", "qualityProfileId", "seasons", "tags"];

    /// <summary>Fields that can carry keys of indexers or details of download clients.</summary>
    private static readonly string[] Private = ["downloadUrl", "magnetUrl", "fields"];

    public static bool IsAllowed(string method, string path) => Allowed.TryGetValue(method, out var paths) && paths.IsMatch(path);

    public static bool IsFile(string path) => path.StartsWith("moviefile/", StringComparison.Ordinal) || path.StartsWith("episodefile/", StringComparison.Ordinal);

    public static bool IsTitle(string path) => Regex.IsMatch(path, @"\A(movie|series)/\d+\z");

    public static bool IsAllowedCommand(JsonNode? body) => Commands.Contains(Text(body?["name"]));

    /// <summary>The title as Radarr or Sonarr has it, with only the editable fields taken from the user.</summary>
    public static JsonNode MergeTitle(JsonNode current, JsonNode? change)
    {
        foreach (var field in Editable)
        {
            if (change?[field] is { } value)
            {
                current[field] = value.DeepClone();
            }
        }

        return current;
    }

    /// <summary>
    /// A request that was just made can be taken back by everyone. That is a title without files, added in the last day.
    /// </summary>
    public static bool IsFreshRequest(JsonNode title)
    {
        var files = title["hasFile"]?.GetValue<bool>() == true || (title["statistics"]?["episodeFileCount"]?.GetValue<int>() ?? 0) > 0;
        return !files && DateTimeOffset.TryParse(Text(title["added"]), out var added) && added > DateTimeOffset.UtcNow.AddDays(-1);
    }

    public static void RemovePrivate(JsonNode? node)
    {
        if (node is JsonArray list)
        {
            foreach (var entry in list)
            {
                RemovePrivate(entry);
            }
        }
        else if (node is JsonObject value)
        {
            foreach (var field in Private)
            {
                value.Remove(field);
            }

            foreach (var (_, child) in value)
            {
                RemovePrivate(child);
            }
        }
    }

    private static string? Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static Regex Paths(params string[] paths) => new($@"\A({string.Join('|', paths)})\z", RegexOptions.Compiled);
}
