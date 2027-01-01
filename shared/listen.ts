import type { Playback, Progress, Track } from './audiobooks.ts'
import { t } from './i18n.ts'
import { MISSING, bookChapters, chapterAt, positionOf, trackAt, type Chapter } from './listening.ts'

/**
 * Plays one audiobook at a time for both clients: keeps the position across tracks and chapters, reports it to the
 * plugin (shared/audiobooks.ts) and survives network loss. The sound comes from an engine the client brings (the app:
 * expo-audio, the web: an audio element); it reports its state with status(). Everything runs on those reports and on
 * the user's actions, never on timers, because Android pauses JS timers in the background.
 */

export type ListenBook = {
  id: string
  title: string
  author?: string
  cover?: string
  duration: number
  chapters?: Chapter[]
  tracks?: { startOffset: number; duration: number }[]
  progress: Progress | null
  /** Its files are gone on the server: it cannot play. */
  missing?: boolean
}

/** What the engine reports: the track (its place in the list) and the seconds in it. */
export type EngineStatus = { track: number; offset: number; playing: boolean; buffering?: boolean; error?: string | null }
export type LockScreen = { title: string; artist?: string; album?: string; artwork?: string }
type Spot = { track: number; offset: number }

export interface ListenEngine {
  /** Plays the tracks from a spot, or only loads them (play false). */
  load(tracks: Track[], at: Spot, play: boolean, rate: number, lockScreen: LockScreen): void
  play(): void
  pause(): void
  seek(at: Spot): void
  setRate(rate: number): void
  setLockScreen(lockScreen: LockScreen): void
  unload(): void
  /** False when the device surely cannot play this type; undefined when it cannot tell. */
  canPlay?(mimeType: string): boolean | undefined
}

/** The plugin's calls for one user (shared/audiobooks.ts); errors carry the HTTP status, network errors none. */
export interface ListenApi {
  start(itemId: string): Promise<Playback>
  sync(playbackId: string, currentTime: number, timeListened: number): Promise<void>
  close(playbackId: string, currentTime: number, timeListened: number): Promise<void>
  save(itemId: string, currentTime: number): Promise<void>
  progress(itemId: string): Promise<Progress | null>
}

export interface ListenStorage {
  load<T>(key: string, fallback: T): T
  save(key: string, value: unknown): void
}

export type Sleep = { kind: 'minutes'; minutes: number; endsAt: number } | { kind: 'chapter'; end: number }

export type ListenState = {
  book: (ListenBook & { chapters: Chapter[] }) | null
  phase: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
  playing: boolean
  buffering: boolean
  /** Seconds in the whole book. */
  position: number
  rate: number
  sleep: Sleep | null
  /** Where the user was before a jump to a chapter, offered for a short while. */
  undo: { position: number; until: number } | null
}

export const SYNC_EVERY = 15_000
export const UNDO_FOR = 10_000
export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2]
export const SLEEP_MINUTES = [5, 15, 30, 45, 60]
/** A second 404 within this time does not restart the playback again. */
const RESTART_PAUSE = 30_000

/** A position kept on the device while the plugin was not reachable, with the time it was taken (ms). */
export type Pending = { position: number; at: number }

/** Whether the position on the device is newer than the server's, which may come from another device. */
export const newerLocal = (pending: Pending | undefined, server: Progress | null | undefined) =>
  !!pending && !(server?.lastUpdate && server.lastUpdate >= pending.at)

/** Seconds really listened between two reports while playing; seeks (a jump larger than the time allows) count 0. */
export function listenedBetween(from: { position: number; at: number }, to: { position: number; at: number }, rate: number) {
  const moved = to.position - from.position
  const wall = (to.at - from.at) / 1000
  if (moved <= 0 || wall <= 0 || moved > wall * rate + 1.5) return 0
  return Math.min(wall, moved / rate)
}

