using System.Collections.Concurrent;
using System.Security.Cryptography;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// One playback: the id the app streams with, the user and book it belongs to and the Audiobookshelf session behind it.
/// The session can change when Audiobookshelf lost it; the id stays.
/// </summary>
public sealed class Playback(string id, Person user, string itemId, string device, string absSessionId, IReadOnlySet<int> tracks)
{
    public string Id { get; } = id;

    public Person User { get; } = user;

    public string ItemId { get; } = itemId;

    /// <summary>The Jellyfin device, so a device only touches its own playback.</summary>
    public string Device { get; } = device;

    public string AbsSessionId { get; set; } = absSessionId;

    /// <summary>Held while the Audiobookshelf session is opened again, so parallel calls open it once.</summary>
    public SemaphoreSlim Reopening { get; } = new(1, 1);

    /// <summary>The track numbers of the book, as Audiobookshelf counts them.</summary>
    public IReadOnlySet<int> Tracks { get; } = tracks;

    public DateTimeOffset LastUsed { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>
/// Open playbacks, in memory. Audio elements on the web cannot send a login header, so the tracks are loaded with the
/// session id in the address: 32 random bytes, bound to one user, one device and one book, closed by the app or after
/// six hours without use. It is no login and opens nothing else.
/// </summary>
public sealed class Listening
{
    private static readonly TimeSpan Idle = TimeSpan.FromHours(6);

    private readonly ConcurrentDictionary<string, Playback> open = new(StringComparer.Ordinal);

    public Playback Start(Person user, string itemId, string device, string absSessionId, IReadOnlySet<int> tracks)
    {
        foreach (var old in open.Values.Where(s => s.User.Id == user.Id && s.Device == device))
        {
            open.TryRemove(old.Id, out _); // Audiobookshelf also ends the older session of this device
        }

        var session = new Playback(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_'), user, itemId, device, absSessionId, tracks);
        open[session.Id] = session;
        return session;
    }

    /// <summary>The playback, when it is still open (and belongs to that user, when one is given).</summary>
    public Playback? Find(string id, string? userId = null)
    {
        foreach (var stale in open.Values.Where(s => DateTimeOffset.UtcNow - s.LastUsed > Idle))
        {
            open.TryRemove(stale.Id, out _);
        }

        if (!open.TryGetValue(id, out var session) || (userId is not null && session.User.Id != userId))
        {
            return null;
        }

        session.LastUsed = DateTimeOffset.UtcNow;
        return session;
    }

    public void End(string id) => open.TryRemove(id, out _);

    /// <summary>Ends every playback of a book, of all users: it was deleted.</summary>
    public void EndItem(string itemId)
    {
        foreach (var session in open.Values.Where(s => s.ItemId == itemId))
        {
            open.TryRemove(session.Id, out _);
        }
    }
}
