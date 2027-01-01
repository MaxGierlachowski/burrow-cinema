import { authHeader, type Session } from './jellyfin'
import { t } from './i18n'
import type { ListenApi, ListenBook } from './listen.ts'
import type { Chapter } from './listening.ts'
import { emitUnauthorized } from './platform'
import { PLUGIN_PATH, type Plugin } from './plugin'

/**
 * Audiobooks through the Burrow Cinema plugin of Jellyfin (jellyfin-plugin/src/Audiobooks): requests go to Shelfarr,
 * the library and playback to Audiobookshelf, with one Audiobookshelf account per Jellyfin user that the plugin makes.
 * The app only talks to Jellyfin; covers and tracks have addresses that work without a login header.
 */

/** What is set up: the library (Audiobookshelf) and requests (Shelfarr) each on their own. */
export const audiobooksSetUp = (plugin: Plugin | null) => ({ library: !!plugin?.audiobookshelf, requests: !!plugin?.shelfarr })

export type Progress = { currentTime: number; progress: number; isFinished: boolean; lastUpdate?: number }

export type Audiobook = {
  id: string
  title: string
  subtitle?: string
  author?: string
  narrator?: string
  series?: string
  /** As Audiobookshelf has it: a code or a name such as German. */
  language?: string
  /** Seconds. */
  duration?: number
  /** Full address, loads without a login header. */
  cover: string
  progress: Progress | null
  /** Audiobookshelf knows the book, but its files are gone (or unreadable). Missing before plugin 1.3. */
  missing?: boolean
}

/** series is the full list here, with the position in each. */
export type AudiobookDetail = Omit<Audiobook, 'series'> & {
  description?: string
  authors: string[]
  narrators: string[]
  series: { name: string; sequence?: string }[]
  genres: string[]
  year?: string
  publisher?: string
  chapters: Chapter[]
  /** Where each audio file starts and how long it is, for books without chapters. */
  tracks?: { startOffset: number; duration: number }[]
  /** Bytes of all files. */
  size?: number
  /** The user may delete it (the right to delete media in Jellyfin). Missing before plugin 1.3. */
  canDelete?: boolean
}

export type AudiobookPage = { items: Audiobook[]; total: number; page: number; limit: number }
export type AudiobookSort = 'added' | 'title' | 'author' | 'published'
export type Library = { id: string; name: string }

export type Track = {
  index: number
  /** Where the track starts in the whole book, in seconds. */
  startOffset: number
  duration: number
  mimeType?: string
  /** Full address with the playback id; supports ranges. */
  url: string
}

/** A running playback. Its id is only valid for this user, device and book, until closed or six idle hours. */
export type Playback = { id: string; itemId: string; currentTime: number; duration: number; tracks: Track[]; chapters: Chapter[] }

/** A book Shelfarr found. requests and inLibrary say what already exists, in which language. */
export type AudiobookResult = {
  workId: string
  title: string
  author?: string
  year?: number
  cover?: string
  series?: string
  seriesPosition?: string
  /** Publishers of editions, where the search knows them (plugin 1.3). */
  publishers?: string[]
  /** Where the entry comes from, with a link to it. */
  sources?: { name: string; url?: string }[]
  /** Equal entries (same title, author and year) the plugin folded into this one. */
  twins?: number
  /** id only for the user's own requests. */
  requests: { id?: number; language: string; mine: boolean }[]
  inLibrary: { id: string; language: string | null }[]
}

/** A known audiobook recording of a work (Audible through Audiobookshelf). A request may bring another one. */
export type Recording = {
  title: string
  subtitle?: string
  author?: string
  narrator?: string
  publisher?: string
  year?: string
  cover?: string
  description?: string
  language?: string
  /** Seconds. */
  duration?: number
  abridged?: boolean
}

export type NewAudiobookRequest = Pick<AudiobookResult, 'workId' | 'title' | 'author' | 'year' | 'cover' | 'series' | 'seriesPosition'> & {
  language: string
}

/** Shelfarr's states, plus cancelled (by the plugin) and unknown (Shelfarr does not know the request any more). */
export type RequestStatus =
  | 'pending' | 'searching' | 'not_found' | 'downloading' | 'processing' | 'completed' | 'failed' | 'awaiting_purchase' | 'cancelled' | 'unknown'

export type AudiobookRequest = {
  id: number
  workId: string
  title: string
  author?: string
  language: string
  cover?: string
  year?: number
  status: RequestStatus
  /** Shelfarr waits for someone, e.g. to choose a release. */
  attention: boolean
  issue?: string
  /** The book in the library, once the plugin found exactly one that fits. */
  itemId?: string
  createdAt: number
  mine: boolean
  requestedBy: string
}

export type Release = {
  id: number
  title: string
  indexer?: string
  seeders?: number
  size?: number
  language?: string
  confidence?: number
  status?: string
  downloadable?: boolean
  blocklisted?: boolean
}

export const STATUS_LABEL: Record<RequestStatus, string> = {
  pending: t('Angefragt'),
  searching: t('Wird gesucht'),
  not_found: t('Nicht gefunden'),
  downloading: t('Wird geladen'),
  processing: t('Wird verarbeitet'),
  completed: t('Fertig'),
  failed: t('Fehlgeschlagen'),
  awaiting_purchase: t('Nur zum Kaufen'),
  cancelled: t('Abgebrochen'),
  unknown: t('Unbekannt'),
}

/** Error of the plugin with its status: 404 for a playback that ended, 409 for a request that exists. */
export class AudiobookError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const base = (s: Session) => `${s.server}${PLUGIN_PATH}/Audiobooks`