/** The position to resume at: the device's when newer than the server's, the start again for a finished book. */
export function resumeAt(book: Pick<ListenBook, 'duration' | 'progress'>, serverTime: number, pending: Pending | undefined) {
  const position = newerLocal(pending, book.progress) ? pending!.position : serverTime
  return book.progress?.isFinished || position >= book.duration - 1 ? 0 : Math.max(0, position)
}

const statusOf = (err: unknown) =>
  typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : undefined
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

const IDLE: ListenState = {
  book: null,
  phase: 'idle',
  error: null,
  playing: false,
  buffering: false,
  position: 0,
  rate: 1,
  sleep: null,
  undo: null,
}

export class Listener {
  private state: ListenState
  private subscribers = new Set<() => void>()
  private playback: Playback | null = null
  private track = 0
  /** The last report while playing, to count the time listened. */
  private last: { position: number; at: number } | null = null
  private listened = 0
  private lastReport = 0
  private reporting: Promise<void> | null = null
  private again = false
  private restartedAt = -Infinity
  /** A restart is waiting for the plugin: the engine's reports of the old stream are ignored meanwhile. */
  private restarting = false
  /** The stream failed and could not be opened again (offline, say): play and coming back try again. */
  private broken: { play: boolean } | null = null
  /** A seek the engine has not reported yet: reports of the old place are ignored for a moment. */
  private expect: { position: number; until: number } | null = null
  private chapter = -1
  /** Bumped by open and stop, so answers for an earlier book are dropped. */
  private generation = 0
  private readonly deps: {
    engine: ListenEngine
    api: ListenApi
    storage: ListenStorage
    user: string
    now: () => number
    onPlay?: () => void
  }

  constructor(deps: {
    engine: ListenEngine
    api: ListenApi
    storage: ListenStorage
    user: string
    now?: () => number
    onPlay?: () => void
  }) {
    this.deps = { now: Date.now, ...deps }
    this.state = { ...IDLE, rate: deps.storage.load('bc.listen.rate', 1) }
  }

  subscribe = (fn: () => void) => {
    this.subscribers.add(fn)
    return () => void this.subscribers.delete(fn)
  }

  getState = () => this.state

  private set(change: Partial<ListenState>) {
    this.state = { ...this.state, ...change }
    this.subscribers.forEach((fn) => fn())
  }

  private get pendingKey() {
    return `bc.listen.pending.${this.deps.user}`
  }

  private pendings = () => this.deps.storage.load<Record<string, Pending>>(this.pendingKey, {})

  private keep(itemId: string, position: number) {
    this.deps.storage.save(this.pendingKey, { ...this.pendings(), [itemId]: { position, at: this.deps.now() } })
  }

  private drop(itemId: string) {
    const { [itemId]: _, ...rest } = this.pendings()
    this.deps.storage.save(this.pendingKey, rest)
  }

  private lockScreen(): LockScreen {
    const book = this.state.book!
    const chapter = book.chapters[chapterAt(book.chapters, this.state.position)]
    return { title: chapter?.title ?? book.title, artist: book.author, album: book.title, artwork: book.cover }
  }

