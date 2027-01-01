import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { toast } from 'sonner'
import { audiobooksSetUp, clock, listenApi } from '@shared/audiobooks'
import { useAuth } from '@shared/hooks/useAuth'
import { useListenState } from '@shared/hooks/useListenState'
import { Listener, UNDO_FOR } from '@shared/listen'
import { load, save } from '@shared/storage'
import { getPlugin } from '@shared/userSettings'
import { createListenEngine } from './listenEngine'

const Context = createContext<Listener | null>(null)

const ACTIONS: MediaSessionAction[] = ['play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack', 'stop']

/**
 * The audiobook player of the signed in user (shared/listen.ts). It sits above the pages, so the book goes on while
 * the user moves through the app; signing out or switching the user stops it and forgets it. Media keys, headphone
 * buttons and the lock screen of phones reach it through the Media Session.
 */
export function ListenProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const library = !!session && audiobooksSetUp(getPlugin()).library

  const listener = useMemo(() => {
    if (!session || !library) return null
    const engine = createListenEngine((status) => created.status(status))
    const created: Listener = new Listener({ engine, api: listenApi(session), storage: { load, save }, user: session.userId })
    return created
  }, [session, library])

  useEffect(() => {
    if (!listener) return
    void listener.flushPending()
    const hidden = () => (document.visibilityState === 'hidden' ? listener.background() : listener.foreground())
    const online = () => {
      void listener.flushPending()
      listener.foreground()
    }
    const leave = () => listener.background()
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('online', online)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      window.removeEventListener('online', online)
      window.removeEventListener('pagehide', leave)
      void listener.stop({ forget: true })
    }
  }, [listener])

  // Media keys and the lock screen: the same actions as the player, the position for the system's seek bar.
  useEffect(() => {
    if (!listener || !('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => void listener.play(),
      pause: () => listener.pause(),
      stop: () => void listener.stop(),
      seekbackward: (d) => listener.skip(-(d.seekOffset ?? 30)),
      seekforward: (d) => listener.skip(d.seekOffset ?? 30),
      seekto: (d) => d.seekTime !== undefined && listener.seekTo(d.seekTime),
      previoustrack: () => listener.previousChapter(),
      nexttrack: () => listener.nextChapter(),
    }
    for (const action of ACTIONS) {
      try {
        session.setActionHandler(action, handlers[action] ?? null)
      } catch {
        // Browsers without this action.
      }
    }
    const unsubscribe = listener.subscribe(() => {
      const { book, playing, position, rate } = listener.getState()
      session.playbackState = book ? (playing ? 'playing' : 'paused') : 'none'
      if (book?.duration && 'setPositionState' in session) {
        try {
          session.setPositionState({ duration: book.duration, position: Math.min(position, book.duration), playbackRate: rate })
        } catch {
          // A position the browser does not accept is left out.
        }
      }
    })
    return () => {
      unsubscribe()
      for (const action of ACTIONS) {
        try {
          session.setActionHandler(action, null)
        } catch {
          // See above.
        }
      }
    }
  }, [listener])

  // After a jump to a chapter, a way back for a short while.
  useEffect(() => {
    if (!listener) return
    let shown: unknown = null
    return listener.subscribe(() => {
      const { undo } = listener.getState()
      if (!undo || undo === shown) return
      shown = undo
      toast('Zum Kapitel gesprungen', {
        duration: UNDO_FOR,
        action: { label: `Zurück zu ${clock(undo.position)}`, onClick: () => listener.undoJump() },
      })
    })
  }, [listener])

  return <Context.Provider value={listener}>{children}</Context.Provider>
}

/** The player and its state; listener is null where audiobooks are not available. */
export function useListen() {
  const listener = useContext(Context)
  return { listener, state: useListenState(listener) }
}
