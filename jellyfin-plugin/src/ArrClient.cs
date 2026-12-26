using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using MediaBrowser.Common.Net;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record ArrResponse(int Status, JsonNode? Body)
{
    public bool Ok => Status is >= 200 and < 300;
}

/// <summary>Calls one Radarr or Sonarr with its API key.</summary>
public sealed class ArrClient(IHttpClientFactory factory, ArrServer server)
{
    public async Task<ArrResponse> Send(string method, string path, string query, JsonNode? body, CancellationToken cancel)
    {
        using var request = new HttpRequestMessage(new HttpMethod(method), $"{server.Url}/api/v3/{path}{query}");
        request.Headers.Add("X-Api-Key", server.ApiKey);
        if (body is not null)
        {
            request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        }

        using var client = factory.CreateClient(NamedClient.Default);
        client.Timeout = TimeSpan.FromMinutes(3); // an interactive search asks every indexer
        try
        {
            using var response = await client.SendAsync(request, cancel).ConfigureAwait(false);
            // A wrong API key is the admin's problem. A 401 would tell the app that its own Jellyfin login is over.
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                return Failed("The API key is not valid");
            }

            var text = await response.Content.ReadAsStringAsync(cancel).ConfigureAwait(false);
            return new ArrResponse((int)response.StatusCode, text.Length == 0 ? null : JsonNode.Parse(text));
        }
        catch (JsonException)
        {
            return Failed("The address does not answer like Radarr or Sonarr");
        }
        catch (Exception e) when (e is HttpRequestException or UriFormatException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            return Failed("Not reachable from the Jellyfin server");
        }
    }

    private static ArrResponse Failed(string message) => new(StatusCodes.Status502BadGateway, new JsonObject { ["message"] = message });
}
