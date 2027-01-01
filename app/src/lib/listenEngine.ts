import { createAudioPlaylist, setAudioModeAsync, type AudioPlaylist, type AudioPlaylistStatus } from 'expo-audio'
import type { EngineStatus, ListenEngine, LockScreen } from '@shared/listen'

/**
 * The sound of audiobooks (shared/listen.ts) through an expo-audio playlist: the tracks of a book play one after the
 * other without a gap, and the playlist owns the lock screen and notification controls (Android ends background
 * audio after about three minutes without them). Remote next/previous would jump a whole file, so the lock screen
 * offers 30 s back and forward instead.
 */
const LOCK_OPTIONS = { showSeekForward: true, showSeekBackward: true, seekForwardIntervalSeconds: 30, seekBackwardIntervalSeconds: 30 }

const metadata = (lock: LockScreen) => ({ title: lock.title, artist: lock.artist, albumTitle: lock.album, artworkUrl: lock.artwork })

function errorText(status: AudioPlaylistStatus) {
  const error = (status as { error?: unknown }).error
  if (!error) return null
  return typeof error === 'string' ? error : String((error as { message?: unknown }).message ?? 'Fehler')
}

export function createListenEngine(onStatus: (status: EngineStatus) => void): ListenEngine {
  let playlist: AudioPlaylist | null = null
  let subscription: { remove: () => void } | null = null
  // A seek into a track that is still loading is repeated once it is loaded; until then its target is reported.
  let pending: { track: number; offset: number; tries: number } | null = null

  const seek = (track: number, offset: number) => {
    if (!playlist) return
    if (playlist.currentIndex !== track) playlist.skipTo(track)
    pending = { track, offset, tries: 0 }
    void playlist.seekTo(offset).catch(() => undefined)
  }

  const onUpdate = (status: AudioPlaylistStatus) => {
    if (pending && status.isLoaded && status.currentIndex === pending.track) {
      if (Math.abs(status.currentTime - pending.offset) <= 1.5 || pending.tries >= 3) pending = null
      else {
        pending.tries++
        void playlist?.seekTo(pending.offset).catch(() => undefined)
      }
    }
    onStatus({
      track: pending?.track ?? status.currentIndex,
      offset: pending?.offset ?? status.currentTime,
      playing: status.playing,
      buffering: status.isBuffering,
      error: errorText(status),
    })
  }

  const unload = () => {
    subscription?.remove()
    subscription = null
    if (playlist) {
      playlist.clearLockScreenControls()
      playlist.destroy()
    }
    playlist = null
    pending = null
  }

  return {
    load(tracks, at, play, rate, lock) {
      unload()
      // Only while a book is loaded: films set up the audio session themselves and stop in the background.
      void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => undefined)
      playlist = createAudioPlaylist({ sources: tracks.map((track) => ({ uri: track.url })), updateInterval: 1000 })
      subscription = playlist.addListener('playlistStatusUpdate', onUpdate)
      playlist.playbackRate = rate
      seek(at.track, at.offset)
      playlist.setActiveForLockScreen(true, metadata(lock), LOCK_OPTIONS)
      if (play) playlist.play()
    },
    play: () => playlist?.play(),
    pause: () => playlist?.pause(),
    seek: (at) => seek(at.track, at.offset),
    setRate: (rate) => {
      if (playlist) playlist.playbackRate = rate
    },
    setLockScreen: (lock) => playlist?.updateLockScreenMetadata(metadata(lock)),
    unload() {
      unload()
      void setAudioModeAsync({ shouldPlayInBackground: false, interruptionMode: 'mixWithOthers' }).catch(() => undefined)
    },
  }
}
