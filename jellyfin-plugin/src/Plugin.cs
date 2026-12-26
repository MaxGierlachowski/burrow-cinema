using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Address and API key of one Radarr or Sonarr.</summary>
public class ArrServer
{
    public string Url { get; set; } = string.Empty;

    public string ApiKey { get; set; } = string.Empty;
}

/// <summary>Stored by Jellyfin on the server. Only administrators can read plugin configurations.</summary>
public class PluginConfiguration : BasePluginConfiguration
{
    public ArrServer Radarr { get; set; } = new();

    public ArrServer Sonarr { get; set; } = new();

    /// <summary>API key (v3) or read access token (v4) of TMDB.</summary>
    public string TmdbToken { get; set; } = string.Empty;

    /// <summary>Only for a mirror or a proxy in front of TMDB.</summary>
    public string TmdbUrl { get; set; } = "https://api.themoviedb.org/3";
}

public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    public Plugin(IApplicationPaths paths, IXmlSerializer serializer)
        : base(paths, serializer)
    {
        Instance = this;
    }

    public static Plugin? Instance { get; private set; }

    public override string Name => "Burrow Cinema";

    public override Guid Id => Guid.Parse("b9f0c0c5-3a5e-4a53-9d0b-5e6c1a7f2d84");

    public override string Description => "Everything Burrow Cinema needs next to Jellyfin: requests through Radarr and Sonarr, Discover with TMDB, draws, shared folders and Claude.";

    public IEnumerable<PluginPageInfo> GetPages() =>
        [new PluginPageInfo { Name = "BurrowCinema", EmbeddedResourcePath = $"{GetType().Namespace}.config.html" }];
}
