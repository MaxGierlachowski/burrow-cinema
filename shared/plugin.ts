import type { ArrKind } from './arr'
import { t } from './i18n'
import { JellyfinError, request, type Session } from './jellyfin'
import { load, save } from './storage'

/**
 * The Burrow Cinema plugin of the Jellyfin server (jellyfin-plugin/). An admin enters Radarr, Sonarr and TMDB there
 * once; the apps never see a key. It also keeps draws, shared folders and swipe answers, answers Claude (MCP) and
 * brings audiobooks from Shelfarr and Audiobookshelf (shared/audiobooks.ts).
 */
export type Plugin = Record<ArrKind, object | null> & {
  /** TMDB is set up. Missing in version 1.0, which only knows Radarr and Sonarr. */
  tmdb?: boolean
  /** Audiobook requests (Shelfarr) and the audiobook library (Audiobookshelf). Missing before version 1.2. */
  shelfarr?: { url?: string } | null
  audiobookshelf?: { url?: string } | null
  isAdmin: boolean
  /** The user may delete media in Jellyfin, so also files in Radarr and Sonarr. */
  canDelete: boolean
}

export const PLUGIN_PATH = '/BurrowCinema'
export const PLUGIN_GUIDE = 'https://github.com/MaxGierlachowski/burrow-cinema/blob/main/jellyfin-plugin/README.md'
export const PLUGIN_HINT = t('Das richtet der Admin deines Jellyfin Servers einmal für alle ein, im Burrow Cinema Plugin von Jellyfin.')

const cacheKey = (s: Session) => `bc.arrPlugin.${s.userId}`

/** What the plugin offers, or null without it. When Jellyfin does not answer, the last known state stays. */
export async function loadPlugin(session: Session): Promise<Plugin | null> {
  try {
    const plugin = await request<Plugin>(session, `${PLUGIN_PATH}/Arr`)
    save(cacheKey(session), plugin)
    return plugin
  } catch (err) {
    if (!(err instanceof JellyfinError && err.status === 404)) return load<Plugin | null>(cacheKey(session), null)
    save(cacheKey(session), null)
    return null
  }
}
