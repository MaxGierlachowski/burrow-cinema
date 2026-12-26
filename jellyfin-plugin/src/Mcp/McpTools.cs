using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// The tools of the MCP endpoint, described in tools.json. They act as the Jellyfin user of the connection and call
/// Jellyfin's own API with that login, so Jellyfin's rules apply. Folders, settings and ratings have the same format as in the apps.
/// One instance answers one call.
/// </summary>
public sealed partial class McpTools(IServerApplicationHost host, IHttpClientFactory factory, OAuth oauth, Draws draws, Folders folders)
{
    public static readonly JsonArray List = Load();

    private Connection connection = null!;
    private string publicUrl = string.Empty;
    private JsonObject args = [];
    private CancellationToken cancel;

    private Person Me => connection.User;

    /// <summary>Failures come back as readable text, so the model can react to them.</summary>
    public async Task<(string Text, bool Failed)> Call(Connection user, string address, string name, JsonObject? arguments, CancellationToken cancellation)
    {
        (connection, publicUrl, cancel) = (user, address, cancellation);
        try
        {
            args = ToolArguments.Check(List.FirstOrDefault(tool => (string)tool!["name"]! == name)?["inputSchema"], arguments);
            var result = await Run(name).ConfigureAwait(false);
            return (JsonSerializer.Serialize(result, BurrowController.Options), false);
        }
        catch (UserException error)
        {
            return (error.Message, true);
        }
    }

    private Task<object> Run(string name) => name switch
    {
        "search_library" => SearchLibrary(),
        "browse_library" => BrowseLibrary(),
        "list_genres" => ListGenres(),
        "get_title" => GetTitle(),
        "continue_watching" => ContinueWatching(),
        "next_up" => NextUp(),
        "recently_added" => RecentlyAdded(),
        "my_ratings" => MyRatings(),
        "rate_title" => RateTitle(),
        "set_watched" => SetWatched(),
        "list_folders" => ListFolders(),
        "add_to_folder" => AddToFolder(),
        "share_folder" => ShareFolder(),
        "downloads" => Downloads(),
        "search_requestable" => SearchRequestable(),
        "request_title" => RequestTitle(),
        "list_users" => ListUsers(),
        "list_draws" => Task.FromResult(ListDraws()),
        "create_draw" => CreateDraw(),
        "start_draw" => Task.FromResult(StartDraw()),
        "end_draw" => Task.FromResult(EndDraw()),
        "delete_draw" => Task.FromResult(DeleteDraw()),
        "draw_results" => Task.FromResult(DrawResults()),
        "draw_stats" => Task.FromResult(DrawStats()),
        _ => throw Fail("Dieses Werkzeug gibt es nicht."),
    };

    private string Text(string name) => (string?)args[name] ?? string.Empty;

    private int Number(string name) => args[name]!.GetValue<int>();

    private bool Flag(string name) => args[name]?.GetValue<bool>() == true;

    private List<string> Names(string name) => args[name] is JsonArray names ? names.Select(entry => ((string)entry!).Trim()).ToList() : [];

    private static UserException Fail(string message) => new(StatusCodes.Status400BadRequest, message);

    private static bool Same(string a, string b) => string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);

    private Task<T?> Get<T>(string path, params (string Name, object? Value)[] query) => Jellyfin<T>(HttpMethod.Get, path, null, query);

    private async Task<T?> Jellyfin<T>(HttpMethod method, string path, object? body = null, params (string Name, object? Value)[] query)
    {
        using var response = await Send(method, path, body, [("userId", Me.Id), .. query]).ConfigureAwait(false);
        if (!response.IsSuccessStatusCode)
        {
            throw Fail($"Jellyfin antwortet mit {(int)response.StatusCode}");
        }

        var text = await response.Content.ReadAsStringAsync(cancel).ConfigureAwait(false);
        return text.Length == 0 ? default : JsonSerializer.Deserialize<T>(text, BurrowController.Options);
    }

    private async Task<HttpResponseMessage> Send(HttpMethod method, string path, object? body, IEnumerable<(string Name, object? Value)> query)
    {
        var filled = query.Where(entry => entry.Value is not null and not "").Select(entry => KeyValuePair.Create(entry.Name, Convert.ToString(entry.Value, null)));
        using var request = new HttpRequestMessage(method, host.GetApiUrlForLocalAccess(allowHttps: false) + path + QueryString.Create(filled!));
        request.Headers.TryAddWithoutValidation("Authorization", $"MediaBrowser Token=\"{connection.JellyfinToken}\"");
        if (body is not null)
        {
            request.Content = JsonContent.Create(body, options: BurrowController.Options);
        }

        using var client = factory.CreateClient(NamedClient.Default);
        client.Timeout = TimeSpan.FromMinutes(3);
        var response = await client.SendAsync(request, cancel).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.Unauthorized)
        {
            // Signed out in Jellyfin: the next request is answered with 401 and the client asks for a new login.
            response.Dispose();
            oauth.Revoke(connection);
            throw Fail("Die Jellyfin Anmeldung ist nicht mehr gültig. Bitte Burrow Cinema in Claude neu verbinden.");
        }

        return response;
    }

    private static JsonArray Load()
    {
        using var file = typeof(McpTools).Assembly.GetManifestResourceStream("tools.json")!;
        return JsonNode.Parse(file)!.AsArray();
    }
}
