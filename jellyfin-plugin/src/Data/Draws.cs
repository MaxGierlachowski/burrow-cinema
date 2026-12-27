using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record NewDraw(string? Title, string ItemType, string SourceLabel, long StartsAt, long EndsAt, List<Person>? Invitees, List<Title>? Items);

public sealed record Participant(string Id, string Name, int Swiped);

public sealed record Votes(string Key, int Likes, [property: JsonPropertyName("votes")] int Count);

public sealed record TitleStats(
    string Key, string Source, string Id, string Type, string Title, int? Year, double? Rating, string? Poster, int Likes, int Votes, int Draws);

/// <summary>A draw as the apps see it. Items, own swipes and results only come with a single draw.</summary>
public sealed record Draw(
    string Id,
    string Title,
    Person Owner,
    bool IsOwner,
    string ItemType,
    string SourceLabel,
    long StartsAt,
    long EndsAt,
    string Status,
    int ItemCount,
    List<string> Posters,
    List<Participant> Participants)
{
    public List<Title>? Items { get; init; }

    public Dictionary<string, bool>? MySwipes { get; init; }

    /// <summary>Hidden while the draw is running, so nobody gets influenced.</summary>
    public List<Votes>? Results { get; init; }
}

/// <summary>
/// Auslosung: everyone swipes through the titles, the matches win. Used by the API of the apps and the MCP tools, so
/// both follow the same rules.
/// </summary>
public sealed class Draws(Database db)
{
    public List<Draw> List(Person user) =>
        db.Query($"SELECT draw_id FROM participants WHERE user_id = {user.Id}", row => row.GetString(0))
            .Select(id => Load(id, user))
            .OrderByDescending(draw => draw.StartsAt)
            .ToList();

    public Draw Create(Person user, NewDraw draw)
    {
        if (string.IsNullOrWhiteSpace(draw.Title))
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Titel fehlt");
        }

