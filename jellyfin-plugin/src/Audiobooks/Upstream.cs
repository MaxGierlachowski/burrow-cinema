using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MediaBrowser.Common.Net;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>An answer of Shelfarr or Audiobookshelf. A body that is no JSON (Audiobookshelf's errors are text) is a string.</summary>
public sealed record Answer(int Status, JsonNode? Body)
{
    public bool Ok => Status is >= 200 and < 300;

    /// <summary>A field of a JSON object body; null for any other body, e.g. the page of another app.</summary>
    public JsonNode? this[string name] => Body is JsonObject fields ? fields[name] : null;
}

/// <summary>
/// Calls to Shelfarr and Audiobookshelf. Their keys only ever go into the Authorization header, never into an address,
/// an answer, an error text or a log.
/// </summary>
public static class Upstream
{
    public static HttpClient Client(IHttpClientFactory factory, TimeSpan timeout)
    {
        var client = factory.CreateClient(NamedClient.Default);
        client.Timeout = timeout;
        client.MaxResponseContentBufferSize = 16 << 20;
        return client;
    }

    public static HttpRequestMessage Request(HttpMethod method, string url, string? key, JsonNode? body = null)
    {
        var request = new HttpRequestMessage(method, url);
        if (!string.IsNullOrEmpty(key))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        }

        if (body is not null)
        {
            request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        }

        return request;
    }

    public static async Task<Answer> Send(IHttpClientFactory factory, string app, HttpMethod method, string url, string? key, JsonNode? body, CancellationToken cancel)
    {
        using var request = Request(method, url, key, body);
        using var client = Client(factory, TimeSpan.FromSeconds(30));
        try
        {
            using var response = await client.SendAsync(request, cancel).ConfigureAwait(false);
            var text = await response.Content.ReadAsStringAsync(cancel).ConfigureAwait(false);
            return new Answer((int)response.StatusCode, Parse(text));
        }
        catch (Exception e) when (e is HttpRequestException or UriFormatException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw Unreachable(app);
        }
    }

    public static UserException Unreachable(string app) => new(StatusCodes.Status502BadGateway, $"{app} ist vom Jellyfin Server aus nicht erreichbar");

    /// <summary>The text of a JSON string, or null.</summary>
    public static string? Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    public static double? Number(JsonNode? node) => node is JsonValue value && value.TryGetValue<double>(out var number) ? number : null;

    private static JsonNode? Parse(string text)
    {
        try
        {
            return text.Length == 0 ? null : JsonNode.Parse(text);
        }
        catch (JsonException)
        {
            return JsonValue.Create(text.Length > 300 ? text[..300] : text);
        }
    }
}
