using System.Net;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>The page on which a user lets Claude in: Burrow Cinema colors, German or English, one form.</summary>
public static partial class LoginPage
{
    private static readonly Dictionary<string, string> German = new()
    {
        ["lang"] = "de",
        ["title"] = "Burrow Cinema verbinden",
        ["intro"] = "möchte mit deinem Jellyfin Konto auf Burrow Cinema zugreifen: Bibliothek durchsuchen, Bewertungen und Ordner lesen und ändern, Downloads ansehen und Titel anfragen.",
        ["name"] = "Jellyfin Benutzername",
        ["password"] = "Passwort",
        ["deny"] = "Abbrechen",
        ["allow"] = "Anmelden und erlauben",
        ["note"] = "Die Verbindung lässt sich jederzeit in Jellyfin unter Geräte (Burrow Cinema MCP) trennen.",
        ["wrong"] = "Benutzername oder Passwort stimmt nicht.",
        ["blocked"] = "Zu viele Versuche. Bitte in ein paar Minuten erneut.",
        ["unknown"] = "Diese App oder ihre Rücksprungadresse ist hier nicht registriert. Bitte die Verbindung neu einrichten.",
        ["expired"] = "Die Anmeldung ist abgelaufen. Bitte in der App erneut verbinden.",
    };

    private static readonly Dictionary<string, string> English = new()
    {
        ["lang"] = "en",
        ["title"] = "Connect Burrow Cinema",
        ["intro"] = "wants to use Burrow Cinema with your Jellyfin account: search the library, read and change ratings and folders, see downloads and request titles.",
        ["name"] = "Jellyfin user name",
        ["password"] = "Password",
        ["deny"] = "Cancel",
        ["allow"] = "Sign in and allow",
        ["note"] = "You can end the connection at any time in Jellyfin under Devices (Burrow Cinema MCP).",
        ["wrong"] = "The user name or password is wrong.",
        ["blocked"] = "Too many attempts. Please try again in a few minutes.",
        ["unknown"] = "This app or its return address is not registered here. Please set up the connection again.",
        ["expired"] = "This login has expired. Please connect again in the app.",
    };

    private static readonly string Template = Load();

    public static string Form(string? language, string action, string requestId, string client, string username = "", string? error = null)
    {
        var text = Texts(language);
        var values = new Dictionary<string, string>(text)
        {
            ["action"] = action,
            ["request"] = requestId,
            ["client"] = client,
            ["username"] = username,
            ["error"] = error is null ? string.Empty : text[error],
        };
        return Placeholder().Replace(Template, match => WebUtility.HtmlEncode(values[match.Groups[1].Value]));
    }

    public static string Error(string? language, string error) => Texts(language)[error];

    private static Dictionary<string, string> Texts(string? language) =>
        language?.StartsWith("de", StringComparison.OrdinalIgnoreCase) == true ? German : English;

    private static string Load()
    {
        using var reader = new StreamReader(typeof(LoginPage).Assembly.GetManifestResourceStream("login.html")!);
        return reader.ReadToEnd();
    }

    [GeneratedRegex(@"\{\{(\w+)\}\}")]
    private static partial Regex Placeholder();
}