  /** Opens a book and plays it from the saved position, or from `at` (seconds in the book). */
  async open(book: ListenBook, { play = true, at }: { play?: boolean; at?: number } = {}) {
    const current = this.state.book
    if (current?.id === book.id && this.playback && this.state.phase === 'ready') {
      if (at !== undefined) this.seekTo(at, { jump: true })
      if (play) await this.play()
      return
    }
    await this.stop()
    const generation = ++this.generation
    const chapters = bookChapters(book.chapters, book.tracks)
    if (book.missing) {
      this.set({ ...IDLE, rate: this.state.rate, book: { ...book, chapters }, phase: 'error', position: book.progress?.currentTime ?? 0, error: MISSING })
      return
    }
    this.set({ ...IDLE, rate: this.state.rate, book: { ...book, chapters }, phase: 'loading', position: book.progress?.currentTime ?? 0 })
    let playback: Playback
    try {
      playback = await this.deps.api.start(book.id)
    } catch (err) {
      if (generation === this.generation) this.set({ phase: 'error', error: message(err) })
      return
    }
    if (generation !== this.generation) return
    const unplayable = playback.tracks.find((track) => track.mimeType && this.deps.engine.canPlay?.(track.mimeType) === false)
    if (unplayable || !playback.tracks.length) {
      this.set({
        phase: 'error',
        error: t`Dieses Gerät kann das Format ${unplayable?.mimeType ?? '?'} nicht abspielen. Der Admin kann das Hörbuch in Audiobookshelf umwandeln.`,
      })
      void this.deps.api.close(playback.id, book.progress?.currentTime ?? 0, 0).catch(() => undefined)
      return
    }
    this.playback = playback
    const pending = this.pendings()[book.id]
    const fromDevice = at === undefined && newerLocal(pending, book.progress)
    if (pending && !fromDevice) this.drop(book.id)
    const resume = resumeAt(book, playback.currentTime, pending)
    const position = at ?? resume
    // Starting at a chapter can be undone like any jump: back to where the user was.
    const undo = at !== undefined && Math.abs(at - resume) > 5 ? { position: resume, until: this.deps.now() + UNDO_FOR } : null
    const withChapters = {
      ...book,
      chapters: chapters.length ? chapters : bookChapters(playback.chapters, playback.tracks),
      duration: playback.duration || book.duration,
    }
    const spot = trackAt(playback.tracks, position)
    this.track = spot.track
    this.last = null
    this.lastReport = this.deps.now()
    this.set({ book: withChapters, phase: 'ready', position, playing: play, undo })
    this.chapter = chapterAt(withChapters.chapters, position)
    this.deps.engine.load(playback.tracks, spot, play, this.state.rate, this.lockScreen())
    if (play) this.deps.onPlay?.()
    // A position from the device (kept while offline) reaches the server right away; so does a chosen start.
    if (fromDevice || at !== undefined) void this.report()
  }

  /** The engine's state; drives the position, the time listened, the reports and the sleep timer. */
  status(s: EngineStatus) {
    if (!this.playback || this.state.phase !== 'ready' || this.restarting || this.broken) return
    if (s.error) {
      // An expired playback also fails the stream: open it again once, keeping the wish to play (the engine may
      // already report playing false along with the error).
      if (this.deps.now() - this.restartedAt > RESTART_PAUSE) return void this.restart({ play: this.state.playing, stream: true })
      // Failed again right after that: stop here and keep the book; play tries once more.
      this.broken = { play: this.state.playing }
      this.last = null
      this.set({ playing: false, buffering: false, error: t`Wiedergabe nicht möglich: ${s.error}` })
      void this.report()
      return
    }
    const now = this.deps.now()
    let position = positionOf(this.playback.tracks, s.track, s.offset)
    if (this.expect) {
      if (now < this.expect.until && Math.abs(position - this.expect.position) > 2) position = this.state.position
      else this.expect = null
    }
    if (s.playing && this.state.playing && this.last) this.listened += listenedBetween(this.last, { position, at: now }, this.state.rate)
    this.last = s.playing ? { position, at: now } : null
    const trackChanged = s.track !== this.track
    this.track = s.track
    const wasPlaying = this.state.playing
    this.set({ position, playing: s.playing, buffering: !!s.buffering })

    const book = this.state.book!
    const chapter = chapterAt(book.chapters, position)
    if (chapter !== this.chapter) {
      this.chapter = chapter
      this.deps.engine.setLockScreen(this.lockScreen())
    }
    const sleep = this.state.sleep
    if (s.playing && sleep && (sleep.kind === 'minutes' ? now >= sleep.endsAt : position >= sleep.end - 0.3)) {
      this.set({ sleep: null })
      this.pause()
      return
    }
    if (trackChanged || (wasPlaying && !s.playing) || (s.playing && now - this.lastReport >= SYNC_EVERY)) void this.report()
  }

