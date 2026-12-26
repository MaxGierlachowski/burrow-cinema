using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record TasteSwipe(string? Key, string? Title, int? Year, string? Poster, List<int>? Genres, string? Answer, long At);

public sealed record Taste(List<TasteSwipe> Swipes, string Text, int TextSwipes);

/// <summary>
/// Swipen: every answer of a user and the text the model wrote about their taste. The model itself is called by the
/// app, this only remembers.
/// </summary>
public sealed partial class Tastes(Database db)
{
    private static readonly string[] Answers = ["like", "nope", "good", "bad", "seen", "later"];

    public Taste Get(Person user)
    {
        var swipes = db.Query(
            $"SELECT title_key, title, year, poster, genres, answer, swiped_at FROM taste_swipes WHERE user_id = {user.Id} ORDER BY swiped_at DESC",
            row => new TasteSwipe(
                row.GetString(0), row.GetString(1), row.Int(2), row.Text(3), JsonSerializer.Deserialize<List<int>>(row.GetString(4)), row.GetString(5), row.GetInt64(6)));
        var text = db.Query($"SELECT text, swipes FROM taste_texts WHERE user_id = {user.Id}", row => (Text: row.GetString(0), Swipes: row.GetInt32(1))).FirstOrDefault();
        return new Taste(swipes, text.Text ?? string.Empty, text.Swipes);
    }

    public void Answer(Person user, string key, TasteSwipe swipe)
    {
        if (!TitleKey().IsMatch(key) || !Answers.Contains(swipe.Answer) || string.IsNullOrEmpty(swipe.Title))
        {
            throw new UserException(StatusCodes.Status400BadRequest, "Ungültige Antwort");
        }

        db.Run($"""
            INSERT INTO taste_swipes (user_id, title_key, title, year, poster, genres, answer, swiped_at)
            VALUES ({user.Id}, {key}, {swipe.Title}, {swipe.Year}, {swipe.Poster}, {JsonSerializer.Serialize(swipe.Genres ?? [])}, {swipe.Answer}, {Database.Now})
            ON CONFLICT (user_id, title_key) DO UPDATE SET answer = excluded.answer, swiped_at = excluded.swiped_at
            """);
    }

    public void Remove(Person user, string key) => db.Run($"DELETE FROM taste_swipes WHERE user_id = {user.Id} AND title_key = {key}");

    public void SetText(Person user, string? text, int swipes)
    {
        var saved = text is { Length: > 4000 } ? text[..4000] : text ?? string.Empty;
        db.Run($"""
            INSERT INTO taste_texts (user_id, text, swipes) VALUES ({user.Id}, {saved}, {swipes})
            ON CONFLICT (user_id) DO UPDATE SET text = excluded.text, swipes = excluded.swipes
            """);
    }

    public void Clear(Person user)
    {
        db.Run($"DELETE FROM taste_swipes WHERE user_id = {user.Id}");
        db.Run($"DELETE FROM taste_texts WHERE user_id = {user.Id}");
    }

    [GeneratedRegex(@"\A(movie|tv):\d+\z")]
    private static partial Regex TitleKey();
}
