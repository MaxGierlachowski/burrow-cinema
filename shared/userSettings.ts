import type { ArrKeys, ArrKind, RequestOptions } from './arr'
import type { DiscoverSettings } from './discover/types'
import type { PlayDefaults } from './playFlow'
import { getCustomPref, setCustomPref, type Session } from './jellyfin'
import { loadPlugin, type Plugin } from './plugin'
import { load, save } from './storage'
import { t } from './i18n'

/** Settings that follow the Jellyfin user to every device. */
export type UserSettings = {
  /** Own keys from before the Burrow Cinema plugin (plugin.ts). They count until the plugin takes over. */
  arr?: ArrKeys
  /** The Burrow Cinema server from before the plugin, which kept draws and shared folders. */
  drawServer?: string
  lastRequest?: Partial<Record<ArrKind, RequestOptions>>
  /** Defaults of the Abspielen button for titles that are not in Jellyfin yet. */
  playDefaults?: PlayDefaults
  discover?: DiscoverSettings
}

// Own preferences document, so writes never race with the folders document.
const PREF_DOC = 'burrowcinema-settings'
const PREF_KEY = 'settings'
const LEGACY_KEYS = ['bc.arr', 'bc.drawServer', 'bc.request.radarr', 'bc.request.sonarr']

let current: { session: Session; settings: UserSettings; plugin: Plugin | null } | null = null

const cacheKey = (s: Session) => `bc.settings.${s.userId}`

/** Settings from before they were synced lived per device; they move to the first user who signs in. */
function takeLegacy(): UserSettings {
  const legacy: UserSettings = {
    arr: load<ArrKeys | undefined>('bc.arr', undefined),
    drawServer: load<string | undefined>('bc.drawServer', undefined),
    lastRequest: {
      radarr: load<RequestOptions | undefined>('bc.request.radarr', undefined),
      sonarr: load<RequestOptions | undefined>('bc.request.sonarr', undefined),
    },
  }
  LEGACY_KEYS.forEach((key) => save(key, null))
  return legacy
}

const hasValues = (s: UserSettings) => Boolean(s.arr && Object.keys(s.arr).length) || Boolean(s.drawServer)

/** Loads the user's settings from Jellyfin, falling back to the local copy when offline. Never throws. */
export async function syncSettings(session: Session): Promise<UserSettings> {
  const loadingPlugin = loadPlugin(session)
  let settings = load<UserSettings>(cacheKey(session), {})
  const legacy = takeLegacy()
  try {
    const remote = await getCustomPref(session, PREF_KEY, PREF_DOC)
    if (remote) settings = JSON.parse(remote)
    else {
      if (!hasValues(settings) && hasValues(legacy)) settings = legacy
      if (hasValues(settings)) await setCustomPref(session, PREF_KEY, JSON.stringify(settings), PREF_DOC)
    }
  } catch {
    // Offline or Jellyfin hiccup: keep working with the local copy.
  }
  save(cacheKey(session), settings)
  current = { session, settings, plugin: await loadingPlugin }
  await dropOwnKeys().catch(() => undefined)
  return current.settings
}

/** Removes the user's own keys for what the plugin serves, from this device and from the Jellyfin profile. */
async function dropOwnKeys() {
  const { settings, plugin } = current!
  const { radarr, sonarr } = settings.arr ?? {}
  const { tmdb, seerr, ...discover } = settings.discover ?? {}
  const change: Partial<UserSettings> = {}
  if ((plugin?.radarr && radarr) || (plugin?.sonarr && sonarr)) {
    change.arr = { radarr: plugin.radarr ? undefined : radarr, sonarr: plugin.sonarr ? undefined : sonarr }
  }
  if (plugin?.tmdb && (tmdb || seerr)) change.discover = discover
  if (Object.keys(change).length) await updateSettings(change)
}

export const getSettings = (): UserSettings => current?.settings ?? {}
export const getSession = () => current?.session
export const getPlugin = () => current?.plugin ?? null

export function clearSettings() {
  current = null
}

/** Saves locally right away, then in the Jellyfin profile. Rejects if the profile could not be updated. */
export async function updateSettings(change: Partial<UserSettings>) {
  if (!current) throw new Error(t('Nicht angemeldet'))
  current.settings = { ...current.settings, ...change }
  save(cacheKey(current.session), current.settings)
  await setCustomPref(current.session, PREF_KEY, JSON.stringify(current.settings), PREF_DOC)
}