async function call<T>(s: Session, path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(base(s) + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: authHeader(s.token) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 401) {
    emitUnauthorized()
    throw new AudiobookError(401, t('Sitzung abgelaufen, bitte neu anmelden'))
  }
  if (!res.ok) {
    const error = await res.json().catch(() => null)
    throw new AudiobookError(res.status, error?.message ? t(error.message) : t`Fehler ${res.status}`)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

const query = (values: Record<string, string | number | boolean | undefined>) =>
  new URLSearchParams(Object.entries(values).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()

const withCover = <T extends { cover: string }>(s: Session, book: T): T => ({ ...book, cover: s.server + book.cover })

// Requests (Shelfarr)
export const searchAudiobooks = (s: Session, q: string) => call<AudiobookResult[]>(s, `/search?${query({ q })}`)
/** Known recordings of a work in a language; empty with older plugins and whenever the metadata search does not answer. */
export async function knownRecordings(s: Session, work: { title: string; author?: string }, language: string): Promise<Recording[]> {
  if (!work.author) return []
  try {
    return await call<Recording[]>(s, `/editions?${query({ title: work.title, author: work.author, language })}`)
  } catch {
    return []
  }
}
export const requestAudiobook = (s: Session, book: NewAudiobookRequest) => call<AudiobookRequest>(s, '/requests', 'POST', book)
/** The user's requests, newest first; an admin can ask for everyone's. */
export const listAudiobookRequests = (s: Session, all = false) => call<AudiobookRequest[]>(s, `/requests${all ? '?all=true' : ''}`)
export const getAudiobookRequest = (s: Session, id: number) => call<AudiobookRequest>(s, `/requests/${id}`)
export const cancelAudiobookRequest = (s: Session, id: number) => call<AudiobookRequest>(s, `/requests/${id}`, 'DELETE')
/** Releases to choose from when Shelfarr does not pick one itself. */
export const listReleases = (s: Session, id: number) => call<Release[]>(s, `/requests/${id}/releases`)
export const grabRelease = (s: Session, id: number, releaseId: number) => call<AudiobookRequest>(s, `/requests/${id}/grab`, 'POST', { releaseId })

// Library (Audiobookshelf)
export const listLibraries = (s: Session) => call<Library[]>(s, '/libraries')

/** One page of a library (the first book library without one). Ebooks are left out, so a page can be shorter. */
export async function listAudiobooks(s: Session, options: { library?: string; page?: number; limit?: number; sort?: AudiobookSort } = {}) {
  const page = await call<AudiobookPage>(s, `/items?${query(options)}`)
  return { ...page, items: page.items.map((book) => withCover(s, book)) }
}

export const searchLibrary = async (s: Session, q: string) => (await call<Audiobook[]>(s, `/items/search?${query({ q })}`)).map((book) => withCover(s, book))
export const getAudiobook = async (s: Session, id: string) => withCover(s, await call<AudiobookDetail>(s, `/items/${encodeURIComponent(id)}`))
export const continueListening = async (s: Session) => (await call<Audiobook[]>(s, '/continue')).map((book) => withCover(s, book))

/** Deletes the book and its files in Audiobookshelf, for everybody. */
export const deleteAudiobook = (s: Session, id: string) => call<{ filesLeft?: boolean } | undefined>(s, `/items/${encodeURIComponent(id)}`, 'DELETE')

/** Audiobookshelf removed the entry but not every file (it only logs that); a later scan brings the book back. */
export const FILES_LEFT = t('Der Eintrag ist gelöscht, aber Audiobookshelf konnte nicht alle Dateien entfernen. Ein späterer Scan bringt das Hörbuch zurück.')

export const MISSING_LABEL = t('Datei fehlt auf dem Server')

export const setFinished = (s: Session, id: string, finished: boolean) =>
  call<void>(s, `/items/${encodeURIComponent(id)}/progress`, 'PUT', { finished })

/** Stores a position without a playback, e.g. after the playback ended or offline. */
export const saveProgress = (s: Session, id: string, currentTime: number) =>
  call<void>(s, `/items/${encodeURIComponent(id)}/progress`, 'PUT', { currentTime })

// Playback
export async function startPlayback(s: Session, id: string): Promise<Playback> {
  const playback = await call<Playback>(s, `/items/${encodeURIComponent(id)}/play`, 'POST')
  return { ...playback, tracks: playback.tracks.map((track) => ({ ...track, url: s.server + track.url })) }
}

/**
 * Reports the position (seconds in the whole book) and the seconds listened since the last report. A 404 means the
 * playback ended (closed elsewhere, idle too long): start it again; the position is kept with saveProgress.
 */
export const syncPlayback = (s: Session, playbackId: string, currentTime: number, timeListened: number) =>
  call<void>(s, `/sessions/${playbackId}/sync`, 'POST', { currentTime, timeListened })

export const closePlayback = (s: Session, playbackId: string, currentTime: number, timeListened: number) =>
  call<void>(s, `/sessions/${playbackId}/close`, 'POST', { currentTime, timeListened })

/** The player's view of a book from the library. */
export const listenBook = (book: AudiobookDetail): ListenBook => ({
  id: book.id,
  title: book.title,
  author: book.author,
  cover: book.cover,
  duration: book.duration ?? 0,
  chapters: book.chapters,
  tracks: book.tracks,
  progress: book.progress,
  missing: book.missing,
})

/** The calls of the shared player (shared/listen.ts) for one session. */
export const listenApi = (s: Session): ListenApi => ({
  start: (id) => startPlayback(s, id),
  sync: (id, time, listened) => syncPlayback(s, id, time, listened),
  close: (id, time, listened) => closePlayback(s, id, time, listened),
  save: (id, time) => saveProgress(s, id, time),
  progress: async (id) => (await getAudiobook(s, id)).progress ?? null,
})

export * from './listening.ts'
