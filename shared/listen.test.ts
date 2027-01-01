import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Playback, Progress, Track } from './audiobooks.ts'
import {
  listenedBetween,
  Listener,
  newerLocal,
  resumeAt,
  type EngineStatus,
  type ListenBook,
  type ListenEngine,
} from './listen.ts'

// Three tracks of 100 s, four chapters that cross the track borders.
const TRACKS: Track[] = [0, 100, 200].map((startOffset, i) => ({
  index: i + 1,
  startOffset,
  duration: 100,
  mimeType: 'audio/mp4',
  url: `t${i + 1}`,
}))
const CHAPTERS = [
  { start: 0, end: 80, title: 'Eins' },
  { start: 80, end: 150, title: 'Zwei' },
  { start: 150, end: 260, title: '' },
  { start: 260, end: 300, title: 'Vier' },
]
const book = (progress: Progress | null = null): ListenBook => ({
  id: 'b1',
  title: 'Buch',
  author: 'Autorin',
  duration: 300,
  chapters: CHAPTERS,
  progress,
})

class HttpError extends Error {
  status: number
  constructor(status: number) {
    super(`HTTP ${status}`)
    this.status = status
  }
}
const offline = () => new TypeError('Network request failed')

function setup({ progress = null as Progress | null, serverTime = 0, storage = new Map<string, unknown>(), reportOnSeek = false } = {}) {
  let now = 1_000_000
  let ids = 0
  const calls: { kind: string; args: unknown[] }[] = []
  const engine = {
    loads: [] as { at: { track: number; offset: number }; play: boolean }[],
    seeks: [] as { track: number; offset: number }[],
    playing: false,
    lockScreen: [] as string[],
  }
  const fail = { sync: null as null | (() => Error), start: null as null | (() => Error), progress: null as null | (() => Error) }
  let serverProgress: Progress | null = progress
  /** A slow plugin: start waits until the test lets it go. */
  const slow = { start: null as null | Promise<void> }
  const api = {
    start: async (itemId: string): Promise<Playback> => {
      calls.push({ kind: 'start', args: [itemId] })
      if (slow.start) await slow.start
      if (fail.start) throw fail.start()
      return { id: `p${++ids}`, itemId, currentTime: serverTime, duration: 300, tracks: TRACKS, chapters: [] }
    },
    sync: async (id: string, time: number, listened: number) => {
      calls.push({ kind: 'sync', args: [id, time, listened] })
      if (fail.sync) throw fail.sync()
    },
    close: async (id: string, time: number, listened: number) => void calls.push({ kind: 'close', args: [id, time, listened] }),
    save: async (id: string, time: number) => void calls.push({ kind: 'save', args: [id, time] }),
    progress: async (id: string) => {
      calls.push({ kind: 'progress', args: [id] })
      if (fail.progress) throw fail.progress()
      return serverProgress
    },
  }
  const fake: ListenEngine = {
    load: (_tracks, at, play, _rate, lock) => {
      engine.loads.push({ at, play })
      engine.playing = play
      engine.lockScreen.push(lock.title)
    },
    play: () => void (engine.playing = true),
    pause: () => void (engine.playing = false),
    seek: (at) => {
      engine.seeks.push(at)
      // Like the browser's audio element: the new place is reported right away, inside seek().
      if (reportOnSeek) listener.status({ ...at, playing: engine.playing })
    },
    setRate: () => undefined,
    setLockScreen: (lock) => void engine.lockScreen.push(lock.title),
    unload: () => undefined,
  }
  const store = {
    load: <T>(key: string, fallback: T) => (storage.has(key) ? (storage.get(key) as T) : fallback),
    save: (key: string, value: unknown) => void storage.set(key, value),
  }
  let played = 0
  const listener = new Listener({ engine: fake, api, storage: store, user: 'u1', now: () => now, onPlay: () => played++ })
  const tick = async (ms: number, status: Partial<EngineStatus> & { position?: number } = {}) => {
    now += ms
    const position = status.position ?? listener.getState().position + (engine.playing ? ms / 1000 : 0)
    const spot = TRACKS.findIndex((t) => position < t.startOffset + t.duration)
    const track = spot === -1 ? 2 : spot
    listener.status({ track, offset: position - TRACKS[track].startOffset, playing: engine.playing, ...status })
    await flush()
  }
  return {
    listener,
    calls,
    engine,
    fail,
    slow,
    storage,
    tick,
    syncs: () => calls.filter((c) => c.kind === 'sync'),
    advance: (ms: number) => void (now += ms),
    now: () => now,
    played: () => played,
    setServer: (p: Progress | null) => void (serverProgress = p),
  }
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('listenedBetween', () => {
  it('counts the seconds that passed while playing, at the speed', () => {
    assert.equal(listenedBetween({ position: 10, at: 0 }, { position: 12, at: 2000 }, 1), 2)
    assert.equal(listenedBetween({ position: 10, at: 0 }, { position: 14, at: 2000 }, 2), 2)
  })
  it('counts nothing for seeks', () => {
    assert.equal(listenedBetween({ position: 10, at: 0 }, { position: 40, at: 500 }, 1), 0)
    assert.equal(listenedBetween({ position: 40, at: 0 }, { position: 10, at: 500 }, 1), 0)
  })
})

describe('resumeAt and newerLocal', () => {
  const progress = (currentTime: number, lastUpdate: number, isFinished = false): Progress => ({
    currentTime,
    progress: currentTime / 300,
    isFinished,
    lastUpdate,
  })
  it('takes the position kept on the device when it is newer', () => {
    assert.equal(resumeAt({ duration: 300, progress: progress(50, 1000) }, 50, { position: 90, at: 2000 }), 90)
  })
  it('takes the server position when another device saved a newer one', () => {
    assert.equal(resumeAt({ duration: 300, progress: progress(150, 3000) }, 150, { position: 90, at: 2000 }), 150)
    assert.equal(newerLocal({ position: 90, at: 2000 }, progress(150, 2000)), false)
    assert.equal(newerLocal({ position: 90, at: 2000 }, null), true)
  })
  it('starts a finished book from the beginning', () => {
    assert.equal(resumeAt({ duration: 300, progress: progress(300, 1000, true) }, 300, undefined), 0)
  })
})

describe('Listener', () => {
  it('does not start a book whose files are missing and says why', async () => {
    const t = setup()
    await t.listener.open({ ...book(), missing: true })
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 0)
    assert.equal(t.listener.getState().phase, 'error')
    assert.match(t.listener.getState().error ?? '', /fehlt auf dem Server/)
  })

  it('forgets a deleted book: stops without reporting and drops its kept position', async () => {
    const storage = new Map<string, unknown>([['bc.listen.pending.u1', { b1: { position: 50, at: 1 }, other: { position: 9, at: 1 } }]])
    const t = setup({ storage })
    await t.listener.open(book())
    await t.listener.forget('b1')
    assert.equal(t.listener.getState().book, null)
    assert.equal(t.calls.filter((c) => c.kind === 'close').length, 0)
    assert.deepEqual(storage.get('bc.listen.pending.u1'), { other: { position: 9, at: 1 } })
  })

  it('resumes at the saved position in the right track', async () => {
    const t = setup({ progress: { currentTime: 130, progress: 0.4, isFinished: false, lastUpdate: 1 }, serverTime: 130 })
    await t.listener.open(book({ currentTime: 130, progress: 0.4, isFinished: false, lastUpdate: 1 }))
    assert.deepEqual(t.engine.loads[0], { at: { track: 1, offset: 30 }, play: true })
    assert.equal(t.listener.getState().position, 130)
    assert.equal(t.engine.lockScreen[0], 'Zwei')
    assert.equal(t.played(), 1)
  })

  it('reports about every 15 s while playing, with the time listened', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 31; i++) await t.tick(500)
    const syncs = t.syncs()
    assert.equal(syncs.length, 1)
    assert.equal(syncs[0].args[1], 15)
    assert.equal(syncs[0].args[2], 15)
    for (let i = 0; i < 30; i++) await t.tick(500)
    assert.equal(t.syncs().length, 2)
  })

  it('reports on pause, seek and track change, and seeks do not count as listening', async () => {
    const t = setup({ serverTime: 95 })
    await t.listener.open(book({ currentTime: 95, progress: 0.3, isFinished: false, lastUpdate: 1 }))
    for (let i = 0; i < 4; i++) await t.tick(500)
    assert.equal(t.syncs().length, 0)
    await t.tick(500, { position: 97.5 })
    await t.tick(500, { position: 101 })
    assert.equal(t.syncs().length, 1, 'track change')
    t.listener.skip(30)
    await flush()
    assert.deepEqual(t.engine.seeks.at(-1), { track: 1, offset: 31 })
    assert.equal(t.syncs().length, 2, 'seek')
    assert.equal(t.syncs()[1].args[2], 0)
    await t.tick(500, { position: 131.5 })
    t.listener.pause()
    await flush()
    assert.equal(t.syncs().length, 3, 'pause')
    assert.equal(t.syncs()[2].args[1], 131.5)
  })

  it('names chapters and follows them on the lock screen', async () => {
    const t = setup({ serverTime: 145 })
    await t.listener.open(book({ currentTime: 145, progress: 0.5, isFinished: false, lastUpdate: 1 }))
    assert.equal(t.listener.getState().book!.chapters[2].title, 'Kapitel 3')
    for (let i = 0; i < 12; i++) await t.tick(500)
    assert.deepEqual(t.engine.lockScreen, ['Zwei', 'Kapitel 3'])
  })

  it('keeps the place before a jump when the engine reports the new one inside seek', async () => {
    const t = setup({ serverTime: 20, reportOnSeek: true })
    await t.listener.open(book({ currentTime: 20, progress: 0.1, isFinished: false, lastUpdate: 1 }))
    t.listener.jumpToChapter(2)
    assert.equal(t.listener.getState().position, 150)
    assert.equal(t.listener.getState().undo?.position, 20)
    t.listener.undoJump()
    assert.equal(t.listener.getState().position, 20)
  })

  it('jumps to a chapter across tracks and back, and the jump can be undone', async () => {
    const t = setup({ serverTime: 20 })
    await t.listener.open(book({ currentTime: 20, progress: 0.1, isFinished: false, lastUpdate: 1 }))
    t.listener.jumpToChapter(3)
    await flush()
    assert.deepEqual(t.engine.seeks.at(-1), { track: 2, offset: 60 })
    assert.equal(t.listener.getState().undo?.position, 20)
    assert.equal(t.syncs().at(-1)!.args[1], 260)
    t.listener.undoJump()
    await flush()
    assert.deepEqual(t.engine.seeks.at(-1), { track: 0, offset: 20 })
    assert.equal(t.listener.getState().undo, null)
    t.listener.jumpToChapter(1)
    assert.deepEqual(t.engine.seeks.at(-1), { track: 0, offset: 80 })
    t.listener.nextChapter()
    assert.deepEqual(t.engine.seeks.at(-1), { track: 1, offset: 50 })
    t.listener.previousChapter()
    assert.deepEqual(t.engine.seeks.at(-1), { track: 0, offset: 80 })
  })

  it('starts a book that was not playing at a chapter, with the way back to the saved place', async () => {
    const t = setup({ serverTime: 40 })
    await t.listener.open(book({ currentTime: 40, progress: 0.1, isFinished: false, lastUpdate: 1 }), { at: 150 })
    assert.deepEqual(t.engine.loads[0], { at: { track: 1, offset: 50 }, play: true })
    assert.equal(t.listener.getState().undo?.position, 40)
    await flush()
    assert.equal(t.syncs()[0].args[1], 150)
    t.listener.undoJump()
    assert.deepEqual(t.engine.seeks.at(-1), { track: 0, offset: 40 })
  })

  it('ignores reports of the old place right after a seek', async () => {
    const t = setup()
    await t.listener.open(book())
    t.listener.seekTo(200)
    await t.tick(200, { position: 0.2 })
    assert.equal(t.listener.getState().position, 200)
    await t.tick(300, { position: 200.3 })
    assert.equal(t.listener.getState().position, 200.3)
  })

  it('keeps the position offline and sends it later', async () => {
    const t = setup()
    await t.listener.open(book())
    t.fail.sync = offline
    for (let i = 0; i < 31; i++) await t.tick(500)
    assert.equal(t.listener.getState().playing, true, 'playback goes on')
    const kept = (t.storage.get('bc.listen.pending.u1') as Record<string, { position: number }>).b1
    assert.equal(kept.position, 15)
    t.fail.sync = null
    for (let i = 0; i < 30; i++) await t.tick(500)
    const last = t.syncs().at(-1)!
    assert.equal(last.args[1], 30)
    assert.equal(last.args[2], 30, 'the time listened offline is not lost')
    assert.deepEqual(t.storage.get('bc.listen.pending.u1'), {})
  })

  it('resumes from a position kept offline after the app was closed', async () => {
    const storage = new Map<string, unknown>([['bc.listen.pending.u1', { b1: { position: 120, at: 5000 } }]])
    const t = setup({ storage, serverTime: 40 })
    await t.listener.open(book({ currentTime: 40, progress: 0.1, isFinished: false, lastUpdate: 4000 }))
    assert.equal(t.listener.getState().position, 120)
    await flush()
    assert.equal(t.syncs()[0].args[1], 120)
  })

  it('does not overwrite a newer position from another device', async () => {
    const storage = new Map<string, unknown>([['bc.listen.pending.u1', { b1: { position: 120, at: 5000 } }]])
    const t = setup({ storage, serverTime: 200 })
    await t.listener.open(book({ currentTime: 200, progress: 0.6, isFinished: false, lastUpdate: 6000 }))
    assert.equal(t.listener.getState().position, 200)
    assert.equal(t.syncs().length, 0)
    assert.deepEqual(t.storage.get('bc.listen.pending.u1'), {})
  })

  it('takes the newer position of another device when playing again after network loss', async () => {
    const t = setup()
    await t.listener.open(book())
    t.fail.sync = offline
    t.listener.pause()
    await flush()
    t.fail.sync = null
    t.setServer({ currentTime: 250, progress: 0.8, isFinished: false, lastUpdate: t.now() + 60_000 })
    await t.listener.play()
    await flush()
    assert.equal(t.listener.getState().position, 250)
    assert.deepEqual(t.engine.seeks.at(-1), { track: 2, offset: 50 })
  })

  it('sends positions of closed books later, unless the server has a newer one', async () => {
    const storage = new Map<string, unknown>([
      ['bc.listen.pending.u1', { old: { position: 30, at: 5000 }, other: { position: 60, at: 5000 } }],
    ])
    const t = setup({ storage })
    t.setServer({ currentTime: 10, progress: 0, isFinished: false, lastUpdate: 4000 })
    await t.listener.flushPending()
    assert.deepEqual(
      t.calls.filter((c) => c.kind === 'save').map((c) => c.args),
      [
        ['old', 30],
        ['other', 60],
      ],
    )
    t.storage.set('bc.listen.pending.u1', { old: { position: 30, at: 5000 } })
    t.setServer({ currentTime: 90, progress: 0.3, isFinished: false, lastUpdate: 9000 })
    await t.listener.flushPending()
    assert.equal(t.calls.filter((c) => c.kind === 'save').length, 2)
    assert.deepEqual(t.storage.get('bc.listen.pending.u1'), {})
  })

  it('starts the playback again at the same place after a 404, once', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 10; i++) await t.tick(500)
    t.fail.sync = () => new HttpError(404)
    t.listener.pause()
    await flush()
    await flush()
    const starts = t.calls.filter((c) => c.kind === 'start')
    assert.equal(starts.length, 2)
    assert.deepEqual(t.engine.loads.at(-1), { at: { track: 0, offset: 5 }, play: false })
    assert.equal(t.listener.getState().position, 5)
    // The playback still fails: no loop of restarts.
    for (let i = 0; i < 5; i++) await flush()
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 2)
    assert.equal(t.syncs().at(-1)!.args[0], 'p2')
  })

  it('ignores repeated error reports while a slow restart runs and keeps playing after it', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 10; i++) await t.tick(500)
    let release = () => undefined as void
    t.slow.start = new Promise<void>((resolve) => (release = resolve))
    // The engine repeats its error about every second, with playing false, while start is still waiting.
    for (let i = 0; i < 4; i++) await t.tick(1000, { position: 5, playing: false, error: 'stream failed' })
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 2)
    assert.equal(t.listener.getState().phase, 'ready')
    assert.equal(t.listener.getState().playing, true)
    release()
    await flush()
    await flush()
    const state = t.listener.getState()
    assert.deepEqual(t.engine.loads.at(-1), { at: { track: 0, offset: 5 }, play: true })
    assert.equal(state.playing, true)
    assert.equal(state.error, null)
    assert.equal(state.position, 5)
  })

  it('keeps the wish to play when the engine reports playing false along with the error', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 4; i++) await t.tick(500)
    await t.tick(500, { playing: false, error: 'stream failed' })
    await flush()
    assert.deepEqual(t.engine.loads.at(-1)?.play, true)
    assert.equal(t.listener.getState().playing, true)
    assert.equal(t.listener.getState().error, null)
  })

  it('keeps book and place when the restart fails offline, and play tries again', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 20; i++) await t.tick(500)
    t.fail.start = offline
    t.fail.sync = offline
    await t.tick(500, { position: 10, playing: false, error: 'stream failed' })
    await flush()
    let state = t.listener.getState()
    assert.equal(state.phase, 'ready')
    assert.equal(state.playing, false)
    assert.equal(state.position, 10)
    assert.match(state.error!, /Keine Verbindung/)
    assert.equal((t.storage.get('bc.listen.pending.u1') as Record<string, { position: number }>).b1.position, 10)
    // More reports of the dead stream change nothing and start nothing.
    for (let i = 0; i < 3; i++) await t.tick(1000, { position: 10, playing: false, error: 'stream failed' })
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 2)
    // Still offline: play tries, fails, the book stays.
    await t.listener.play()
    await flush()
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 3)
    assert.match(t.listener.getState().error!, /Keine Verbindung/)
    // Back online: play opens it again at the same place and plays.
    t.fail.start = null
    t.fail.sync = null
    await t.listener.play()
    await flush()
    state = t.listener.getState()
    assert.deepEqual(t.engine.loads.at(-1), { at: { track: 0, offset: 10 }, play: true })
    assert.equal(state.playing, true)
    assert.equal(state.error, null)
  })

  it('tries again when the app comes back, playing only if it was', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 4; i++) await t.tick(500)
    t.fail.start = offline
    await t.tick(500, { error: 'stream failed' })
    await flush()
    t.fail.start = null
    t.listener.foreground()
    await flush()
    assert.deepEqual(t.engine.loads.at(-1)?.play, true)
    assert.equal(t.listener.getState().error, null)

    // Paused by the user while stopped: coming back only loads it.
    await t.tick(31_000, { error: 'stream failed' })
    await flush()
    t.fail.start = offline
    await t.tick(500, { error: 'stream failed' })
    await flush()
    assert.ok(t.listener.getState().error)
    t.listener.pause()
    t.fail.start = null
    t.listener.foreground()
    await flush()
    assert.deepEqual(t.engine.loads.at(-1)?.play, false)
    assert.equal(t.listener.getState().playing, false)
  })

  it('stops with a message when the stream fails again right after a restart; play tries once more', async () => {
    const t = setup()
    await t.listener.open(book())
    for (let i = 0; i < 4; i++) await t.tick(500)
    await t.tick(500, { error: 'decoder failed' })
    await flush()
    await t.tick(1000, { error: 'decoder failed' })
    const state = t.listener.getState()
    assert.equal(state.phase, 'ready')
    assert.equal(state.playing, false)
    assert.match(state.error!, /decoder failed/)
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 2)
    await t.listener.play()
    await flush()
    assert.equal(t.calls.filter((c) => c.kind === 'start').length, 3)
    assert.equal(t.listener.getState().error, null)
  })

  it('stops after the minutes of the sleep timer and at the end of the chapter', async () => {
    const t = setup()
    await t.listener.open(book())
    t.listener.setSleep(1)
    for (let i = 0; i < 119; i++) await t.tick(500)
    assert.equal(t.listener.getState().playing, true)
    await t.tick(500)
    assert.equal(t.listener.getState().playing, false)
    assert.equal(t.listener.getState().sleep, null)
    await t.listener.play()
    t.listener.setSleep('chapter')
    assert.deepEqual(t.listener.getState().sleep, { kind: 'chapter', end: 80 })
    for (let i = 0; i < 39; i++) await t.tick(500)
    assert.equal(t.listener.getState().playing, true)
    await t.tick(500)
    assert.equal(t.listener.getState().playing, false)
  })

  it('refuses a format the device cannot play, with a message', async () => {
    const t = setup()
    const engine = (t.listener as unknown as { deps: { engine: ListenEngine } }).deps.engine
    engine.canPlay = (type) => type !== 'audio/mp4'
    await t.listener.open(book())
    assert.equal(t.listener.getState().phase, 'error')
    assert.match(t.listener.getState().error!, /audio\/mp4/)
    assert.equal(t.calls.filter((c) => c.kind === 'close').length, 1)
  })

  it('closes with the position on stop and forgets everything on sign out', async () => {
    const t = setup({ serverTime: 50 })
    await t.listener.open(book({ currentTime: 50, progress: 0.2, isFinished: false, lastUpdate: 1 }))
    await t.listener.stop()
    assert.deepEqual(t.calls.find((c) => c.kind === 'close')!.args, ['p1', 50, 0])
    assert.equal(t.listener.getState().book, null)
    await t.listener.open(book())
    await t.listener.stop({ forget: true })
    assert.equal(t.calls.filter((c) => c.kind === 'close').length, 1)
    assert.equal(t.listener.getState().phase, 'idle')
  })
})
