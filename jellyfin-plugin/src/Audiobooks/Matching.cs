using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>A book in Audiobookshelf as far as matching needs it. Missing: its files are gone, so it does not count as in the library.</summary>
public sealed record Candidate(string Id, string Title, string? Author, string? Language, bool Missing = false);

/// <summary>
/// Languages and whether a request and an Audiobookshelf item are the same book. Only a match without doubt counts:
/// the same title, the same author and no other language.
/// </summary>
public static class Matching
{
    /// <summary>The languages Shelfarr knows (ReleaseParserService::LANGUAGES), the same list as in shared/audiobooks.ts.</summary>
    public static readonly string[] Languages =
        ["de", "en", "nl", "fr", "es", "it", "pt", "pt-BR", "ru", "ja", "ko", "zh", "pl", "sv", "da", "no", "fi", "tr", "ar", "he", "hi", "th", "vi", "cs", "hu", "ro", "bg", "uk", "el"];

    /// <summary>How Audiobookshelf items often name their language: ISO 639-2 codes, English and native names.</summary>
    private static readonly Dictionary<string, string> Names = Build(
        "de deu ger german deutsch", "en eng english englisch", "nl nld dut dutch nederlands niederlandisch", "fr fra fre french francais franzosisch",
        "es spa spanish espanol spanisch", "it ita italian italiano italienisch", "pt por portuguese portugues portugiesisch",
        "pt-br brazilian", "ru rus russian russkij russisch", "ja jpn japanese japanisch", "ko kor korean koreanisch",
        "zh zho chi chinese chinesisch", "pl pol polish polski polnisch", "sv swe swedish svenska schwedisch", "da dan danish dansk danisch",
        "no nor nob nno norwegian norsk norwegisch", "fi fin finnish suomi finnisch", "tr tur turkish turkce turkisch", "ar ara arabic arabisch",
        "he heb hebrew hebraisch", "hi hin hindi", "th tha thai", "vi vie vietnamese vietnamesisch", "cs ces cze czech cestina tschechisch",
        "hu hun hungarian magyar ungarisch", "ro ron rum romanian romana rumanisch", "bg bul bulgarian bulgarisch", "uk ukr ukrainian ukrainisch",
        "el ell gre greek griechisch");

    public static bool IsLanguage(string? code) => code is not null && Languages.Contains(code);

    /// <summary>The code of a language as Audiobookshelf has it, or null when unknown.</summary>
    public static string? LanguageCode(string? language)
    {
        var key = Normalize(language ?? string.Empty);
        return key.Length == 0 ? null : Names.GetValueOrDefault(key.Replace(' ', '-')) ?? Names.GetValueOrDefault(key.Split(' ')[0]);
    }

    /// <summary>The one item that is the requested book, or null when there is none or more than one could be.</summary>
    public static string? Pick(IEnumerable<Candidate> items, string title, string? author, string? language)
    {
        var same = items.Where(item => !item.Missing && SameTitle(item.Title, title) && SameAuthor(item.Author, author)).ToList();
        var known = same.Where(item => LanguageCode(item.Language) is not null).ToList();
        var matching = known.Where(item => language is null || SameLanguage(LanguageCode(item.Language)!, language)).ToList();
        var unknown = same.Count - known.Count;
        // One item in the language, or a single item that names no language at all.
        if (matching.Count == 1 && unknown == 0)
        {
            return matching[0].Id;
        }

        return matching.Count == 0 && known.Count == 0 && unknown == 1 ? same[0].Id : null;
    }

    /// <summary>All items that could be the book, in any language: for "already in the library". Books without files do not count.</summary>
    public static IEnumerable<Candidate> Same(IEnumerable<Candidate> items, string title, string? author) =>
        items.Where(item => !item.Missing && SameTitle(item.Title, title) && SameAuthor(item.Author, author));

    public static bool SameLanguage(string a, string b) => a == b || (a.StartsWith("pt", StringComparison.Ordinal) && b.StartsWith("pt", StringComparison.Ordinal));

    /// <summary>Equal titles, also when one side carries a subtitle after a colon.</summary>
    public static bool SameTitle(string a, string b)
    {
        string Main(string title) => Normalize(title.Split(':', 2)[0]);
        return Normalize(a) == Normalize(b) || (Main(a).Length > 0 && Main(a) == Main(b));
    }

    /// <summary>The same person when all name parts of one side are in the other ("J. R. R. Tolkien", "Tolkien, J.R.R.").</summary>
    public static bool SameAuthor(string? a, string? b)
    {
        string[] Parts(string? name) => Normalize(name ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var (left, right) = (Parts(a), Parts(b));
        if (left.Length == 0 || right.Length == 0)
        {
            return left.Length == right.Length;
        }

        return left.All(right.Contains) || right.All(left.Contains);
    }

    /// <summary>Lower case letters and digits only, without accents, single spaces.</summary>
    public static string Normalize(string text)
    {
        var plain = new StringBuilder();
        foreach (var c in text.Normalize(NormalizationForm.FormD).ToLowerInvariant())
        {
            if (char.IsLetterOrDigit(c))
            {
                plain.Append(c);
            }
            else if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
            {
                plain.Append(' ');
            }
        }

        return string.Join(' ', plain.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }

    /// <summary>An item of Audiobookshelf, minified or expanded.</summary>
    public static Candidate Read(JsonNode item)
    {
        var metadata = item["media"]?["metadata"];
        return new Candidate(Upstream.Text(item["id"]) ?? string.Empty, Upstream.Text(metadata?["title"]) ?? string.Empty, Upstream.Text(metadata?["authorName"]), Upstream.Text(metadata?["language"]), Audiobookshelf.IsMissing(item));
    }

    private static Dictionary<string, string> Build(params string[] rows)
    {
        var names = new Dictionary<string, string>();
        foreach (var row in rows)
        {
            var words = row.Split(' ');
            var code = words[0] == "pt-br" ? "pt-BR" : words[0];
            foreach (var word in words)
            {
                names[word] = code;
            }
        }

        return names;
    }
}
