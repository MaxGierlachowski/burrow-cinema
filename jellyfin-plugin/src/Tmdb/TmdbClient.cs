using System.Net;
using System.Net.Http.Headers;
using MediaBrowser.Common.Net;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Caching.Memory;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Asks TMDB with the admin's token and remembers the answers for a while.</summary>
public sealed class TmdbClient(IHttpClientFactory factory) : IDisposable
{
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 2000 });

    public async Task<string> Get(string path, IEnumerable<KeyValuePair<string, string>> query, CancellationToken cancel)
    {
        var sorted = QueryString.Create(query.OrderBy(entry => entry.Key, StringComparer.Ordinal)!).ToString();
        var key = $"{path}{sorted}";
        if (cache.TryGetValue(key, out string? known))
        {
            return known!;
        }

        var answer = await Send(Plugin.Instance!.Configuration.TmdbToken, path, sorted, cancel).ConfigureAwait(false);
        cache.Set(key, answer, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(6) });
        return answer;
    }

    public async Task<string> Send(string token, string path, string query, CancellationToken cancel)
    {
        // A v4 read token goes into the header, a v3 key into the address.
        var bearer = token.Contains('.', StringComparison.Ordinal);
        if (!bearer)
        {
            query += $"{(query.Length > 0 ? '&' : '?')}api_key={Uri.EscapeDataString(token)}";
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{Plugin.Instance!.Configuration.TmdbUrl.TrimEnd('/')}/{path}{query}");
        if (bearer)
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }

        using var client = factory.CreateClient(NamedClient.Default);
        client.Timeout = TimeSpan.FromSeconds(20);
        try
        {
            using var response = await client.SendAsync(request, cancel).ConfigureAwait(false);
            return response.StatusCode switch
            {
                HttpStatusCode.OK => await response.Content.ReadAsStringAsync(cancel).ConfigureAwait(false),
                HttpStatusCode.Unauthorized => throw new UserException(StatusCodes.Status502BadGateway, "Der TMDB Token ist ungültig"),
                HttpStatusCode.NotFound => throw new UserException(StatusCodes.Status404NotFound, "TMDB kennt das nicht"),
                _ => throw new UserException(StatusCodes.Status502BadGateway, $"TMDB: Fehler {(int)response.StatusCode}"),
            };
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw new UserException(StatusCodes.Status502BadGateway, "TMDB ist vom Jellyfin Server aus nicht erreichbar");
        }
    }

    public void Dispose() => cache.Dispose();
}
