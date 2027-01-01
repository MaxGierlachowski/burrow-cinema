using System.Runtime.CompilerServices;
using Microsoft.Data.Sqlite;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>An audiobook request as the plugin remembers it. Shelfarr adds the status.</summary>
public sealed record StoredRequest(long Id, string UserId, string UserName, string WorkId, string Title, string? Author, string Language, string? Cover, int? Year, string? ItemId, bool Cancelled, long CreatedAt);

/// <summary>Who requested what. Shelfarr makes all requests as one user, so this is the only place that knows.</summary>
public sealed class AudiobookRequests(Database db)
{
    private static string Server => Shelfarr.Server.Url;

    public void Add(StoredRequest request) => db.Run(
        $"""
        INSERT OR REPLACE INTO audiobook_requests (server, id, user_id, user_name, work_id, title, author, language, cover, year, created_at)
        VALUES ({Server}, {request.Id}, {request.UserId}, {request.UserName}, {request.WorkId}, {request.Title}, {request.Author}, {request.Language}, {request.Cover}, {request.Year}, {request.CreatedAt})
        """);

    public StoredRequest? Get(long id) =>
        Select($"id = {id}").FirstOrDefault();

    /// <summary>Newest first; everyone's for an admin who asks for all.</summary>
    public List<StoredRequest> List(string? userId) => userId is null
        ? Select($"1 = 1 ORDER BY created_at DESC LIMIT 200")
        : Select($"user_id = {userId} ORDER BY created_at DESC LIMIT 200");

    /// <summary>Requests of the same book, by anyone.</summary>
    public List<StoredRequest> ForWork(string workId) =>
        Select($"work_id = {workId}");

    public void SetItem(long id, string itemId) => db.Run($"UPDATE audiobook_requests SET item_id = {itemId} WHERE server = {Server} AND id = {id}");

    /// <summary>The book was deleted: requests of it point to no item any more.</summary>
    public void ClearItem(string itemId) => db.Run($"UPDATE audiobook_requests SET item_id = NULL WHERE server = {Server} AND item_id = {itemId}");

    public void SetCancelled(long id) => db.Run($"UPDATE audiobook_requests SET cancelled = 1 WHERE server = {Server} AND id = {id}");

    /// <summary>Requests of the Shelfarr that is connected now, with a condition on top.</summary>
    private List<StoredRequest> Select(FormattableString where)
    {
        var columns = "id, user_id, user_name, work_id, title, author, language, cover, year, item_id, cancelled, created_at";
        var index = where.ArgumentCount;
        var sql = $"SELECT {columns} FROM audiobook_requests WHERE server = {{{index}}} AND {where.Format}";
        return db.Query(FormattableStringFactory.Create(sql, [.. where.GetArguments(), Server]), Read);
    }

    private static StoredRequest Read(SqliteDataReader row) => new(
        row.GetInt64(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.Text(5), row.GetString(6), row.Text(7), row.Int(8), row.Text(9), row.GetInt32(10) == 1, row.GetInt64(11));
}