  /** Sends the position and the time listened. A 404 opens the playback again at the same place, offline keeps it. */
  report(): Promise<void> {
    const playback = this.playback
    const book = this.state.book
    if (!playback || !book) return Promise.resolve()
    if (this.reporting) {
      this.again = true
      return this.reporting
    }
    const generation = this.generation
    const position = this.state.position
    const listened = this.listened
    this.listened = 0
    this.lastReport = this.deps.now()
    this.reporting = (async () => {
      try {
        await this.deps.api.sync(playback.id, position, Math.round(listened))
        if (generation === this.generation) this.drop(book.id)
      } catch (err) {
        if (generation !== this.generation) return
        this.listened += listened
        if (statusOf(err) === 404) await this.restart({ play: this.state.playing, stream: false })
        else this.keep(book.id, position)
      } finally {
        this.reporting = null
        if (this.again && generation === this.generation) {
          this.again = false
          void this.report()
        }
      }
    })()
    return this.reporting
  }

  /**
   * Opens the playback again where it is now, without a jump and at most once in a while (force: the user asked).
   * stream: the engine's stream failed, so a failure here stops the book until play or coming back tries again.
   */
  private async restart({ play, stream, force = false }: { play: boolean; stream: boolean; force?: boolean }) {
    const book = this.state.book
    if (!book || this.restarting || (!force && this.deps.now() - this.restartedAt < RESTART_PAUSE)) return
    this.restartedAt = this.deps.now()
    this.restarting = true
    const generation = this.generation
    if (stream) this.set({ playing: play, buffering: play })
    try {
      const playback = await this.deps.api.start(book.id)
      if (generation !== this.generation) return
      this.playback = playback
      this.broken = null
      const spot = trackAt(playback.tracks, this.state.position)
      this.track = spot.track
      this.last = null
      this.expect = null
      // Play or pause while the plugin answered count: the state has the latest wish.
      const playNow = this.state.playing
      this.set({ buffering: false, error: null })
      this.deps.engine.load(playback.tracks, spot, playNow, this.state.rate, this.lockScreen())
      if (playNow && stream) this.deps.onPlay?.()
      this.again = true
    } catch (err) {
      if (generation !== this.generation) return
      this.keep(book.id, this.state.position)
      if (!stream) return
      this.broken = { play: this.state.playing }
      this.deps.engine.pause()
      const offline = statusOf(err) === undefined
      this.set({
        playing: false,
        buffering: false,
        error: offline ? t`Keine Verbindung zum Server. Die Stelle ist gespeichert, Abspielen versucht es noch einmal.` : message(err),
      })
    } finally {
      if (generation === this.generation) this.restarting = false
    }
  }

  /** Back in the app (or online again): a book stopped by a failed stream tries again, playing if it was. */
  foreground = () => {
    if (this.broken && this.state.phase === 'ready') void this.restart({ play: this.broken.play, stream: true, force: true })
  }

  /** After network loss: a newer position from another device wins over the one kept here. */
  private async reconcile() {
    const book = this.state.book
    const pending = book && this.pendings()[book.id]
    if (!book || !pending) return
    let server: Progress | null
    try {
      server = await this.deps.api.progress(book.id)
    } catch {
      return
    }
    if (newerLocal(pending, server) || !server) return
    this.drop(book.id)
    this.seekTo(server.currentTime)
  }

  async play() {
    if (!this.playback || this.state.phase !== 'ready') return
    await this.reconcile()
    if (this.restarting) return this.set({ playing: true })
    if (this.broken) return this.restart({ play: true, stream: true, force: true })
    this.deps.engine.play()
    this.last = null
    this.set({ playing: true })
    this.deps.onPlay?.()
  }

  pause() {
    if (!this.playback) return
    if (this.broken) this.broken = { play: false }
    this.deps.engine.pause()
    this.last = null
    this.set({ playing: false })
    void this.report()
  }

  toggle = () => (this.state.playing ? this.pause() : void this.play())

