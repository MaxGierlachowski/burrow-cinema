using System.Text.Json.Serialization;
using Microsoft.Data.Sqlite;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>An error the user reads. The texts are German like in the app, which translates them (shared/i18n.en.ts).</summary>
public sealed class UserException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}

public sealed record Person(string Id, string Name);

/// <summary>A title in a folder or draw, the same shape as FolderItem in shared/folders.ts.</summary>
public sealed record Title(string Key, string Source, string Id, string Type, [property: JsonPropertyName("title")] string Name, int? Year, double? Rating, string? Poster)
{
    /// <summary>From item_key, source, item_id, type, title, year, rating, poster.</summary>
    public static Title Read(SqliteDataReader row) =>
        new(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.Int(5), row.Double(6), row.Text(7));
}
