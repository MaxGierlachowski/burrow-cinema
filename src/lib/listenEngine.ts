import type { Track } from '@shared/audiobooks'
import type { EngineStatus, ListenEngine, LockScreen } from '@shared/listen'

/**
 * The sound of audiobooks (shared/listen.ts) in the browser: two audio elements take turns, so the next track is
 * loaded while the current one plays and the book goes on without a gap worth hearing. The Media Session (lock
 * screen, media keys, headphone buttons) is set up by the provider, which knows the book.
 */
export function createListenEngine(onStatus: (status: EngineStatus) => void): ListenEngine {
  const players = [new Audio(), new Audio()]
  let active = 0
  let tracks: Track[] = []
  let track = 0
  let rate = 1
  let wantPlay = false
  // A seek into a track whose data is not there yet waits for it; until then its target is reported.
  let pendingOffset: number | null = null

  const audio = () => players[active]
  const spare = () => players[1 - active]

  const report = (error: string | null = null) => {
    const a = audio()
    onStatus({
      track,
      offset: pendingOffset ?? a.currentTime,
      // Between two tracks the old one has ended and the next starts right away: still playing.
      playing: wantPlay && (!a.paused || (a.ended && track + 1 < tracks.length)),
      buffering: wantPlay && (a.readyState < 3 || a.seeking),
      error,
    })
  }

  const preloadNext = () => {
    const next = tracks[track + 1]
    const s = spare()
    if (next && s.dataset.src !== next.url) {
      s.dataset.src = next.url
      s.src = next.url
      s.preload = 'auto'
    }
  }

  const start = () => {
    const a = audio()
    a.playbackRate = rate
    if (wantPlay) void a.play().catch((e: Error) => e.name !== 'AbortError' && report(e.message))
  }

  const open = (index: number, offset: number) => {
    track = index
    const url = tracks[index]?.url
    if (!url) return
    let a = audio()
    if (a.dataset.src !== url) {
      if (spare().dataset.src === url) {
        a.pause()
        active = 1 - active
        a = audio()
      } else {
        a.dataset.src = url
        a.src = url
      }
    }
    if (a.readyState >= 1) a.currentTime = offset
    else pendingOffset = offset
    start()
    preloadNext()
    report()
  }

  for (const [index, a] of players.entries()) {
    const mine = () => index === active
    a.addEventListener('loadedmetadata', () => {
      if (!mine() || pendingOffset === null) return
      a.currentTime = pendingOffset
      pendingOffset = null
    })
    a.addEventListener('ended', () => {
      if (!mine()) return
      if (track + 1 < tracks.length) open(track + 1, 0)
      else {
        wantPlay = false
        report()
      }
    })
    a.addEventListener('error', () => {
      if (!mine() || !a.error || !tracks.length) return
      report(a.error.message || `Fehler ${a.error.code}`)
    })
    for (const name of ['timeupdate', 'play', 'pause', 'playing', 'waiting', 'seeked', 'canplay']) {
      a.addEventListener(name, () => mine() && report())
    }
  }

  return {
    load(list, at, play, newRate, lockScreen) {
      this.unload()
      tracks = list
      rate = newRate
      wantPlay = play
      open(at.track, at.offset)
      this.setLockScreen(lockScreen)
    },
    play() {
      wantPlay = true
      start()
    },
    pause() {
      wantPlay = false
      audio().pause()
      report()
    },
    seek(at) {
      if (at.track === track && audio().readyState >= 1) {
        audio().currentTime = at.offset
        report()
      } else open(at.track, at.offset)
    },
    setRate(value) {
      rate = value
      audio().playbackRate = value
    },
    setLockScreen(lock: LockScreen) {
      if (!('mediaSession' in navigator)) return
      navigator.mediaSession.metadata = new MediaMetadata({
        title: lock.title,
        artist: lock.artist ?? '',
        album: lock.album ?? '',
        artwork: lock.artwork ? [{ src: lock.artwork, sizes: '512x512' }] : [],
      })
    },
    unload() {
      wantPlay = false
      pendingOffset = null
      for (const a of players) {
        a.pause()
        a.removeAttribute('src')
        delete a.dataset.src
        a.load()
      }
      tracks = []
      if ('mediaSession' in navigator) navigator.mediaSession.metadata = null
    },
    canPlay(mimeType) {
      const answer = players[0].canPlayType(mimeType)
      return answer === '' ? false : undefined
    },
  }
}
