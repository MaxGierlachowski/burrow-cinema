import { api, tmdbServer } from '../draws'
import { locale } from '../i18n'
import type { Session } from '../jellyfin'
import { getPlugin, getSettings, updateSettings } from '../userSettings'
import { normalizeUrl } from '../storage'
import { seerrSource } from './seerr.ts'
import { query, tmdbKeyGetter, tmdbSource } from './tmdb.ts'
import type { DiscoverSettings, DiscoverSource } from './types.ts'

const TMDB_URL = 'https://api.themoviedb.org/3'

export const discoverSettings = (): DiscoverSettings => getSettings().discover ?? {}

export function setDiscover(change: Partial<DiscoverSettings>) {
  const next = { ...discoverSettings(), ...change }
  if (next.ai) next.ai = { ...next.ai, url: normalizeUrl(next.ai.url) }
  return updateSettings({ discover: next })
}

/**
 * Where Entdecken gets its titles: TMDB through the Burrow Cinema plugin of Jellyfin. Until an admin has set it up
 * there, an own TMDB key or Seerr from before still counts, then the old Burrow Cinema server.
 */
export function discoverSource(s: Session): DiscoverSource | undefined {
  const d = discoverSettings()
  const language = locale()
  const server = tmdbServer()
  const viaServer = server && tmdbSource((path, params) => api(s, `/tmdb${path}?${query(params)}`, {}, server), 'Burrow Cinema', language)
  if (getPlugin()?.tmdb) return viaServer || undefined
  if (d.tmdb?.apiKey) return tmdbSource(tmdbKeyGetter(d.tmdb.url ?? TMDB_URL, d.tmdb.apiKey), 'TMDB', language)
  if (d.seerr?.url) return seerrSource(d.seerr, language)
  return viaServer || undefined
}
