import type { ArrKind } from './arr'
import { JellyfinError, request, type Session } from './jellyfin'
import { load, save } from './storage'

/**
 * The Burrow Cinema plugin of the Jellyfin server (jellyfin-plugin/). It holds the Radarr and Sonarr API keys an
 * admin entered once and passes the calls of every user on, so the apps never see a key.
 */
export type ArrPlugin = Record<ArrKind, { /** For admins only. */ url: string | null } | null> & {
  isAdmin: boolean
  /** The user may delete media in Jellyfin, so also files in Radarr and Sonarr. */
  canDelete: boolean
}

export const PLUGIN_PATH = '/BurrowCinema/Arr'

const cacheKey = (s: Session) => `bc.arrPlugin.${s.userId}`

/** What the plugin offers, or null without it. When Jellyfin does not answer, the last known state stays. */
export async function loadArrPlugin(session: Session): Promise<ArrPlugin | null> {
  try {
    const plugin = await request<ArrPlugin>(session, PLUGIN_PATH)
    save(cacheKey(session), plugin)
    return plugin
  } catch (err) {
    if (!(err instanceof JellyfinError && err.status === 404)) return load<ArrPlugin | null>(cacheKey(session), null)
    save(cacheKey(session), null)
    return null
  }
}
