using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using MediaBrowser.Controller.Authentication;
using MediaBrowser.Controller.Session;
using Microsoft.Extensions.Caching.Memory;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record OAuthClient(string Id, string Name, List<string> RedirectUris);

/// <summary>A login waiting for name and password.</summary>
public sealed record LoginRequest(OAuthClient Client, string RedirectUri, string? State, string Challenge);

/// <summary>The Jellyfin user a client may act for.</summary>
public sealed record Connection(string ClientId, Person User, string JellyfinToken);

public sealed record TokenResponse(
    [property: JsonPropertyName("access_token")] string AccessToken,
    [property: JsonPropertyName("token_type")] string TokenType,
    [property: JsonPropertyName("expires_in")] int ExpiresIn,
    [property: JsonPropertyName("refresh_token")] string RefreshToken,
    [property: JsonPropertyName("scope")] string Scope);

/// <summary>
/// The state behind the OAuth 2.1 login of Claude and other MCP clients: registered clients, one time codes and
/// rotating refresh tokens. The login itself is the user's Jellyfin account.
/// </summary>
public sealed class OAuth(Database db, ISessionManager sessions) : IDisposable
{
    public const string Scope = "burrowcinema";

    private const int MaxAttempts = 10;
    private static readonly TimeSpan AccessTime = TimeSpan.FromHours(1);
    private static readonly TimeSpan RefreshTime = TimeSpan.FromDays(90);
    private static readonly TimeSpan LoginTime = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan CodeTime = TimeSpan.FromMinutes(1);

    // Short lived steps of the login stay in memory; a restart only means logging in again.
    private readonly MemoryCache logins = new(new MemoryCacheOptions { SizeLimit = 1000 });
    private readonly MemoryCache attempts = new(new MemoryCacheOptions());
    private readonly ConcurrentDictionary<string, (Connection Connection, LoginRequest Login, DateTime Expires)> codes = new();

    public OAuthClient Register(string name, List<string> redirectUris)
    {
        var client = new OAuthClient(Guid.NewGuid().ToString(), name, redirectUris);
        db.Run($"INSERT INTO oauth_clients VALUES ({client.Id}, {name}, {JsonSerializer.Serialize(redirectUris)}, {Database.Now})");
        return client;
    }

    public OAuthClient? FindClient(string? id) =>
        db.Query(
            $"SELECT id, name, redirect_uris FROM oauth_clients WHERE id = {id}",
            row => new OAuthClient(row.GetString(0), row.GetString(1), JsonSerializer.Deserialize<List<string>>(row.GetString(2))!)).FirstOrDefault();

    /// <summary>https, loopback http for local tools, or an app scheme; never script or file addresses.</summary>
    public static bool IsValidRedirect(string uri) =>
        Uri.TryCreate(uri, UriKind.Absolute, out var address)
        && address.Fragment.Length == 0
        && address.Scheme is not ("javascript" or "data" or "file" or "vbscript")
        && (address.Scheme != "http" || address.IsLoopback);

    public string StartLogin(LoginRequest request)
    {
        var id = NewToken();
        logins.Set(id, request, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = LoginTime });
        return id;
    }

    public LoginRequest? FindLogin(string id) => logins.Get<LoginRequest>(id);

    public void CancelLogin(string id) => logins.Remove(id);

    /// <summary>A few wrong passwords per address and ten minutes, so the page cannot be used to guess them.</summary>
    public bool IsBlocked(string address) => attempts.Get<int>(address) >= MaxAttempts;

    /// <summary>Signs in to Jellyfin and returns the one time code for the client, or null when the password is wrong.</summary>
    public async Task<string?> Login(string id, LoginRequest login, string name, string password, string address)
    {
        AuthenticationResult session;
        try
        {
            session = await sessions.AuthenticateNewSession(new AuthenticationRequest
            {
                Username = name,
                Password = password,
                RemoteEndPoint = address,
                App = "Burrow Cinema MCP",
                AppVersion = "1.0",
                DeviceName = login.Client.Name,
                DeviceId = $"mcp-{Hash($"{login.Client.Id}:{name.ToLowerInvariant()}")[..24]}",
            }).ConfigureAwait(false);
        }
        catch (Exception e) when (e is AuthenticationException or MediaBrowser.Controller.Net.SecurityException)
        {
            attempts.Set(address, attempts.Get<int>(address) + 1, LoginTime);
            return null;
        }

        CancelLogin(id);
        foreach (var (old, entry) in codes)
        {
            if (entry.Expires < DateTime.UtcNow)
            {
                codes.TryRemove(old, out _);
            }
        }

        var code = NewToken();
        var user = new Person(session.User.Id.ToString("N"), session.User.Name);
        codes[code] = (new Connection(login.Client.Id, user, session.AccessToken), login, DateTime.UtcNow + CodeTime);
        return code;
    }

    /// <summary>Exchanges a code for tokens. It works once, also when the exchange fails.</summary>
    public TokenResponse? Exchange(string code, string? clientId, string? redirectUri, string verifier)
    {
        if (!codes.TryRemove(code, out var entry) || entry.Expires < DateTime.UtcNow)
        {
            return null;
        }

        var challenge = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(verifier))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var valid = entry.Connection.ClientId == clientId
            && (string.IsNullOrEmpty(redirectUri) || redirectUri == entry.Login.RedirectUri)
            && challenge == entry.Login.Challenge;
        return valid ? IssueTokens(entry.Connection) : null;
    }

    /// <summary>Exchanges a refresh token for a new pair; the used one is gone afterwards.</summary>
    public TokenResponse? Refresh(string token, string? clientId) =>
        db.Transaction(() =>
        {
            var connection = Find(token, "refresh");
            if (connection is null || (!string.IsNullOrEmpty(clientId) && clientId != connection.ClientId))
            {
                return null;
            }

            db.Run($"DELETE FROM oauth_tokens WHERE hash = {Hash(token)}");
            return IssueTokens(connection);
        });

    /// <summary>The connection behind an access token.</summary>
    public Connection? Verify(string token) => Find(token, "access");

    /// <summary>Jellyfin no longer accepts the login (signed out there): drop every token of that connection.</summary>
    public void Revoke(Connection connection) => db.Run($"DELETE FROM oauth_tokens WHERE jellyfin_token = {connection.JellyfinToken}");

    public void Dispose()
    {
        logins.Dispose();
        attempts.Dispose();
    }

    private Connection? Find(string token, string kind) =>
        db.Query(
            $"""
            SELECT client_id, user_id, user_name, jellyfin_token FROM oauth_tokens
            WHERE hash = {Hash(token)} AND kind = {kind} AND expires_at > {Database.Now}
            """,
            row => new Connection(row.GetString(0), new Person(row.GetString(1), row.GetString(2)), row.GetString(3))).FirstOrDefault();

    private TokenResponse IssueTokens(Connection connection)
    {
        db.Run($"DELETE FROM oauth_tokens WHERE expires_at < {Database.Now}");
        return new TokenResponse(
            Store(connection, "access", AccessTime), "Bearer", (int)AccessTime.TotalSeconds, Store(connection, "refresh", RefreshTime), Scope);
    }

    private string Store(Connection connection, string kind, TimeSpan time)
    {
        var token = NewToken();
        var expires = Database.Now + (long)time.TotalMilliseconds;
        db.Run($"""
            INSERT INTO oauth_tokens
            VALUES ({Hash(token)}, {kind}, {connection.ClientId}, {connection.User.Id}, {connection.User.Name}, {connection.JellyfinToken}, {expires})
            """);
        return token;
    }

    private static string NewToken() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));

    private static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}
