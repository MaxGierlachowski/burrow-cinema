using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.BurrowCinema;

public sealed record SwipeRequest(bool Like);

public sealed record NameRequest(string? Name);

public sealed record TextRequest(string? Text, int TextSwipes);

/// <summary>What users of this Jellyfin server share or take along to every device: draws, shared folders and swipe answers.</summary>
[Authorize]
[Route("BurrowCinema")]
public class DataController(Draws draws, Folders folders, Tastes tastes) : BurrowController
{
    [HttpGet("draws")]
    public ActionResult ListDraws() => Json(draws.List(Me));

    [HttpPost("draws")]
    public async Task<ActionResult> CreateDraw() => Json(draws.Create(Me, await Body<NewDraw>().ConfigureAwait(false)), 201);

    [HttpGet("draws/{id}")]
    public ActionResult GetDraw(string id) => Json(draws.Get(id, Me));

    [HttpDelete("draws/{id}")]
    public ActionResult DeleteDraw(string id) => Done(() => draws.Delete(id, Me));

    [HttpPost("draws/{id}/end")]
    public ActionResult EndDraw(string id) => Done(() => draws.End(id, Me));

    [HttpPut("draws/{id}/swipes/{key}")]
    public async Task<ActionResult> Swipe(string id, string key)
    {
        var swipe = await Body<SwipeRequest>().ConfigureAwait(false);
        return Done(() => draws.Swipe(id, Me, key, swipe.Like));
    }

    [HttpDelete("draws/{id}/swipes/{key}")]
    public ActionResult TakeBackSwipe(string id, string key) => Done(() => draws.Swipe(id, Me, key, null));

    [HttpGet("stats")]
    public ActionResult Stats() => Json(draws.Stats(Me));

    [HttpGet("folders")]
    public ActionResult ListFolders() => Json(folders.List(Me));

    [HttpPut("folders/{id}")]
    public async Task<ActionResult> ShareFolder(string id) => Json(folders.Share(id, Me, await Body<ShareRequest>().ConfigureAwait(false)));

    [HttpDelete("folders/{id}")]
    public ActionResult DeleteFolder(string id) => Done(() => folders.Delete(id, Me));

    [HttpPut("folders/{id}/name")]
    public async Task<ActionResult> RenameFolder(string id)
    {
        var folder = await Body<NameRequest>().ConfigureAwait(false);
        return Done(() => folders.Rename(id, Me, folder.Name));
    }

    [HttpPut("folders/{id}/items/{key}")]
    public async Task<ActionResult> AddToFolder(string id, string key)
    {
        var item = await Body<Title>().ConfigureAwait(false);
        return Done(() => folders.Add(id, Me, item with { Key = key }));
    }

    [HttpDelete("folders/{id}/items/{key}")]
    public ActionResult RemoveFromFolder(string id, string key) => Done(() => folders.Remove(id, Me, key));

    [HttpGet("taste")]
    public ActionResult GetTaste() => Json(tastes.Get(Me));

    [HttpDelete("taste")]
    public ActionResult ClearTaste() => Done(() => tastes.Clear(Me));

    [HttpPut("taste/swipes/{key}")]
    public async Task<ActionResult> Answer(string key)
    {
        var swipe = await Body<TasteSwipe>().ConfigureAwait(false);
        return Done(() => tastes.Answer(Me, key, swipe));
    }

    [HttpDelete("taste/swipes/{key}")]
    public ActionResult RemoveAnswer(string key) => Done(() => tastes.Remove(Me, key));

    [HttpPut("taste/text")]
    public async Task<ActionResult> SetTasteText()
    {
        var taste = await Body<TextRequest>().ConfigureAwait(false);
        return Done(() => tastes.SetText(Me, taste.Text, taste.TextSwipes));
    }
}
