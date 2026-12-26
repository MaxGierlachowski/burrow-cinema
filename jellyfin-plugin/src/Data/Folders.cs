using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record Sharing(Person Owner, List<Person> Members);

/// <summary>A folder as the apps know it. Personal ones (without Shared) live in the Jellyfin display preferences.</summary>
public sealed record Folder(string Id, string Name, long CreatedAt, List<Title> Items, Sharing? Shared = null);

public sealed record ShareRequest(string? Name, long? CreatedAt, List<Title>? Items, List<Person>? Members);

/// <summary>
/// Shared folders: a personal folder moves here when its owner shares it. Every member may add, remove and rename;
/// only the owner chooses the members and deletes it, the others can leave.
/// </summary>
public sealed class Folders(Database db)
{
    public List<Folder> List(Person user) =>
        db.Query($"SELECT folder_id FROM folder_members WHERE user_id = {user.Id}", row => row.GetString(0))
            .Select(id => Load(id, user))
            .OrderBy(folder => folder.CreatedAt)
            .ToList();

    /// <summary>Shares a folder with the given people: creates it from the personal one, or changes who is in it.</summary>
    public Folder Share(string id, Person user, ShareRequest folder)
    {
        var name = RequireName(folder.Name);
        return db.Transaction(() =>
        {
            var owner = db.Query($"SELECT owner_id FROM folders WHERE id = {id}", row => row.GetString(0)).FirstOrDefault();
            if (owner is null)
            {
                var items = folder.Items ?? [];
                db.Run($"INSERT INTO folders VALUES ({id}, {name}, {user.Id}, {user.Name}, {folder.CreatedAt ?? Database.Now})");
                for (var i = 0; i < items.Count; i++)
                {
                    Insert(id, items[i], Database.Now - items.Count + i); // keeps the order, newest last
                }
            }
            else if (owner != user.Id)
            {
                throw new UserException(StatusCodes.Status403Forbidden, "Das darf nur, wer den Ordner geteilt hat");
            }

            db.Run($"DELETE FROM folder_members WHERE folder_id = {id}");
            foreach (var member in new[] { user }.Concat(folder.Members ?? []))
            {
                db.Run($"INSERT OR IGNORE INTO folder_members VALUES ({id}, {member.Id}, {member.Name})");
            }

            return Load(id, user);
        });
    }

    public void Rename(string id, Person user, string? name)
    {
        var next = RequireName(name);
        db.Run($"UPDATE folders SET name = {next} WHERE id = {Load(id, user).Id}");
    }

    public void Add(string id, Person user, Title item) => Insert(Load(id, user).Id, item, Database.Now);

    public void Remove(string id, Person user, string key) =>
        db.Run($"DELETE FROM folder_items WHERE folder_id = {Load(id, user).Id} AND item_key = {key}");

    /// <summary>The owner deletes the folder for everyone, anyone else only leaves it.</summary>
    public void Delete(string id, Person user)
    {
        if (Load(id, user).Shared!.Owner.Id == user.Id)
        {
            db.Run($"DELETE FROM folders WHERE id = {id}");
        }
        else
        {
            db.Run($"DELETE FROM folder_members WHERE folder_id = {id} AND user_id = {user.Id}");
        }
    }

    private Folder Load(string id, Person user)
    {
        var members = db.Query(
            $"SELECT user_id, user_name FROM folder_members WHERE folder_id = {id} ORDER BY user_name", row => new Person(row.GetString(0), row.GetString(1)));
        if (members.All(member => member.Id != user.Id))
        {
            throw new UserException(StatusCodes.Status404NotFound, "Ordner nicht gefunden");
        }

        var items = db.Query(
            $"SELECT item_key, source, item_id, type, title, year, rating, poster FROM folder_items WHERE folder_id = {id} ORDER BY added_at", Title.Read);
        return db.Query(
            $"SELECT name, created_at, owner_id, owner_name FROM folders WHERE id = {id}",
            row => new Folder(id, row.GetString(0), row.GetInt64(1), items, new Sharing(new Person(row.GetString(2), row.GetString(3)), members)))[0];
    }

    private void Insert(string id, Title item, long addedAt) =>
        db.Run($"""
            INSERT OR IGNORE INTO folder_items
            VALUES ({id}, {item.Key}, {item.Source}, {item.Id}, {item.Type}, {item.Name}, {item.Year}, {item.Rating}, {item.Poster}, {addedAt})
            """);

    private static string RequireName(string? name) =>
        string.IsNullOrWhiteSpace(name) ? throw new UserException(StatusCodes.Status400BadRequest, "Name fehlt") : name.Trim();
}