        if (draw.EndsAt <= draw.StartsAt)
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Das Ende muss nach dem Start liegen");
        }

        if (draw.Items is not { Count: > 0 })
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Keine Titel ausgewählt");
        }

        var id = Guid.NewGuid().ToString();
        return db.Transaction(() =>
        {
            db.Run($"""
                INSERT INTO draws VALUES ({id}, {draw.Title.Trim()}, {user.Id}, {user.Name}, {draw.ItemType}, {draw.SourceLabel},
                  {draw.StartsAt}, {draw.EndsAt}, NULL, {Database.Now})
                """);
            foreach (var person in new[] { user }.Concat(draw.Invitees ?? []))
            {
                db.Run($"INSERT OR IGNORE INTO participants VALUES ({id}, {person.Id}, {person.Name})");
            }

            foreach (var i in draw.Items)
            {
                db.Run($"INSERT OR IGNORE INTO items VALUES ({id}, {i.Key}, {i.Source}, {i.Id}, {i.Type}, {i.Name}, {i.Year}, {i.Rating}, {i.Poster})");
            }

            return Load(id, user);
        });
    }

    public Draw Get(string id, Person user)
    {
        var draw = Load(id, user);
        return draw with
        {
            Items = db.Query(
                $"SELECT item_key, source, item_id, type, title, year, rating, poster FROM items WHERE draw_id = {id}", Title.Read),
            MySwipes = db.Query(
                $"SELECT item_key, liked FROM swipes WHERE draw_id = {id} AND user_id = {user.Id}",
                row => (Key: row.GetString(0), Liked: row.GetBoolean(1))).ToDictionary(swipe => swipe.Key, swipe => swipe.Liked),
            Results = draw.Status != "ended" ? null : db.Query(
                $"SELECT item_key, SUM(liked), COUNT(*) FROM swipes WHERE draw_id = {id} GROUP BY item_key",
                row => new Votes(row.GetString(0), row.GetInt32(1), row.GetInt32(2))),
        };
    }

    /// <summary>Likes or rejects a title; without an answer the last one is taken back.</summary>
    public void Swipe(string id, Person user, string key, bool? like)
    {
        if (Load(id, user).Status != "running")
        {
            throw new UserException(StatusCodes.Status409Conflict, "Die Auslosung läuft gerade nicht");
        }

        if (like is null)
        {
            db.Run($"DELETE FROM swipes WHERE draw_id = {id} AND user_id = {user.Id} AND item_key = {key}");
        }
        else
        {
            db.Run($"INSERT OR REPLACE INTO swipes VALUES ({id}, {user.Id}, {key}, {like}, {Database.Now})");
        }
    }

    /// <summary>A scheduled draw starts right away.</summary>
    public Draw Start(string id, Person user)
    {
        if (LoadOwn(id, user).Status != "scheduled")
        {
            throw new UserException(StatusCodes.Status409Conflict, "Die Auslosung läuft schon oder ist vorbei");
        }

        db.Run($"UPDATE draws SET starts_at = {Database.Now} WHERE id = {id}");
        return Load(id, user);
    }

    public void End(string id, Person user)
    {
        if (LoadOwn(id, user).Status != "ended")
        {
            db.Run($"UPDATE draws SET ended_at = {Database.Now} WHERE id = {id}");
        }
    }

    public void Delete(string id, Person user)
    {
        LoadOwn(id, user);
        db.Run($"DELETE FROM draws WHERE id = {id}");
    }

    /// <summary>Likes and votes per title over all finished draws of the user.</summary>
    public List<TitleStats> Stats(Person user) =>
        db.Query(
            $"""
            SELECT i.item_key, MAX(i.source), MAX(i.item_id), MAX(i.type), MAX(i.title), MAX(i.year), MAX(i.rating), MAX(i.poster),
                   SUM(s.liked), COUNT(s.liked) AS votes, COUNT(DISTINCT i.draw_id)
            FROM items i
            JOIN participants p ON p.draw_id = i.draw_id AND p.user_id = {user.Id}
            JOIN draws d ON d.id = i.draw_id AND (d.ended_at IS NOT NULL OR d.ends_at <= {Database.Now})
            LEFT JOIN swipes s ON s.draw_id = i.draw_id AND s.item_key = i.item_key
            GROUP BY i.item_key HAVING votes > 0
            """,
            row => new TitleStats(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.Int(5), row.Double(6), row.Text(7),
                row.GetInt32(8), row.GetInt32(9), row.GetInt32(10)));

    private Draw LoadOwn(string id, Person user)
    {
        var draw = Load(id, user);
        return draw.IsOwner ? draw : throw new UserException(StatusCodes.Status403Forbidden, "Nur der Ersteller darf das");
    }

    private Draw Load(string id, Person user)
    {
        var participants = db.Query(
            $"""
            SELECT p.user_id, p.user_name, COUNT(s.item_key)
            FROM participants p LEFT JOIN swipes s ON s.draw_id = p.draw_id AND s.user_id = p.user_id
            WHERE p.draw_id = {id} GROUP BY p.user_id ORDER BY p.user_name
            """,
            row => new Participant(row.GetString(0), row.GetString(1), row.GetInt32(2)));
        if (participants.All(p => p.Id != user.Id))
        {
            throw new UserException(StatusCodes.Status404NotFound, "Auslosung nicht gefunden");
        }

        var count = db.Query($"SELECT COUNT(*) FROM items WHERE draw_id = {id}", row => row.GetInt32(0))[0];
        var posters = db.Query(
            $"SELECT poster FROM items WHERE draw_id = {id} AND poster IS NOT NULL ORDER BY rating DESC LIMIT 3", row => row.GetString(0));
        return db.Query(
            $"SELECT title, owner_id, owner_name, item_type, source_label, starts_at, ends_at, ended_at FROM draws WHERE id = {id}",
            row => Describe(row, id, user, count, posters, participants))[0];
    }

    private static Draw Describe(SqliteDataReader row, string id, Person user, int count, List<string> posters, List<Participant> participants)
    {
        var owner = new Person(row.GetString(1), row.GetString(2));
        var (startsAt, endsAt, endedAt) = (row.GetInt64(5), row.GetInt64(6), row.Long(7));
        var status = endedAt is not null || Database.Now >= endsAt ? "ended" : Database.Now < startsAt ? "scheduled" : "running";
        return new Draw(
            id, row.GetString(0), owner, owner.Id == user.Id, row.GetString(3), row.GetString(4), startsAt, endedAt ?? endsAt, status, count, posters, participants);
    }
}
