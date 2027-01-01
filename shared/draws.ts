import type { FolderItem } from './folders'
import { authHeader, type Session } from './jellyfin'
import { getPlatform } from './platform'
import { PLUGIN_PATH } from './plugin'
import { getPlugin, getSession, getSettings } from './userSettings'
import { locale, t } from './i18n'

export type DrawStatus = 'scheduled' | 'running' | 'ended'

/**
 * Draws change on other devices (votes, an early end by the creator), so they are always loaded fresh when shown,
 * also when the app comes back to the foreground, and polled while not ended.
 */
/** Running draws in which the user still has titles to swipe, for the count on the way to the Auslosung. */
export const openDraws = (draws: DrawSummary[], userId: string) =>
  draws.filter((d) => d.status === 'running' && (d.participants.find((p) => p.id === userId)?.swiped ?? 0) < d.itemCount).length

export const DRAW_FRESH = { staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: 'always' } as const
export const drawPolling = (status?: DrawStatus) => (status === 'ended' ? false : 15_000)
export type DrawItemType = 'Movie' | 'Series' | 'Movie,Series'
export type Participant = { id: string; name: string; swiped: number }

export type DrawSummary = {
  id: string
  title: string
  owner: { id: string; name: string }
  isOwner: boolean
  itemType: DrawItemType
  sourceLabel: string
  startsAt: number
  endsAt: number
  status: DrawStatus
  itemCount: number
  posters: string[]
  participants: Participant[]
}

export type DrawItem = FolderItem
export type Vote = { key: string; likes: number; votes: number }

export type DrawDetail = DrawSummary & {
  items: DrawItem[]
  mySwipes: Record<string, boolean>
  results: Vote[] | null
}

export type StatRow = DrawItem & { likes: number; votes: number; draws: number }

export type NewDraw = {
  title: string
  itemType: DrawItemType
  sourceLabel: string
  startsAt: number
  endsAt: number
  invitees: { id: string; name: string }[]
  items: FolderItem[]
}

/** The Burrow Cinema server from before the plugin. */
const oldServer = () => getSettings().drawServer || getPlatform().bundledServer

/** Where draws, shared folders and swipe answers live: the plugin of Jellyfin, until then the old server. */
export function dataServer() {
  if (getPlugin()?.tmdb !== undefined) return getSession()!.server + PLUGIN_PATH
  const old = oldServer()
  return old && `${old}/api`
}

/** Who asks TMDB with the token of the admin. */
export function tmdbServer() {
  if (getPlugin()?.tmdb) return dataServer()
  const old = oldServer()
  return old && `${old}/api`
}

/** The address for Claude and other MCP clients. */
export const mcpAddress = () => dataServer()?.replace(/\/api$/, '').concat('/mcp')

/** Call to one of these servers, signed in with the Jellyfin token. */
export async function api<T>(s: Session, path: string, init: RequestInit = {}, server = dataServer()): Promise<T> {
  if (!server) throw new Error(t('Dafür braucht es das Burrow Cinema Plugin in Jellyfin'))
  const res = await fetch(server + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: authHeader(s.token) },
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.message ? t(body.message) : t`Fehler ${res.status}`)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const listDraws = (s: Session) => api<DrawSummary[]>(s, '/draws')
export const getDraw = (s: Session, id: string) => api<DrawDetail>(s, `/draws/${id}`)
export const getStats = (s: Session) => api<StatRow[]>(s, '/stats')
export const endDraw = (s: Session, id: string) => api(s, `/draws/${id}/end`, { method: 'POST' })
export const deleteDraw = (s: Session, id: string) => api(s, `/draws/${id}`, { method: 'DELETE' })

export function createDraw(s: Session, draw: NewDraw) {
  return api<DrawSummary>(s, '/draws', { method: 'POST', body: JSON.stringify(draw) })
}

export function swipe(s: Session, id: string, key: string, like: boolean | null) {
  const path = `/draws/${id}/swipes/${encodeURIComponent(key)}`
  return like === null
    ? api(s, path, { method: 'DELETE' })
    : api(s, path, { method: 'PUT', body: JSON.stringify({ like }) })
}

/** Same order on every visit for the same user, but different between users. */
export function shuffleFor<T>(items: T[], seedText: string) {
  let seed = [...seedText].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261)
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

const dateFormat = new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export const formatDate = (ms: number) => dateFormat.format(ms)

const UNITS: [limit: number, size: number, one: string, many: string][] = [
  [60, 1, t('Minute'), t('Minuten')],
  [48 * 60, 60, t('Stunde'), t('Stunden')],
  [Infinity, 24 * 60, t('Tag'), t('Tagen')],
]

/** "in 3 Stunden", "vor 2 Tagen"; written by hand because Hermes lacks Intl.RelativeTimeFormat. */
export function formatRelative(ms: number) {
  const minutes = Math.round((ms - Date.now()) / 60_000)
  if (minutes === 0) return t('jetzt')
  const [, size, one, many] = UNITS.find(([limit]) => Math.abs(minutes) < limit)!
  const n = Math.round(Math.abs(minutes) / size)
  const unit = n === 1 ? one : many
  return minutes > 0 ? t`in ${n} ${unit}` : t`vor ${n} ${unit}`
}

export function describeStatus(draw: DrawSummary) {
  if (draw.status === 'running') return t`Endet ${formatRelative(draw.endsAt)}`
  if (draw.status === 'scheduled') return t`Startet ${formatRelative(draw.startsAt)}`
  return t`Beendet ${formatDate(draw.endsAt)}`
}

export const TYPE_LABEL: Record<DrawItemType, string> = { Movie: t('Filme'), Series: t('Serien'), 'Movie,Series': t('Filme und Serien') }