  /** Goes to a place in the book; a jump (to a chapter) can be undone for a short while. */
  seekTo(position: number, { jump = false }: { jump?: boolean } = {}) {
    const playback = this.playback
    const book = this.state.book
    if (!playback || !book) return
    const target = Math.min(Math.max(0, position), Math.max(0, book.duration - 0.5))
    // Everything is set before the engine moves: an engine may report the new place right inside seek().
    const undo = jump ? { position: this.state.position, until: this.deps.now() + UNDO_FOR } : this.state.undo
    this.last = null
    this.expect = { position: target, until: this.deps.now() + 1500 }
    this.set({ position: target, undo })
    this.deps.engine.seek(trackAt(playback.tracks, target))
    void this.report()
  }

  skip = (seconds: number) => this.seekTo(this.state.position + seconds)

  jumpToChapter(index: number) {
    const chapter = this.state.book?.chapters[index]
    if (chapter) this.seekTo(chapter.start, { jump: true })
  }

  /** Back to the start of the chapter, or to the previous one right after a chapter began. */
  previousChapter() {
    const chapters = this.state.book?.chapters ?? []
    const index = chapterAt(chapters, this.state.position)
    if (index === -1) return this.seekTo(0)
    if (this.state.position - chapters[index].start > 3 || index === 0) this.seekTo(chapters[index].start)
    else this.seekTo(chapters[index - 1].start)
  }

  nextChapter() {
    const chapters = this.state.book?.chapters ?? []
    const next = chapters[chapterAt(chapters, this.state.position) + 1]
    if (next) this.seekTo(next.start)
  }

  undoJump() {
    const undo = this.state.undo
    if (!undo) return
    this.seekTo(undo.position)
    this.set({ undo: null })
  }

  setRate(rate: number) {
    this.deps.engine.setRate(rate)
    this.deps.storage.save('bc.listen.rate', rate)
    this.set({ rate })
  }

  /** Stops after some minutes or at the end of the current chapter; null turns it off. */
  setSleep(choice: number | 'chapter' | null) {
    if (choice === null) return this.set({ sleep: null })
    if (choice !== 'chapter') return this.set({ sleep: { kind: 'minutes', minutes: choice, endsAt: this.deps.now() + choice * 60_000 } })
    const chapters = this.state.book?.chapters ?? []
    const chapter = chapters[chapterAt(chapters, this.state.position)]
    if (chapter) this.set({ sleep: { kind: 'chapter', end: chapter.end } })
  }

  /** The app goes to the background: report now, it may not come back. */
  background = () => void this.report()

  /** Ends the playback: reports the position and closes it. forget (sign out) keeps nothing for later. */
  async stop({ forget = false }: { forget?: boolean } = {}) {
    const playback = this.playback
    const { book, position, rate } = this.state
    this.generation++
    this.playback = null
    this.reporting = null
    this.again = false
    this.expect = null
    this.restarting = false
    this.broken = null
    this.deps.engine.unload()
    this.set({ ...IDLE, rate })
    if (!playback || !book || forget) return
    const listened = Math.round(this.listened)
    this.listened = 0
    await this.deps.api.close(playback.id, position, listened).catch(() => this.keep(book.id, position))
  }

  /** A book was deleted: its playback stops without reporting, and a position kept for it is dropped. */
  async forget(itemId: string) {
    if (this.state.book?.id === itemId) await this.stop({ forget: true })
    this.drop(itemId)
  }

  /** Positions kept while offline for books no longer open: sent unless the server has a newer one. */
  async flushPending() {
    for (const [itemId, pending] of Object.entries(this.pendings())) {
      if (itemId === this.state.book?.id) continue
      try {
        const server = await this.deps.api.progress(itemId)
        if (newerLocal(pending, server)) await this.deps.api.save(itemId, pending.position)
        this.drop(itemId)
      } catch (err) {
        if (statusOf(err) === 404) this.drop(itemId)
      }
    }
  }
}
