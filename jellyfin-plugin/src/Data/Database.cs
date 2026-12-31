using MediaBrowser.Common.Configuration;
using Microsoft.Data.Sqlite;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>
/// The plugin's own database next to Jellyfin's, with Jellyfin's copy of SQLite. Interpolated values always become
/// parameters. One connection behind a lock is plenty for a household and keeps every transaction whole.
/// </summary>
public sealed class Database : IDisposable
{
    private const string Schema = """
        CREATE TABLE IF NOT EXISTS draws (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          owner_id TEXT NOT NULL,
          owner_name TEXT NOT NULL,
          item_type TEXT NOT NULL,
          source_label TEXT NOT NULL,
          starts_at INTEGER NOT NULL,
          ends_at INTEGER NOT NULL,
          ended_at INTEGER,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS participants (
          draw_id TEXT NOT NULL REFERENCES draws(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          PRIMARY KEY (draw_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS participants_by_user ON participants (user_id);
        CREATE TABLE IF NOT EXISTS items (
          draw_id TEXT NOT NULL REFERENCES draws(id) ON DELETE CASCADE,
          item_key TEXT NOT NULL,
          source TEXT NOT NULL,
          item_id TEXT NOT NULL,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          year INTEGER,
          rating REAL,
          poster TEXT,
          PRIMARY KEY (draw_id, item_key)
        );
        CREATE TABLE IF NOT EXISTS swipes (
          draw_id TEXT NOT NULL REFERENCES draws(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          item_key TEXT NOT NULL,
          liked INTEGER NOT NULL,
          swiped_at INTEGER NOT NULL,
          PRIMARY KEY (draw_id, user_id, item_key)
        );

        -- Shared folders. Personal folders stay in the Jellyfin display preferences of their user.
        CREATE TABLE IF NOT EXISTS folders (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          owner_id TEXT NOT NULL,
          owner_name TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS folder_members (
          folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          PRIMARY KEY (folder_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS folder_members_by_user ON folder_members (user_id);
        CREATE TABLE IF NOT EXISTS folder_items (
          folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
          item_key TEXT NOT NULL,
          source TEXT NOT NULL,
          item_id TEXT NOT NULL,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          year INTEGER,
          rating REAL,
          poster TEXT,
          added_at INTEGER NOT NULL,
          PRIMARY KEY (folder_id, item_key)
        );

        -- Swipen: the answer to each suggested title (key such as movie:603) and the model's text about the taste.
        CREATE TABLE IF NOT EXISTS taste_swipes (
          user_id TEXT NOT NULL,
          title_key TEXT NOT NULL,
          title TEXT NOT NULL,
          year INTEGER,
          poster TEXT,
          genres TEXT NOT NULL,
          answer TEXT NOT NULL,
          swiped_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, title_key)
        );
        CREATE TABLE IF NOT EXISTS taste_texts (
          user_id TEXT PRIMARY KEY,
          text TEXT NOT NULL,
          swipes INTEGER NOT NULL
        );

        -- Claude and other MCP clients. Tokens are stored as SHA-256 hashes only; the Jellyfin token of the login is
        -- kept, so the tools can act as that user.
        CREATE TABLE IF NOT EXISTS oauth_clients (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          redirect_uris TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_tokens (
          hash TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          client_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          jellyfin_token TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        );

        -- Audiobooks. Shelfarr makes every request as one user and does not say for whom, so the plugin remembers it
        -- (server is the Shelfarr address, ids are only unique there). item_id is the Audiobookshelf item once found.
        CREATE TABLE IF NOT EXISTS audiobook_requests (
          server TEXT NOT NULL,
          id INTEGER NOT NULL,
          user_id TEXT NOT NULL,
          user_name TEXT NOT NULL,
          work_id TEXT NOT NULL,
          title TEXT NOT NULL,
          author TEXT,
          language TEXT NOT NULL,
          cover TEXT,
          year INTEGER,
          item_id TEXT,
          cancelled INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (server, id)
        );
        CREATE INDEX IF NOT EXISTS audiobook_requests_by_user ON audiobook_requests (user_id);
        -- The Audiobookshelf account of each Jellyfin user and its own API key, so progress never mixes. server is the
        -- Audiobookshelf address: keys and accounts only exist there. linked is 1 when an admin linked an account that
        -- already existed; own_abs_user_id keeps the account the plugin created, to go back to it.
        CREATE TABLE IF NOT EXISTS audiobook_accounts (
          server TEXT NOT NULL,
          user_id TEXT NOT NULL,
          abs_user_id TEXT NOT NULL,
          key_id TEXT NOT NULL,
          api_key TEXT NOT NULL,
          linked INTEGER NOT NULL,
          own_abs_user_id TEXT,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (server, user_id)
        );
        """;

    private readonly Lock gate = new();
    private readonly SqliteConnection connection;

    public Database(IApplicationPaths paths)
    {
        var file = new SqliteConnectionStringBuilder { DataSource = Path.Combine(paths.DataPath, "burrowcinema.db"), ForeignKeys = true };
        connection = new SqliteConnection(file.ToString());
        connection.Open();
        Run($"PRAGMA journal_mode = WAL");
        using var schema = connection.CreateCommand();
        schema.CommandText = Schema;
        schema.ExecuteNonQuery();
    }

    public static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    /// <summary>Runs a statement and returns the number of changed rows.</summary>
    public int Run(FormattableString sql)
    {
        lock (gate)
        {
            using var command = Command(sql);
            return command.ExecuteNonQuery();
        }
    }

    public List<T> Query<T>(FormattableString sql, Func<SqliteDataReader, T> map)
    {
        lock (gate)
        {
            using var command = Command(sql);
            using var row = command.ExecuteReader();
            var rows = new List<T>();
            while (row.Read())
            {
                rows.Add(map(row));
            }

            return rows;
        }
    }

    public T Transaction<T>(Func<T> run)
    {
        lock (gate)
        {
            Run($"BEGIN");
            try
            {
                var result = run();
                Run($"COMMIT");
                return result;
            }
            catch
            {
                Run($"ROLLBACK");
                throw;
            }
        }
    }

    public void Dispose() => connection.Dispose();

    private SqliteCommand Command(FormattableString sql)
    {
        var command = connection.CreateCommand();
        var names = new object[sql.ArgumentCount];
        for (var i = 0; i < names.Length; i++)
        {
            names[i] = $"@p{i}";
            command.Parameters.AddWithValue($"@p{i}", sql.GetArgument(i) ?? DBNull.Value);
        }

        command.CommandText = string.Format(null, sql.Format, names);
        return command;
    }
}

public static class RowExtensions
{
    public static string? Text(this SqliteDataReader row, int column) => row.IsDBNull(column) ? null : row.GetString(column);

    public static int? Int(this SqliteDataReader row, int column) => row.IsDBNull(column) ? null : row.GetInt32(column);

    public static long? Long(this SqliteDataReader row, int column) => row.IsDBNull(column) ? null : row.GetInt64(column);

    public static double? Double(this SqliteDataReader row, int column) => row.IsDBNull(column) ? null : row.GetDouble(column);
}
