using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.BurrowCinema;

/// <summary>Jellyfin calls this at the start and hands the services to the controllers.</summary>
public class Services : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost host)
    {
        services.AddSingleton<Database>();
        services.AddSingleton<Draws>();
        services.AddSingleton<Folders>();
        services.AddSingleton<Tastes>();
        services.AddSingleton<TmdbClient>();
        services.AddSingleton<OAuth>();
        services.AddSingleton<Shelfarr>();
        services.AddSingleton<Audiobookshelf>();
        services.AddSingleton<AudiobookRequests>();
        services.AddSingleton<Listening>();
        services.AddScoped<McpTools>();
    }
}
