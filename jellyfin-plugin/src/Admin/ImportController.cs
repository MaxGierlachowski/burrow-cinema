using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using MediaBrowser.Common.Api;
using MediaBrowser.Common.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record ImportRequest(string? Url);

/// <summary>
/// Takes the draws, shared folders and swipe answers over from the Burrow Cinema server used before the plugin.
/// What is already here stays as it is, so importing twice does no harm.
/// </summary>
[Authorize(Policy = Policies.RequiresElevation)]
[Route("BurrowCinema/import")]
public class ImportController(Database db, IHttpClientFactory factory) : BurrowController
{
    // Parents before the tables that point to them.
    private static readonly string[] Tables =
        ["draws", "participants", "items", "swipes", "folders", "folder_members", "folder_items", "taste_swipes", "taste_texts"];

    [HttpPost]
    public async Task<ActionResult> Import(CancellationToken cancel)
    {
        var url = (await Body<ImportRequest>().ConfigureAwait(false)).Url?.Trim().TrimEnd('/');
        if (!Uri.TryCreate(url, UriKind.Absolute, out var address) || address.Scheme is not ("http" or "https"))
        {
            return Message(StatusCodes.Status400BadRequest, "Die Adresse fehlt");
        }

        var data = await Load($"{url}/api/export", cancel).ConfigureAwait(false);
        var added = db.Transaction(() => Tables.ToDictionary(table => table, table => Insert(table, data[table] as JsonArray ?? [])));
        return Json(new { draws = added["draws"], folders = added["folders"], swipes = added["taste_swipes"] });
    }

    private async Task<JsonObject> Load(string url, CancellationToken cancel)
    {
        // The old server asks the same Jellyfin who this is and only answers administrators.
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.TryAddWithoutValidation("Authorization", $"MediaBrowser Token=\"{User.FindFirstValue("Jellyfin-Token")}\"");
        using var client = factory.CreateClient(NamedClient.Default);
        try
        {
            using var response = await client.SendAsync(request, cancel).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                throw new UserException(StatusCodes.Status502BadGateway, $"Der alte Server antwortet mit {(int)response.StatusCode}");
            }

            return await response.Content.ReadFromJsonAsync<JsonObject>(cancel).ConfigureAwait(false) ?? throw new JsonException();
        }
        catch (JsonException)
        {
            throw new UserException(StatusCodes.Status502BadGateway, "Unter dieser Adresse läuft kein Burrow Cinema Server");
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw new UserException(StatusCodes.Status502BadGateway, "Der alte Server ist von Jellyfin aus nicht erreichbar");
        }
    }

    /// <summary>Table and column names come from here and the own database, never from the import.</summary>
    private int Insert(string table, JsonArray rows)
    {
        var columns = db.Query($"SELECT name FROM pragma_table_info({table})", row => row.GetString(0));
        var values = columns.Select(column => $"json_extract(value, '$.{column}')");
        var sql = $"INSERT OR IGNORE INTO {table} ({string.Join(", ", columns)}) SELECT {string.Join(", ", values)} FROM json_each({{0}})";
        return db.Run(FormattableStringFactory.Create(sql, rows.ToJsonString()));
    }
}
